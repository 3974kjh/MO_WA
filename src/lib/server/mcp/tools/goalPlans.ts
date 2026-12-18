/**
 * G6 — 목표 전략 계획 MCP 도구.
 * - get_goal_plans (scope read): 활성 계획(원하면 보관 계획도)·규칙·잠금 상태·최근 점검을 읽는다. 계획 본문은 사용자가 /goal에서 저장한 그대로.
 *   표가 아직 없으면(마이그레이션 전) 오류 대신 available=false + 빈 목록. 점검 표만 없으면 checks_available=false.
 * - record_goal_plan_check (scope goal_plans:check, import:all로는 안 열림): 봇의 일일 점검·논지 점검 결과를 goal_plan_checks에 1행 추가한다.
 *   계획 본문은 바꾸지 못한다(쓰는 표는 goal_plan_checks 하나, DB도 service_role에 계획 쓰기 권한 없음).
 *   client_ref(소유자당 고유) 멱등: 같은 키·같은 내용 재전송은 unchanged(쓰기 없음), 같은 키·다른 내용은 CONFLICT.
 *   plan_version이 지금 계획 버전과 다르면 CONFLICT(계획이 바뀜 → 다시 읽고 점검). 보관된 계획은 기록하지 않는다.
 *   NUL·짝 없는 서로게이트·저장 크기(result ≤ 8192B jsonb 텍스트)는 쓰기 전에 거절한다.
 *   표가 아직 없으면 INTERNAL 'not enabled yet' — 아무것도 쓰지 않는다. 쓰기 전 감사 기록을 못 남기면 쓰지 않는다.
 */
import { z } from 'zod';
import {
	getGoalPlanCheckByRef,
	getGoalPlanHead,
	insertGoalPlanCheck,
	listGoalPlansForRead,
	listRecentGoalPlanChecks,
	type GoalPlanCheckRow,
	type GoalPlanReadRow,
	type RepoClient
} from '$lib/server/repo';
import { McpToolError } from '../errors';
import { kstDate } from '../marketCalendar';
import { filterToolsByScopes } from '../scopes';
import type { McpRuleIssue } from '../types';
import { unwrapDb } from './db-error';
import {
	registerAuditedTool,
	type ToolHandlerInput,
	type ToolHandlerOutcome,
	type ToolRegistrationContext
} from './register';
import { badTextPath } from './returnSeries';
import { canonicalJson, jsonbTextBytes } from './stockProfileSchema';

export const GET_GOAL_PLANS = 'get_goal_plans';
export const RECORD_GOAL_PLAN_CHECK = 'record_goal_plan_check';
export const GOAL_PLAN_TOOLS = new Set<string>([GET_GOAL_PLANS, RECORD_GOAL_PLAN_CHECK]);

export const GOAL_RULES = {
	schema: 'R-GOAL-01',
	size: 'R-GOAL-02',
	plan: 'R-GOAL-03',
	idempotent: 'R-GOAL-04',
	storage: 'R-GOAL-05',
	identity: 'R-PERM-03'
} as const;
/** 요청 전체 크기 선검사(zod 전) */
export const GOAL_CHECK_MAX_REQUEST_BYTES = 16_384;
/** DB CHECK와 같은 기준(result jsonb 텍스트 바이트) */
export const GOAL_CHECK_RESULT_DB_MAX = 8_192;
export const GOAL_CHECK_NOTE_MAX = 1_000;
/** as_of는 오늘(KST)부터 이만큼 전까지 */
/** 설계(366일)와 같다(G6 리뷰 I-2). 계획 생성일(KST) 이전 날짜도 거절한다 */
export const GOAL_CHECK_MAX_AGE_DAYS = 366;
export const GOAL_CHECKS_LIMIT_MAX = 20;
export const GOAL_PLANS_LIMIT = 20;
/** 시계(시험에서 바꾼다) */
export const goalPlansClock = { now: () => Date.now() };

const issue = (rule: string, message: string, field?: string): McpRuleIssue => ({
	rule,
	message,
	...(field ? { field } : {})
});
const fail = (
	code: 'VALIDATION' | 'PAYLOAD_TOO_LARGE' | 'INTERNAL' | 'CONFLICT' | 'NOT_FOUND',
	...issues: McpRuleIssue[]
): never => {
	throw new McpToolError(code, issues);
};
function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for goal plan tools');
	return repo;
}
const notReady = (): never =>
	fail(
		'INTERNAL',
		issue(GOAL_RULES.storage, 'goal plan check storage is not enabled yet; nothing was written')
	);
const pgCode = (err: unknown): unknown =>
	err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
const num = (v: unknown): number | null =>
	v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null;
const obj = (x: unknown): Record<string, unknown> =>
	x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};

// ---------- get_goal_plans ----------

const getArgs = z.strictObject({
	include_archived: z.boolean().optional(),
	checks_limit: z.number().int().min(0).max(GOAL_CHECKS_LIMIT_MAX).optional()
});

function checkOut(c: GoalPlanCheckRow) {
	return {
		id: c.id,
		as_of: c.as_of,
		kind: c.kind,
		plan_version: c.plan_version,
		result: c.result,
		note: c.note,
		client_ref: c.client_ref,
		created_at: c.created_at
	};
}

function planOut(p: GoalPlanReadRow, today: string, checks: GoalPlanCheckRow[] | null) {
	const assumptions = obj(p.assumptions);
	return {
		id: p.id,
		title: p.title,
		status: p.status,
		version: p.version,
		ai_reviewed_version: p.ai_reviewed_version ?? null,
		is_tracking_target: p.status === 'tracking',
		needs_ai_review: p.status === 'pending_review',
		excluded_from_ai: p.status === 'inactive' || p.status === 'archived',
		updated_at: p.updated_at,
		created_at: p.created_at,
		archived_at: p.archived_at,
		// 분기 잠금(D7): 판정은 서버 날짜(KST). G10 전에는 칸만 있고 대개 null
		locked_until: p.locked_until,
		locked: p.locked_until !== null && p.locked_until > today,
		target: { date: p.target_date, kind: p.target_kind, value: num(p.target_value) },
		start_amount: num(p.start_amount),
		monthly_amount: num(p.monthly_amount),
		max_drawdown_pct: num(p.max_drawdown_pct),
		strategy_key: p.strategy_key,
		schema_version: p.schema_version,
		// 저장된 입력 그대로(글자). 빈 칸은 빈 칸 — 봇이 숫자를 만들어 채우지 않는다
		instruments: Array.isArray(p.instruments) ? p.instruments : [],
		rules: obj(p.rules),
		cost_profile: obj(p.cost_profile),
		form: obj(assumptions.form),
		last_result: obj(p.last_result),
		recent_checks: checks === null ? null : checks.map(checkOut)
	};
}

export async function getGoalPlansHandler(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	const p = getArgs.safeParse(input.args);
	if (!p.success)
		return fail(
			'VALIDATION',
			...p.error.issues
				.slice(0, 10)
				.map((i) => issue(GOAL_RULES.schema, i.message.slice(0, 160), i.path.join('.') || '(root)'))
		);
	const repo = requireRepo(input.repo);
	const today = kstDate(goalPlansClock.now());
	const plans = await listGoalPlansForRead(repo, {
		includeArchived: p.data.include_archived ?? false,
		limit: GOAL_PLANS_LIMIT
	});
	if (plans.missing)
		return {
			data: {
				as_of: today,
				available: false,
				reason: 'goal plan storage is not enabled yet',
				checks_available: false,
				count: 0,
				plans: []
			}
		};
	const rows = unwrapDb({ data: plans.data, error: plans.error });
	const limit = p.data.checks_limit ?? 5;
	let checksAvailable = true;
	let byPlan: Map<string, GoalPlanCheckRow[]> | null = new Map();
	if (rows.length > 0 && limit > 0) {
		const c = await listRecentGoalPlanChecks(
			repo,
			rows.map((r) => r.id),
			limit
		);
		if (c.missing) {
			checksAvailable = false;
			byPlan = null;
		} else {
			for (const row of unwrapDb({ data: c.data, error: c.error })) {
				const list = byPlan.get(row.plan_id) ?? [];
				list.push(row);
				byPlan.set(row.plan_id, list);
			}
		}
	}
	return {
		data: {
			as_of: today,
			available: true,
			checks_available: checksAvailable,
			count: rows.length,
			plans: rows.map((r) => planOut(r, today, byPlan ? (byPlan.get(r.id) ?? []) : null))
		}
	};
}

// ---------- record_goal_plan_check ----------

const Day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const recordArgs = z.strictObject({
	plan_id: z.uuid(),
	plan_version: z.number().int().min(1).max(1_000_000_000),
	as_of: Day,
	kind: z.enum(['daily', 'thesis', 'drop_compare']),
	result: z.record(z.string().min(1).max(64), z.unknown()),
	note: z.string().trim().min(1).max(GOAL_CHECK_NOTE_MAX).optional(),
	client_ref: z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/),
	dry_run: z.boolean().optional()
});

/** 결과 객체 깊이(중첩 객체·배열) */
function depth(v: unknown): number {
	if (Array.isArray(v)) return 1 + Math.max(0, ...v.map(depth));
	if (v && typeof v === 'object') return 1 + Math.max(0, ...Object.values(v).map(depth));
	return 0;
}
function validDay(s: string): boolean {
	const d = new Date(s + 'T00:00:00Z');
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function daysBetween(a: string, b: string): number {
	return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
}
function sameContent(
	row: GoalPlanCheckRow,
	w: Omit<GoalPlanCheckRow, 'id' | 'source_bot_id' | 'created_at'>
) {
	return (
		row.plan_id === w.plan_id &&
		row.plan_version === w.plan_version &&
		row.as_of === w.as_of &&
		row.kind === w.kind &&
		(row.note ?? null) === (w.note ?? null) &&
		canonicalJson(row.result) === canonicalJson(w.result)
	);
}

export async function recordGoalPlanCheckHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	if (input.ruleIds.includes(GOAL_RULES.identity))
		fail(
			'VALIDATION',
			issue(
				GOAL_RULES.identity,
				'identity fields are server-owned; the owner comes from the key',
				'owner_id'
			)
		);
	let rawBytes: number;
	try {
		rawBytes = new TextEncoder().encode(JSON.stringify(input.args)).length;
	} catch {
		return fail('VALIDATION', issue(GOAL_RULES.schema, 'arguments must be plain JSON'));
	}
	if (rawBytes > GOAL_CHECK_MAX_REQUEST_BYTES)
		fail(
			'PAYLOAD_TOO_LARGE',
			issue(GOAL_RULES.size, `request is ${rawBytes} bytes; max ${GOAL_CHECK_MAX_REQUEST_BYTES}`)
		);
	const parsed = recordArgs.safeParse(input.args);
	if (!parsed.success)
		return fail(
			'VALIDATION',
			...parsed.error.issues
				.slice(0, 20)
				.map((i) =>
					issue(
						GOAL_RULES.schema,
						i.message.slice(0, 160),
						i.path.join('.').slice(0, 80) || '(root)'
					)
				)
		);
	const a = parsed.data;
	const issues: McpRuleIssue[] = [];
	const today = kstDate(goalPlansClock.now());
	if (!validDay(a.as_of))
		issues.push(issue(GOAL_RULES.schema, 'as_of is not a real date', 'as_of'));
	else if (a.as_of > today)
		issues.push(issue(GOAL_RULES.schema, `as_of is in the future (today ${today} KST)`, 'as_of'));
	else if (daysBetween(a.as_of, today) > GOAL_CHECK_MAX_AGE_DAYS)
		issues.push(
			issue(GOAL_RULES.schema, `as_of is older than ${GOAL_CHECK_MAX_AGE_DAYS} days`, 'as_of')
		);
	if (depth(a.result) > 5)
		issues.push(issue(GOAL_RULES.schema, 'result is nested too deeply (max 5 levels)', 'result'));
	const bad = badTextPath({ result: a.result, note: a.note ?? null });
	if (bad)
		issues.push(
			issue(
				GOAL_RULES.schema,
				'text must not contain NUL or unpaired surrogate characters',
				bad.replace(/^\./, '').slice(0, 80)
			)
		);
	if (issues.length) fail('VALIDATION', ...issues);
	if (jsonbTextBytes(a.result) > GOAL_CHECK_RESULT_DB_MAX)
		fail(
			'PAYLOAD_TOO_LARGE',
			issue(
				GOAL_RULES.size,
				`result is too large as stored (max ${GOAL_CHECK_RESULT_DB_MAX} bytes)`,
				'result'
			)
		);

	const w = {
		plan_id: a.plan_id,
		plan_version: a.plan_version,
		as_of: a.as_of,
		kind: a.kind,
		result: a.result,
		note: a.note ?? null,
		client_ref: a.client_ref
	};
	const repo = requireRepo(input.repo);

	// 1) 멱등: 같은 client_ref가 이미 있으면 내용 비교
	const prior = await getGoalPlanCheckByRef(repo, a.client_ref);
	if (prior.missing) notReady();
	const existing = unwrapDb({ data: prior.data, error: prior.error });
	if (existing) return idempotent(existing, w, a.dry_run ?? false);

	// 2) 계획 확인(내 계획·활성·같은 버전)
	const head = await getGoalPlanHead(repo, a.plan_id);
	if (head.missing) notReady();
	const plan = unwrapDb({ data: head.data, error: head.error });
	if (!plan)
		fail('NOT_FOUND', issue(GOAL_RULES.plan, 'plan not found for this key owner', 'plan_id'));
	const p = plan as { status: string; version: number; created_at: string };
	if (p.status === 'inactive' || p.status === 'archived' || p.status === 'draft')
		fail(
			'VALIDATION',
			issue(
				GOAL_RULES.plan,
				`plan is ${p.status}; AI checks are skipped for inactive or archived plans`,
				'plan_id'
			)
		);
	if (p.version !== a.plan_version)
		fail(
			'CONFLICT',
			issue(
				GOAL_RULES.plan,
				`plan changed (current version ${p.version}); re-read get_goal_plans and check again`,
				'plan_version'
			)
		);
	// 계획이 생기기 전 날짜의 점검은 지금 버전에 남기지 않는다(생성 시각을 KST 날짜로, G6 리뷰 I-2)
	const createdKst = kstDate(Date.parse(p.created_at));
	if (Number.isFinite(Date.parse(p.created_at)) && a.as_of < createdKst)
		fail(
			'VALIDATION',
			issue(GOAL_RULES.plan, `as_of is before the plan was created (${createdKst} KST)`, 'as_of')
		);
	if (a.dry_run)
		return {
			data: {
				dry_run: true,
				status: 'would_insert',
				plan_id: a.plan_id,
				plan_version: a.plan_version
			},
			auditNotes: [issue('R-GOAL-00', `dry_run=true kind=${a.kind} as_of=${a.as_of}`)]
		};

	// 3) 쓰기(감사 기록 먼저)
	await input.auditIntent([
		issue(
			'R-GOAL-00',
			`pre-write intent: plan=${a.plan_id} v${a.plan_version} kind=${a.kind} as_of=${a.as_of}`
		)
	]);
	const ins = await insertGoalPlanCheck(repo, w);
	if (ins.missing) notReady();
	if (ins.error) {
		const code = pgCode(ins.error);
		if (code === '23505') {
			// 같은 키가 동시에 들어왔다: 다시 읽어 비교
			const again = await getGoalPlanCheckByRef(repo, a.client_ref);
			const row = again.data;
			if (row) return idempotent(row, w, false);
		}
		if (code === '23503')
			fail('NOT_FOUND', issue(GOAL_RULES.plan, 'plan not found for this key owner', 'plan_id'));
		if (code === '22023')
			fail(
				'VALIDATION',
				issue(GOAL_RULES.plan, 'plan is inactive or archived; AI checks are skipped', 'plan_id')
			);
		if (code === '23514')
			fail(
				'VALIDATION',
				issue(
					GOAL_RULES.storage,
					'rejected by the storage shape check; fix it (do not resend as is)'
				)
			);
		fail('INTERNAL', issue(GOAL_RULES.storage, 'storage error; resend later (idempotent)'));
	}
	const id = (ins.data as { id: number } | null)?.id;
	if (id === undefined)
		fail('INTERNAL', issue(GOAL_RULES.storage, 'storage returned no row; resend (idempotent)'));
	const nextPlanStatus = p.status === 'pending_review' ? 'reviewed' : p.status;
	return {
		data: {
			dry_run: false,
			status: 'inserted',
			id,
			plan_id: a.plan_id,
			plan_version: a.plan_version,
			plan_status: nextPlanStatus
		},
		affectedIds: [{ table: 'goal_plan_checks', id: String(id) }],
		auditNotes: [issue('R-GOAL-00', `inserted kind=${a.kind} as_of=${a.as_of}`)],
		auditRequired: true
	};
}

function idempotent(
	row: GoalPlanCheckRow,
	w: Omit<GoalPlanCheckRow, 'id' | 'source_bot_id' | 'created_at'>,
	dryRun: boolean
): ToolHandlerOutcome {
	if (!sameContent(row, w))
		fail(
			'CONFLICT',
			issue(
				GOAL_RULES.idempotent,
				'client_ref was already used with different content; use a new client_ref',
				'client_ref'
			)
		);
	return {
		data: {
			dry_run: dryRun,
			status: 'unchanged',
			id: row.id,
			plan_id: row.plan_id,
			plan_version: row.plan_version
		},
		auditNotes: [issue('R-GOAL-00', 'unchanged (same client_ref, same content)')]
	};
}

export function registerGoalPlanTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([...GOAL_PLAN_TOOLS], reg.ctx));
	if (allowed.has(GET_GOAL_PLANS))
		registerAuditedTool(reg, {
			name: 'get_goal_plans',
			title: 'Get goal strategy plans (rules, lock state, recent checks)',
			description:
				`/goal에서 사용자가 저장한 목표 전략 계획을 읽는다(활성 계획, include_archived=true면 보관 계획도, 최대 ${GOAL_PLANS_LIMIT}개). ` +
				'계획마다 목표(target{date,kind amount|annual_return|total_return,value}), 시작 금액·월 적립·손실 한도, 종목(instruments[{holding_id,name,ticker,currency,ai_exposed}]), ' +
				'적립 규칙(rules: 입력 글자 그대로 — refPrice·tiers[{drop,extra}]·extraCap·bufferTarget·buffer·maxWeight·maxAi, 빈 글자는 규칙 없음), 비용(cost_profile), 나머지 입력(form), ' +
				'마지막 계산 요약(last_result), 잠금(locked_until·locked: 오늘 KST 기준), 최근 점검(recent_checks, checks_limit 0~20, 기본 5)을 돌려준다. ' +
				'빈 칸을 숫자로 바꾸지 말 것. 표가 아직 없으면 available=false·plans=[](오류 아님).',
			inputSchema: {
				include_archived: z.boolean().optional(),
				checks_limit: z.number().int().min(0).max(GOAL_CHECKS_LIMIT_MAX).optional()
			},
			strictInput: true,
			annotations: { readOnlyHint: true, idempotentHint: true },
			handler: getGoalPlansHandler
		});
	if (allowed.has(RECORD_GOAL_PLAN_CHECK))
		registerAuditedTool(reg, {
			name: 'record_goal_plan_check',
			title: 'Record a goal plan check (daily / thesis)',
			description:
				'목표 전략 계획의 점검 결과를 1건 남긴다(scope goal_plans:check 전용). 계획 본문은 바꾸지 못한다. ' +
				'입력(strict): plan_id(uuid), plan_version(get_goal_plans의 version — 다르면 CONFLICT, 다시 읽고 점검), as_of(YYYY-MM-DD, 오늘 KST 이하·366일 이내·계획 생성일(KST) 이후), ' +
				`kind daily|thesis|drop_compare, result(객체, 키 ≤64자, 깊이 ≤5, 저장 크기 ≤${GOAL_CHECK_RESULT_DB_MAX}B), note(선택, 1~${GOAL_CHECK_NOTE_MAX}자), ` +
				'client_ref(멱등 키 [A-Za-z0-9._:-]{1,80}, 예: fm:daily:2026-12-18 — 같은 키·같은 내용 재전송은 unchanged, 다른 내용은 CONFLICT), dry_run(선택). ' +
				'note 비교는 글자 바이트 그대로라 유니코드 정규화(NFC/NFD)만 달라도 CONFLICT. ' +
				'보관된 계획은 기록하지 않는다. 근거 없는 숫자를 result에 넣지 말 것(출처·기준일을 함께). 삭제·수정 도구는 없다. 표가 아직 없으면 INTERNAL(아무것도 쓰지 않음).',
			inputSchema: {
				plan_id: z.string(),
				plan_version: z.number(),
				as_of: z.string(),
				kind: z.string(),
				result: z.record(z.string(), z.unknown()),
				note: z.string().optional(),
				client_ref: z.string(),
				dry_run: z.boolean().optional()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: recordGoalPlanCheckHandler
		});
}
