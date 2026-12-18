/**
 * t520u 부동산 매일 동기화 MCP 도구(scope realestate:write, house-signal 키).
 * - 관심 단지(re_complexes)·청약 공고(re_subscriptions)는 '그날 찾은 전체 목록'을 as_of(KST 날짜)와 함께 올린다. 항목은 만들거나
 *   덮어쓸 뿐 지우지 않는다(봇 삭제·보관·복원 금지는 DB 가드). 보낸 항목은 last_seen_date = as_of 로 표시된다.
 * - 목록을 다 올린 뒤 complete_re_sync 로 완료를 표시한다. 화면은 '카테고리의 최근 완료일'보다 last_seen이 이전인 항목만
 *   '없어진 매물'로 그린다 → 일부만 올라온 날·실패한 날은 완료 표시가 없어 전체가 없어진 것처럼 보이지 않는다.
 * - 같은 날 다시 보내도 같은 결과(멱등). 보내지 않은 선택 열은 그대로 둔다. meta를 보내면 meta 전체가 바뀐다.
 * - 쓰기 도구는 dry_run 필수(true면 검사만). 쓰기 전 감사 기록을 못 남기면 쓰지 않는다. 소유자는 키에서만(R-PERM-03).
 */
import { z } from 'zod';
import { monthDay } from '$lib/realestate/stale';
import {
	countReSeen,
	findExistingRe,
	probeDealTypeColumn,
	probeRationaleColumn,
	runCategoryOf,
	type ReDealType,
	latestReSyncRun,
	recordReSyncRun,
	upsertReMarketStats,
	upsertReRows,
	upsertReSnapshots,
	type ReCategory,
	type RepoClient
} from '$lib/server/repo';
import { McpToolError } from '../errors';
import { filterToolsByScopes } from '../scopes';
import type { McpRuleIssue } from '../types';
import { unwrapDb } from './db-error';
import { crossCheckRationale, rationaleSchema, scoresSchema } from './rationaleSchema';
import {
	registerAuditedTool,
	type ToolHandlerInput,
	type ToolHandlerOutcome,
	type ToolRegistrationContext
} from './register';

export const RE_SYNC_TOOLS = new Set<string>([
	'upsert_re_complexes',
	'upsert_re_subscriptions',
	'upsert_re_market_stats',
	'complete_re_sync',
	'get_re_sync_status'
]);

export const RE_COMPLEX_BATCH_MAX = 50;
export const RE_SUB_BATCH_MAX = 100;
export const RE_STAT_BATCH_MAX = 200;
/** as_of 는 오늘(KST)부터 이만큼 전까지만(오래된 날짜로 잘못 보내는 사고 방지) */
export const RE_AS_OF_MAX_AGE_DAYS = 14;
/** 새 완료 목록이 직전(또는 현재) 목록의 이 비율 미만이면 confirm_shrink 없이는 거부 */
export const RE_SHRINK_RATIO = 0.5;
export const reClock = { now: () => Date.now() };

const R = {
	schema: 'R-RE-01',
	notFound: 'R-RE-02',
	consistency: 'R-RE-03',
	storage: 'R-RE-04',
	identity: 'R-PERM-03',
	owned: 'R-PERM-01'
} as const;

const issue = (rule: string, message: string, field?: string): McpRuleIssue => ({
	rule,
	message,
	...(field ? { field } : {})
});

function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for realestate tool');
	return repo;
}
const fail = (code: 'VALIDATION' | 'CONFLICT' | 'INTERNAL', ...issues: McpRuleIssue[]): never => {
	throw new McpToolError(code, issues);
};
function notReadyRationale(): never {
	return fail(
		'INTERNAL',
		issue(
			R.storage,
			'rationale storage is not enabled yet (migration 20261218100000_re_rationale pending); nothing was written — resend without rationale or after the migration',
			'rationale'
		)
	);
}
function notReadyDealType(): never {
	return fail(
		'INTERNAL',
		issue(
			R.storage,
			'jeonse storage is not enabled yet (migration 20261224090000_re_deal_type pending); nothing was read or written',
			'deal_type'
		)
	);
}
function notReady(): never {
	return fail(
		'INTERNAL',
		issue(
			R.storage,
			'realestate sync storage is not enabled yet (migration pending); nothing was read or written'
		)
	);
}
const repo = (input: ToolHandlerInput) => requireRepo(input.repo);
function guardIdentity(input: ToolHandlerInput) {
	if (input.ruleIds.includes(R.identity))
		fail(
			'VALIDATION',
			issue(
				R.identity,
				'identity fields are server-owned; the owner comes from the key',
				'owner_id'
			)
		);
}

export function kstToday(): string {
	return new Date(reClock.now() + 9 * 3600_000).toISOString().slice(0, 10);
}
function dayNum(d: string): number {
	const [y, m, dd] = d.split('-').map(Number);
	return Date.UTC(y, m - 1, dd) / 86_400_000;
}
function validDate(s: string): boolean {
	const t = Date.parse(`${s}T00:00:00Z`);
	return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}
export const ymd = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
	.refine(validDate, 'not a real date');

/** as_of 검사: 오늘(KST) 이전·14일 이내 */
function checkAsOf(asOf: string, field = 'as_of') {
	const today = kstToday();
	if (dayNum(asOf) > dayNum(today))
		fail('VALIDATION', issue(R.schema, `as_of must not be after today (KST ${today})`, field));
	if (dayNum(today) - dayNum(asOf) > RE_AS_OF_MAX_AGE_DAYS)
		fail(
			'VALIDATION',
			issue(
				R.schema,
				`as_of must be within ${RE_AS_OF_MAX_AGE_DAYS} days of today (KST ${today})`,
				field
			)
		);
}

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
const httpsLink = z
	.string()
	.trim()
	.max(500)
	.refine((v) => /^https:\/\//i.test(v), 'https link only')
	.nullable()
	.optional();
const jsonObj = (maxBytes: number) =>
	z
		.record(z.string(), z.unknown())
		.refine((v) => JSON.stringify(v).length <= maxBytes, `max ${maxBytes} bytes`);

const SOURCES = ['zigbang', 'naver', 'kb', 'reb', 'molit', 'internal'] as const;

export const complexItemShape = {
	external_id: text(40),
	external_source: z.enum(SOURCES).optional(),
	name: text(120),
	sido: text(20),
	sigungu: optText(30),
	dong: optText(30),
	address: optText(200),
	lat: z.number().min(33).max(39).nullable().optional(),
	lng: z.number().min(124).max(132).nullable().optional(),
	households: z.number().int().positive().max(100000).nullable().optional(),
	built_year: z.number().int().min(1900).max(2100).nullable().optional(),
	builder: optText(80),
	main_type: optText(40),
	total_score: z.number().min(0).max(100).nullable().optional(),
	rating: z
		.number()
		.min(1)
		.max(5)
		.refine((v) => Number.isInteger(v * 2), 'rating must be a multiple of 0.5')
		.nullable()
		.optional(),
	scoring_version: optText(300),
	is_target: z.boolean(),
	meta: jsonObj(20_000).optional(),
	/** re-rationale: 9항목 점수(키 9개 정확히·0–100). 보내면 scores 칸 전체 교체 */
	scores: scoresSchema.optional(),
	/** re-rationale: 점수 근거 v1(≤20,000바이트). meta 와 별개 칸 — 보내도 meta(i7_roles)는 그대로 */
	rationale: rationaleSchema.optional(),
	med_price: z.number().int().positive().max(10_000_000).nullable().optional(),
	ask_min: z.number().int().positive().max(10_000_000).nullable().optional(),
	ask_max: z.number().int().positive().max(10_000_000).nullable().optional()
};
const complexItem = z.strictObject(complexItemShape);

export const subItemShape = {
	external_id: text(60),
	name: text(160),
	sido: optText(20),
	sigungu: optText(30),
	households: z.number().int().positive().max(100000).nullable().optional(),
	apply_start: ymd.nullable().optional(),
	apply_end: ymd.nullable().optional(),
	announce_date: ymd.nullable().optional(),
	price_range: optText(120),
	competition: jsonObj(4_000).optional(),
	link: httpsLink,
	meta: jsonObj(8_000).optional()
};
const subItem = z.strictObject(subItemShape).superRefine((v, ctx) => {
	const { apply_start: s, apply_end: e, announce_date: a } = v;
	if (s && e && s > e)
		ctx.addIssue({
			code: 'custom',
			message: 'apply_start must be <= apply_end',
			path: ['apply_end']
		});
	if (e && a && e > a)
		ctx.addIssue({
			code: 'custom',
			message: 'apply_end must be <= announce_date',
			path: ['announce_date']
		});
});

export const statItemShape = {
	source: z.enum(['reb', 'kb']),
	cadence: z.enum(['weekly', 'monthly']),
	as_of: ymd,
	published_at: ymd,
	region: text(40),
	metric: z.enum(['sale', 'jeonse', 'buyer_dominance']),
	value: z.number().finite().min(-1e9).max(1e9),
	is_primary: z.boolean().optional(),
	link: httpsLink
};
const statItem = z.strictObject(statItemShape);

function zIssues(err: z.ZodError, prefix: string): McpRuleIssue[] {
	return err.issues
		.slice(0, 20)
		.map((i) =>
			issue(R.schema, i.message, [prefix, ...i.path.map(String)].filter(Boolean).join('.'))
		);
}
function invalid(err: z.ZodError, prefix = ''): never {
	return fail('VALIDATION', ...zIssues(err, prefix));
}

/** 객체에서 undefined 열을 뺀다(보내지 않은 열은 DB에서 그대로) */
function defined<T extends Record<string, unknown>>(o: T): Record<string, unknown> {
	return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

const keyOf = (src: string | null | undefined, id: string) => `${src ?? 'zigbang'}:${id}`;

// ── 관심 단지·청약 공통: 항목 업서트 + last_seen_date
type SyncKind = ReCategory;

async function precheck(
	repo: RepoClient,
	kind: SyncKind,
	items: readonly { external_id: string; external_source?: string }[],
	botId: string | null,
	deal: ReDealType = 'sale',
	dealColumn = false
) {
	const dup = new Set<string>();
	const seen = new Set<string>();
	for (const it of items) {
		const k = keyOf(it.external_source, it.external_id);
		if (seen.has(k)) dup.add(k);
		seen.add(k);
	}
	if (dup.size)
		fail(
			'VALIDATION',
			...[...dup]
				.slice(0, 10)
				.map((k) => issue(R.consistency, `duplicate item in one call: ${k}`, 'items'))
		);
	const ex = await findExistingRe(
		repo,
		kind,
		items.map((i) => i.external_id),
		deal,
		dealColumn
	);
	if (ex.missing) notReady();
	unwrapDb({ data: null, error: ex.error });
	const byKey = new Map<string, Record<string, unknown>>();
	for (const r of ex.rows) {
		const key =
			kind === 'complexes'
				? keyOf(r.external_source as string, r.external_id as string)
				: (r.external_id as string);
		byKey.set(key, r);
	}
	const issues: McpRuleIssue[] = [];
	for (const it of items) {
		const r = byKey.get(
			kind === 'complexes' ? keyOf(it.external_source, it.external_id) : it.external_id
		);
		if (!r) continue;
		if (r.archived_at)
			issues.push(
				issue(R.owned, `archived by the user — drop it from the list: ${it.external_id}`, 'items')
			);
		else if (r.source_bot_id !== botId)
			issues.push(
				issue(
					R.owned,
					`row was not created by this key (PM must adopt existing rows first): ${it.external_id}`,
					'items'
				)
			);
	}
	if (issues.length) fail('CONFLICT', ...issues.slice(0, 20));
	return byKey;
}

const dealTypeArg = z.enum(['sale', 'jeonse']).optional();

/** re-deal-type: deal_type 칸 존재 여부. 없으면(마이그레이션 전) 전세 요청은 '준비 안 됨' */
async function dealColumnState(repo: RepoClient, deal: ReDealType): Promise<boolean> {
	const pr = await probeDealTypeColumn(repo);
	unwrapDb({ data: null, error: pr.error });
	if (!pr.present && deal === 'jeonse') notReadyDealType();
	return pr.present;
}

const complexTool = z.strictObject({
	as_of: ymd,
	items: z.array(complexItem).min(1).max(RE_COMPLEX_BATCH_MAX),
	/** re-deal-type: 호출 단위 거래유형(기본 sale). 한 호출에는 한 거래유형만 */
	deal_type: dealTypeArg,
	dry_run: z.boolean()
});

export async function upsertReComplexesHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const p = complexTool.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const { as_of, items, dry_run } = p.data!;
	const deal: ReDealType = p.data!.deal_type ?? 'sale';
	checkAsOf(as_of);
	const crossIssues: McpRuleIssue[] = [];
	const warnings: string[] = [];
	items.forEach((it, i) => {
		const c = crossCheckRationale(R.consistency, i, as_of, it);
		crossIssues.push(...c.issues);
		warnings.push(...c.warnings);
	});
	if (crossIssues.length) fail('VALIDATION', ...crossIssues.slice(0, 20));
	const repo = requireRepo(input.repo);
	const dealColumn = await dealColumnState(repo, deal);
	const existing = await precheck(
		repo,
		'complexes',
		items,
		input.ctx.botClientId ?? null,
		deal,
		dealColumn
	);
	// 칸이 아직 없으면(마이그레이션 전) 아무것도 쓰기 전에 알린다 — dry_run 에서도 같은 답
	if (items.some((i) => i.rationale !== undefined)) {
		const pr = await probeRationaleColumn(repo);
		if (pr.missing) notReadyRationale();
		unwrapDb({ data: null, error: pr.error });
	}
	const create = items.filter((i) => !existing.has(keyOf(i.external_source, i.external_id))).length;
	const priced = (i: (typeof items)[number]) =>
		i.med_price != null || i.ask_min != null || i.ask_max != null;
	/** 가격이 있거나 총점이 있으면 그날 스냅샷을 쓴다(총점 → snapshot.score, 점수 추이) */
	const snaps = items.filter((i) => priced(i) || i.total_score != null);
	const summary = {
		as_of,
		...(deal === 'jeonse' ? { deal_type: deal } : {}),
		items: items.length,
		created: create,
		updated: items.length - create,
		price_snapshots: items.filter(priced).length,
		...(items.some(
			(i) => i.scores !== undefined || i.rationale !== undefined || i.total_score != null
		)
			? {
					scores: items.filter((i) => i.scores !== undefined).length,
					rationale: items.filter((i) => i.rationale !== undefined).length,
					score_snapshots: items.filter((i) => i.total_score != null).length
				}
			: {}),
		...(warnings.length ? { warnings: warnings.slice(0, 20) } : {})
	};
	if (dry_run) return { data: { dry_run: true, ...summary } };
	await input.auditIntent([
		issue('R-RE-00', `pre-write intent: complexes as_of=${as_of} n=${items.length}`)
	]);
	const rows = items.map((it) => {
		const { med_price: _m, ask_min: _a, ask_max: _x, external_source, ...rest } = it;
		void _m;
		void _a;
		void _x;
		const prev = existing.get(keyOf(external_source, it.external_id));
		const prevSeen = (prev?.last_seen_date as string | null | undefined) ?? null;
		return {
			...defined(rest),
			external_source: external_source ?? 'zigbang',
			last_seen_date: prevSeen && prevSeen > as_of ? prevSeen : as_of
		};
	});
	const w = await upsertReRows(repo, 'complexes', rows, { deal, dealColumn });
	const saved = unwrapDb({ data: w.data, error: w.error });
	if (snaps.length) {
		const idOf = new Map(
			saved.map((r) => [
				keyOf(r.external_source as string, r.external_id as string),
				r.id as string
			])
		);
		const sRows = snaps.map((it) => ({
			complex_id: idOf.get(keyOf(it.external_source, it.external_id)),
			as_of,
			...defined({
				med_price: it.med_price,
				ask_min: it.ask_min,
				ask_max: it.ask_max,
				score: it.total_score ?? undefined
			})
		}));
		if (sRows.some((r) => !r.complex_id))
			fail('INTERNAL', issue(R.storage, 'saved complex ids missing for snapshots'));
		const s = await upsertReSnapshots(repo, sRows);
		unwrapDb({ data: null, error: s.error });
	}
	return {
		data: { dry_run: false, ...summary, next: 'after the full list is sent call complete_re_sync' },
		affectedIds: saved.slice(0, 50).map((r) => ({ table: 're_complexes', id: r.id as string })),
		auditRequired: true
	};
}

const subTool = z.strictObject({
	as_of: ymd,
	items: z.array(subItem).min(1).max(RE_SUB_BATCH_MAX),
	dry_run: z.boolean()
});

export async function upsertReSubscriptionsHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const p = subTool.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const { as_of, items, dry_run } = p.data!;
	checkAsOf(as_of);
	const repo = requireRepo(input.repo);
	const existing = await precheck(repo, 'subscriptions', items, input.ctx.botClientId ?? null);
	const create = items.filter((i) => !existing.has(i.external_id)).length;
	const summary = { as_of, items: items.length, created: create, updated: items.length - create };
	if (dry_run) return { data: { dry_run: true, ...summary } };
	await input.auditIntent([
		issue('R-RE-00', `pre-write intent: subscriptions as_of=${as_of} n=${items.length}`)
	]);
	const rows = items.map((it) => {
		const prevSeen =
			(existing.get(it.external_id)?.last_seen_date as string | null | undefined) ?? null;
		return { ...defined(it), last_seen_date: prevSeen && prevSeen > as_of ? prevSeen : as_of };
	});
	const w = await upsertReRows(repo, 'subscriptions', rows);
	const saved = unwrapDb({ data: w.data, error: w.error });
	return {
		data: { dry_run: false, ...summary, next: 'after the full list is sent call complete_re_sync' },
		affectedIds: saved.slice(0, 50).map((r) => ({ table: 're_subscriptions', id: r.id as string })),
		auditRequired: true
	};
}

const statsTool = z.strictObject({
	stats: z.array(statItem).min(1).max(RE_STAT_BATCH_MAX),
	dry_run: z.boolean()
});

export async function upsertReMarketStatsHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const p = statsTool.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const { stats, dry_run } = p.data!;
	const today = kstToday();
	for (const [i, s] of stats.entries()) {
		if (dayNum(s.as_of) > dayNum(today) || dayNum(s.published_at) > dayNum(today))
			fail(
				'VALIDATION',
				issue(R.schema, `as_of/published_at must not be after today (KST ${today})`, `stats.${i}`)
			);
	}
	const keys = new Set(
		stats.map((s) => [s.source, s.cadence, s.as_of, s.region, s.metric].join('|'))
	);
	if (keys.size !== stats.length)
		fail('VALIDATION', issue(R.consistency, 'duplicate stat key in one call', 'stats'));
	const latest = stats.reduce((m, s) => (s.as_of > m ? s.as_of : m), '');
	const summary = { stats: stats.length, latest_as_of: latest };
	if (dry_run) return { data: { dry_run: true, ...summary } };
	await input.auditIntent([
		issue('R-RE-00', `pre-write intent: market stats n=${stats.length} latest=${latest}`)
	]);
	const w = await upsertReMarketStats(
		repo(input),
		stats.map((s) => defined(s))
	);
	unwrapDb({ data: null, error: w.error });
	return {
		data: { dry_run: false, ...summary },
		affectedIds: [{ table: 're_market_stats', id: latest }],
		auditRequired: true
	};
}

const completeTool = z.strictObject({
	category: z.enum(['complexes', 'subscriptions']),
	as_of: ymd,
	expected_count: z.number().int().min(1).max(5000),
	confirm_shrink: z.boolean().optional(),
	/** re-deal-type: category=complexes 일 때 거래유형(기본 sale). jeonse 는 'complexes_jeonse' 완료 기록 */
	deal_type: dealTypeArg,
	dry_run: z.boolean()
});

export async function completeReSyncHandler(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const p = completeTool.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const { category, as_of, expected_count, confirm_shrink, dry_run } = p.data!;
	const deal: ReDealType = p.data!.deal_type ?? 'sale';
	if (deal === 'jeonse' && category !== 'complexes')
		invalid2('deal_type jeonse is only for category=complexes', 'deal_type');
	checkAsOf(as_of);
	const r = requireRepo(input.repo);
	const dealColumn = category === 'complexes' ? await dealColumnState(r, deal) : false;
	const runCat = runCategoryOf(category, deal);
	const [counts, last] = await Promise.all([
		countReSeen(r, category, as_of, { deal, dealColumn }),
		latestReSyncRun(r, runCat)
	]);
	if (counts.missing || last.missing) notReady();
	const c = unwrapDb({ data: counts.data, error: counts.error });
	const prev = unwrapDb({ data: last.data, error: last.error });
	if (prev && as_of < prev.as_of)
		fail(
			'VALIDATION',
			issue(
				R.consistency,
				`as_of ${as_of} is older than the latest completed sync ${prev.as_of}`,
				'as_of'
			)
		);
	if (c.seen !== expected_count)
		fail(
			'VALIDATION',
			issue(
				R.consistency,
				`the server saw ${c.seen} item(s) with last_seen=${as_of} but expected_count=${expected_count}; resend the missing items (or fix the count), then complete again. Nothing was marked complete.`,
				'expected_count'
			)
		);
	const baseline = prev ? prev.item_count : c.active;
	if (baseline > 0 && expected_count < baseline * RE_SHRINK_RATIO && !confirm_shrink)
		fail(
			'VALIDATION',
			issue(
				R.consistency,
				`expected_count ${expected_count} is under ${RE_SHRINK_RATIO * 100}% of ${prev ? 'the previous completed list' : 'the current active list'} (${baseline}). If that is truly today's full list, resend with confirm_shrink=true.`,
				'confirm_shrink'
			)
		);
	const out = {
		category,
		...(deal === 'jeonse' ? { deal_type: deal } : {}),
		as_of,
		item_count: expected_count,
		active_total: c.active,
		gone_now: c.gone
	};
	if (dry_run) return { data: { dry_run: true, ...out } };
	await input.auditIntent([
		issue(
			'R-RE-00',
			`pre-write intent: complete sync ${category} as_of=${as_of} n=${expected_count} gone=${c.gone}`
		)
	]);
	const w = await recordReSyncRun(r, runCat, as_of, expected_count);
	unwrapDb({ data: null, error: w.error });
	return {
		data: { dry_run: false, ...out },
		affectedIds: [{ table: 're_sync_runs', id: `${category}:${as_of}` }],
		auditRequired: true
	};
}

const statusTool = z.strictObject({
	/** re-deal-type: jeonse 면 전세 관심 단지(complexes_jeonse) 상태도 함께 준다 */
	deal_type: dealTypeArg
});

function invalid2(message: string, field: string): never {
	return fail('VALIDATION', issue(R.schema, message, field));
}

export async function reSyncStatusHandler(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	const p = statusTool.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const wantJeonse = p.data!.deal_type === 'jeonse';
	const r = requireRepo(input.repo);
	const today = kstToday();
	const out: Record<string, unknown> = { today_kst: today };
	// 칸이 없으면 예전처럼 전부 매매. 있으면 매매 행만 센다(전세 행이 매매 수에 섞이지 않게)
	const probe = await probeDealTypeColumn(r);
	unwrapDb({ data: null, error: probe.error });
	const dealColumn = probe.present;
	for (const cat of ['complexes', 'subscriptions'] as const) {
		const last = await latestReSyncRun(r, cat);
		if (last.missing) notReady();
		const run = unwrapDb({ data: last.data, error: last.error });
		const asOf = run?.as_of ?? today;
		const c = await countReSeen(r, cat, asOf, { deal: 'sale', dealColumn });
		if (c.missing) notReady();
		const counts = unwrapDb({ data: c.data, error: c.error });
		out[cat] = {
			latest_completed_as_of: run?.as_of ?? null,
			latest_completed_label: run ? `${monthDay(run.as_of)} 기준` : null,
			latest_item_count: run?.item_count ?? null,
			active_rows: counts.active,
			seen_on_latest: counts.seen,
			gone_now: run ? counts.gone : 0
		};
	}
	if (wantJeonse) {
		if (!dealColumn) {
			out.complexes_jeonse = { ready: false };
		} else {
			const last = await latestReSyncRun(r, 'complexes_jeonse');
			if (last.missing) notReady();
			const run = unwrapDb({ data: last.data, error: last.error });
			const asOf = run?.as_of ?? today;
			const c = await countReSeen(r, 'complexes', asOf, { deal: 'jeonse', dealColumn });
			if (c.missing) notReady();
			const counts = unwrapDb({ data: c.data, error: c.error });
			out.complexes_jeonse = {
				ready: true,
				latest_completed_as_of: run?.as_of ?? null,
				latest_completed_label: run ? `${monthDay(run.as_of)} 기준` : null,
				latest_item_count: run?.item_count ?? null,
				active_rows: counts.active,
				seen_on_latest: counts.seen,
				gone_now: run ? counts.gone : 0
			};
		}
	}
	return { data: out };
}

const COMMON =
	"소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다(지우지 않고 날짜로 '없어짐'을 판별). ";

export function registerRealestateTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([...RE_SYNC_TOOLS], reg.ctx));
	if (allowed.has('upsert_re_complexes'))
		registerAuditedTool(reg, {
			name: 'upsert_re_complexes',
			title: 'Upsert watch complexes found on a date (daily full-list sync)',
			description:
				`관심 단지(지도·관심 단지 탭) 항목을 만들거나 덮어쓴다. as_of = 그날(KST, 오늘~${RE_AS_OF_MAX_AGE_DAYS}일 전). ` +
				`한 번에 최대 ${RE_COMPLEX_BATCH_MAX}개 — 그날 찾은 전체 목록을 나눠서 보내고, 다 보낸 뒤 complete_re_sync(category=complexes)로 완료를 표시한다. ` +
				'키 = external_source(기본 zigbang)+external_id. 보낸 항목은 last_seen_date=as_of. 보내지 않은 선택 열은 그대로, meta를 보내면 meta 전체가 바뀐다(i7_roles 등 포함해서 보낼 것). ' +
				'med_price·ask_min·ask_max(만원 정수)를 주면 그날 가격 스냅샷도 같이 기록한다. total_score 를 주면 그날 스냅샷 score 에도 기록한다(점수 추이, 가격 없이도). ' +
				'scores = 9항목 점수 {transit,job,infra,school,dev,complex,price,opinion,liq} 각 0–100, 9개 모두 필요, 보내면 scores 전체 교체. ' +
				'rationale = 점수 근거 v1 JSON(≤20,000바이트, as_of = 호출 as_of, 같은 항목에 scores 필수, items 9개 = scores 와 같은 점수, weights 합 100, 한 항목 안 링크 URL 중복 금지, 글에 NUL(\\u0000) 금지) — meta 와 별개라 i7_roles 는 그대로, 보내면 rationale 전체 교체, 총점 검산 차이는 warnings 로만 알림. ' +
				'보관된 단지·이 키가 만들지 않은 기존 행은 거부(CONFLICT). dry_run 필수. ' +
				'deal_type = sale(기본, 매매) | jeonse(전세) — 호출 단위, 한 호출에는 한 거래유형만. 보내지 않으면 매매. 같은 단지를 매매·전세로 각각 올릴 수 있다. ' +
				COMMON,
			inputSchema: {
				as_of: ymd,
				items: z.array(z.strictObject(complexItemShape)).min(1).max(RE_COMPLEX_BATCH_MAX),
				deal_type: dealTypeArg,
				dry_run: z.boolean()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: upsertReComplexesHandler
		});
	if (allowed.has('upsert_re_subscriptions'))
		registerAuditedTool(reg, {
			name: 'upsert_re_subscriptions',
			title: 'Upsert subscription (청약) notices found on a date (daily full-list sync)',
			description:
				`청약 공고(청약 탭) 항목을 만들거나 덮어쓴다. as_of = 그날(KST). 한 번에 최대 ${RE_SUB_BATCH_MAX}개. 키 = external_id(청약홈 공고번호). ` +
				'날짜는 YYYY-MM-DD, apply_start ≤ apply_end ≤ announce_date. link는 https만. 그날 전체 목록을 다 보낸 뒤 complete_re_sync(category=subscriptions). dry_run 필수. ' +
				COMMON,
			inputSchema: {
				as_of: ymd,
				items: z.array(z.strictObject(subItemShape)).min(1).max(RE_SUB_BATCH_MAX),
				dry_run: z.boolean()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: upsertReSubscriptionsHandler
		});
	if (allowed.has('upsert_re_market_stats'))
		registerAuditedTool(reg, {
			name: 'upsert_re_market_stats',
			title: 'Upsert real-estate market statistics (시세 동향)',
			description:
				`시세 동향 통계 행을 만들거나 덮어쓴다(최대 ${RE_STAT_BATCH_MAX}행). 키 = source(reb|kb)+cadence(weekly|monthly)+as_of+region+metric(sale|jeonse|buyer_dominance). ` +
				'published_at(발표일) 필수. 같은 키를 다시 보내면 값만 갱신(멱등). 완료 표시는 필요 없다. dry_run 필수. ' +
				COMMON,
			inputSchema: {
				stats: z.array(z.strictObject(statItemShape)).min(1).max(RE_STAT_BATCH_MAX),
				dry_run: z.boolean()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: upsertReMarketStatsHandler
		});
	if (allowed.has('complete_re_sync'))
		registerAuditedTool(reg, {
			name: 'complete_re_sync',
			title: "Mark a category's full-list sync for a date as complete",
			description:
				'그날 전체 목록을 다 보냈다고 표시한다(category = complexes | subscriptions). expected_count = 그날 전체 목록 개수 — 서버가 last_seen_date=as_of 로 센 개수와 같을 때만 완료로 기록한다(다르면 아무것도 표시하지 않고 오류). ' +
				"완료일보다 이전에 마지막으로 찾은 항목이 화면에서 '없어진 매물'(회색·취소선·맨 아래)이 된다. 새 목록이 직전 목록의 50% 미만이면 confirm_shrink=true 없이는 거부(수집 실패 방지). " +
				'같은 날 다시 호출해도 같은 결과. dry_run 필수. ' +
				'deal_type = jeonse 면 전세 관심 단지 목록의 완료로 따로 기록한다(category=complexes 에서만). 보내지 않으면 매매. ' +
				COMMON,
			inputSchema: {
				category: z.enum(['complexes', 'subscriptions']),
				as_of: ymd,
				expected_count: z.number().int().min(1).max(5000),
				confirm_shrink: z.boolean().optional(),
				deal_type: dealTypeArg,
				dry_run: z.boolean()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: completeReSyncHandler
		});
	if (allowed.has('get_re_sync_status'))
		registerAuditedTool(reg, {
			name: 'get_re_sync_status',
			title: 'Read the latest completed sync per category',
			description:
				'카테고리(관심 단지·청약)별 가장 최근 완료일·완료 개수·보관 안 된 행 수·그날 찾은 수·지금 없어진 수를 읽는다. ' +
				COMMON,
			inputSchema: { deal_type: dealTypeArg },
			strictInput: true,
			annotations: { readOnlyHint: true },
			handler: reSyncStatusHandler
		});
}
