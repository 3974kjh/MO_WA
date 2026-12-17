/**
 * G7b — 과거 월말 시계열 MCP 도구.
 * - upsert_return_series (scope returns:write, import:all로는 안 열림): 박스 배치(finance-manager, 매일 07:10 KST)가 올린다.
 *   요청 ≤128KB(zod 전에 선검사), 항목 1~8개, 소유자는 키에서만(R-PERM-03). 삭제 도구 없음.
 *   항목마다: 없음 → inserted / 같은 sha256·같은 first·last → unchanged(쓰기 없음) / 다름 → updated(전체 덮어쓰기, 과거 값이 바뀌면 감사 경고 R-RET-02) /
 *   다른 봇이 만든 행 → rejected CONFLICT / 보관된 행 → rejected ARCHIVED. dry_run=true면 검증·비교만(쓰기 0).
 *   sha256은 서버가 배치와 같은 정규 JSON으로 다시 계산해 맞는지 확인한다(returnSeriesHash.ts, 다르면 VALIDATION — G7b L-1).
 *   해시는 v·키·basis·통화·first_month·levels만 덮는다 → unchanged 판정은 해시·기간에 더해 이름·자산 종류·시장·배당·출처(fetched_at 제외)·품질 내용도 같아야 한다.
 *   fetched_at만 바뀐 재전송은 unchanged(매일 같은 값을 다시 쓰지 않음).
 *   NUL·짝 없는 서로게이트 글자, 저장 크기는 쓰기 전에 전부 거절한다(부분 쓰기 없음 — L-3). 그래도 저장소가 한 항목을 거절하면
 *   그 항목만 rejected STORAGE로 돌려주고 이미 쓴 항목은 affectedIds·감사에 남긴다.
 * - list_return_series (scope read): levels 없이 키·기간·가져온 시각·판단 보류 결과만(신선도 점검용, 최대 50개).
 * - 표가 아직 없으면(마이그레이션 적용 전) INTERNAL R-RET-06 'not enabled yet' — 아무것도 쓰지 않는다.
 * - 쓰기 전 감사 기록(auditIntent)을 못 남기면 쓰지 않는다. 쓰기 뒤 감사 실패는 명시적 오류(재전송은 멱등).
 */
import { z } from 'zod';
import {
	SERIES_KEY_RE,
	assessHold,
	monthAdd,
	type ReturnSeriesRecord
} from '$lib/goal/returnSeries';
import {
	countReturnSeries,
	getReturnSeriesHeads,
	insertReturnSeries,
	listReturnSeries,
	updateReturnSeries,
	type RepoClient,
	type ReturnSeriesHead
} from '$lib/server/repo';
import { McpToolError } from '../errors';
import { kstDate } from '../marketCalendar';
import { filterToolsByScopes } from '../scopes';
import type { McpRuleIssue } from '../types';
import { unwrapDb } from './db-error';
import { canonicalReturnSeriesSha256 } from './returnSeriesHash';
import {
	registerAuditedTool,
	type ToolHandlerInput,
	type ToolHandlerOutcome,
	type ToolRegistrationContext
} from './register';
import {
	RET_ITEMS_MAX,
	RET_MAX_REQUEST_BYTES,
	RET_OWNER_ROWS_MAX,
	RET_RULES,
	storedSizeViolations,
	UpsertReturnSeriesInput
} from './returnSeriesSchema';

export const UPSERT_RETURN_SERIES = 'upsert_return_series';
export const LIST_RETURN_SERIES = 'list_return_series';
export const RETURN_SERIES_TOOLS = new Set<string>([UPSERT_RETURN_SERIES, LIST_RETURN_SERIES]);
/** list_return_series가 한 번에 돌려주는 최대 개수 */
export const RET_LIST_MAX = 50;
/** 시계(시험에서 바꾼다) */
export const returnSeriesClock = { now: () => Date.now() };

const enc = new TextEncoder();
const issue = (rule: string, message: string, field?: string): McpRuleIssue => ({
	rule,
	message,
	...(field ? { field } : {})
});
const fail = (
	code: 'VALIDATION' | 'PAYLOAD_TOO_LARGE' | 'INTERNAL',
	...issues: McpRuleIssue[]
): never => {
	throw new McpToolError(code, issues);
};
function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for return series tool');
	return repo;
}
function pgCode(err: unknown): unknown {
	return err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
}
function notReady(read = false): never {
	return fail(
		'INTERNAL',
		issue(
			RET_RULES.storage,
			read
				? 'return series storage is not enabled yet; nothing to list'
				: 'return series storage is not enabled yet; nothing was written'
		)
	);
}

type Status = 'inserted' | 'updated' | 'unchanged' | 'rejected';
type ItemResult = {
	series_key: string;
	status: Status;
	reason?: 'CONFLICT' | 'ARCHIVED' | 'STORAGE';
};

/** 과거 값이 바뀐 첫 달(옛 값과 새 값이 둘 다 있고 다른 달). 없으면 null. */
export function firstChangedMonth(
	old: { first_month: string; levels: readonly (number | null)[] },
	next: { first_month: string; levels: readonly (number | null)[] }
): string | null {
	for (let i = 0; i < old.levels.length; i++) {
		const m = monthAdd(old.first_month, i);
		const j = monthDiffIdx(next.first_month, m);
		if (j < 0 || j >= next.levels.length) continue;
		const a = old.levels[i];
		const b = next.levels[j];
		if (a === null || b === null) continue;
		if (Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(a))) return m;
	}
	return null;
}
/** 저장돼 있던 기간 일부가 새 값에서 빠졌는지(앞쪽 first_month가 늦어지거나 끝 last_month가 빨라짐, L-2). 없으면 null */
export function droppedHistory(
	old: { first_month: string; last_month: string },
	next: { first_month: string; last_month: string }
): string | null {
	const parts: string[] = [];
	if (next.first_month > old.first_month) parts.push(`before=${next.first_month}`);
	if (next.last_month < old.last_month) parts.push(`after=${next.last_month}`);
	return parts.length
		? `old=${old.first_month}~${old.last_month} new=${next.first_month}~${next.last_month} dropped_${parts.join(' dropped_')}`
		: null;
}

/** NUL 또는 짝 없는 서로게이트가 든 문자열 경로(깊이 우선, 첫 번째). Postgres text·jsonb가 받지 못한다 */
export function badTextPath(v: unknown, path = ''): string | null {
	if (typeof v === 'string') {
		if (v.includes('\u0000')) return path || '(root)';
		for (let i = 0; i < v.length; i++) {
			const c = v.charCodeAt(i);
			if (c >= 0xd800 && c <= 0xdbff) {
				const d = v.charCodeAt(i + 1);
				if (d >= 0xdc00 && d <= 0xdfff) {
					i++;
					continue;
				}
				return path || '(root)';
			}
			if (c >= 0xdc00 && c <= 0xdfff) return path || '(root)';
		}
		return null;
	}
	if (Array.isArray(v)) {
		for (let i = 0; i < v.length; i++) {
			const p = badTextPath(v[i], `${path}.${i}`);
			if (p) return p;
		}
		return null;
	}
	if (v && typeof v === 'object') {
		for (const [k, x] of Object.entries(v)) {
			const p = badTextPath(k, path) ? `${path}.(key)` : badTextPath(x, `${path}.${k}`);
			if (p) return p;
		}
	}
	return null;
}

function stable(v: unknown): string {
	if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
	if (v && typeof v === 'object')
		return (
			'{' +
			Object.keys(v)
				.sort()
				.map((k) => JSON.stringify(k) + ':' + stable((v as Record<string, unknown>)[k]))
				.join(',') +
			'}'
		);
	return JSON.stringify(v);
}
/** 해시가 덮지 않는 칸의 내용 비교(fetched_at 제외) */
function sameMeta(
	h: ReturnSeriesHead,
	it: {
		name: string;
		asset_class: string;
		market: string;
		dividends_included: boolean;
		source: object;
		quality: object;
	}
): boolean {
	const strip = (s: object) => {
		const { fetched_at: _f, ...rest } = s as Record<string, unknown>;
		void _f;
		return rest;
	};
	return (
		h.name === it.name &&
		h.asset_class === it.asset_class &&
		h.market === it.market &&
		h.dividends_included === it.dividends_included &&
		stable(strip(h.source ?? {})) === stable(strip(it.source)) &&
		stable(h.quality ?? {}) === stable(it.quality)
	);
}

function monthDiffIdx(first: string, m: string): number {
	return (
		Number(m.slice(0, 4)) * 12 +
		Number(m.slice(5, 7)) -
		(Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)))
	);
}

export async function upsertReturnSeriesHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	if (input.ruleIds.includes(RET_RULES.identity)) {
		fail(
			'VALIDATION',
			issue(
				RET_RULES.identity,
				'identity fields are server-owned; the owner comes from the key',
				'owner_id'
			)
		);
	}
	// 1) 크기 선검사(파싱 전)
	let rawBytes: number;
	try {
		rawBytes = enc.encode(JSON.stringify(input.args)).length;
	} catch {
		return fail('VALIDATION', issue(RET_RULES.schema, 'arguments must be plain JSON'));
	}
	if (rawBytes > RET_MAX_REQUEST_BYTES) {
		fail(
			'PAYLOAD_TOO_LARGE',
			issue(RET_RULES.size, `request is ${rawBytes} bytes; max ${RET_MAX_REQUEST_BYTES}`, 'items')
		);
	}
	// 2) 스키마(strict, 항목 1~8개)
	const parsed = UpsertReturnSeriesInput.safeParse(input.args);
	if (!parsed.success) {
		fail(
			'VALIDATION',
			...parsed.error.issues
				.slice(0, 20)
				.map((i) =>
					issue(
						RET_RULES.schema,
						i.message.slice(0, 160),
						i.path.join('.').slice(0, 80) || '(root)'
					)
				)
		);
		return { data: {} };
	}
	const { items, dry_run: dryRun = false } = parsed.data;

	// 3) 저장 형태 크기(DB CHECK와 같은 기준), 키 중복, 미래 달
	const now = returnSeriesClock.now();
	const thisMonth = kstDate(now).slice(0, 7);
	const seen = new Set<string>();
	const issues: McpRuleIssue[] = [];
	items.forEach((it, idx) => {
		const f = `items.${idx}`;
		for (const col of storedSizeViolations(it))
			issues.push(
				issue(RET_RULES.size, `${col} is too large as stored (jsonb text)`, `${f}.${col}`)
			);
		if (seen.has(it.series_key))
			issues.push(issue(RET_RULES.limits, `duplicate series_key in one call: ${it.series_key}`, f));
		seen.add(it.series_key);
		if (it.last_month > thisMonth)
			issues.push(
				issue(
					RET_RULES.schema,
					`last_month is in the future (this month ${thisMonth} KST)`,
					`${f}.last_month`
				)
			);
		if (Date.parse(it.source.fetched_at) > now + 10 * 60_000)
			issues.push(
				issue(RET_RULES.schema, 'source.fetched_at is in the future', `${f}.source.fetched_at`)
			);
		const bad = badTextPath(it);
		if (bad)
			issues.push(
				issue(
					RET_RULES.schema,
					'text must not contain NUL or unpaired surrogate characters',
					`${f}${bad}`.slice(0, 80)
				)
			);
	});
	if (!issues.length) {
		// 정규 해시 확인(L-1): 배치가 계산한 sha256이 내용과 맞아야 한다
		for (let idx = 0; idx < items.length; idx++) {
			const it = items[idx];
			if ((await canonicalReturnSeriesSha256(it)) !== it.sha256)
				issues.push(
					issue(
						RET_RULES.schema,
						'sha256 does not match the canonical hash of {v,series_key,basis,currency,first_month,levels}',
						`items.${idx}.sha256`
					)
				);
		}
	}
	if (issues.length) {
		const tooBig = issues.every((i) => i.rule === RET_RULES.size);
		fail(tooBig ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION', ...issues.slice(0, 20));
	}

	// 4) 현재 행과 비교
	const repo = requireRepo(input.repo);
	const heads = await getReturnSeriesHeads(
		repo,
		items.map((i) => i.series_key)
	);
	if (heads.missing) notReady();
	const cur = new Map<string, ReturnSeriesHead>(
		unwrapDb({ data: heads.data, error: heads.error }).map((h) => [h.series_key, h])
	);
	const botId = input.ctx.botClientId ?? null;
	const results: ItemResult[] = [];
	const writes: Array<{ idx: number; head: ReturnSeriesHead | null }> = [];
	const notes: McpRuleIssue[] = [];
	items.forEach((it, idx) => {
		const h = cur.get(it.series_key) ?? null;
		if (!h) {
			results.push({ series_key: it.series_key, status: 'inserted' });
			writes.push({ idx, head: null });
		} else if (h.archived_at) {
			results.push({ series_key: it.series_key, status: 'rejected', reason: 'ARCHIVED' });
		} else if (h.source_bot_id !== botId) {
			results.push({ series_key: it.series_key, status: 'rejected', reason: 'CONFLICT' });
		} else if (
			h.sha256 === it.sha256 &&
			h.first_month === it.first_month &&
			h.last_month === it.last_month &&
			sameMeta(h, it)
		) {
			results.push({ series_key: it.series_key, status: 'unchanged' });
		} else {
			results.push({ series_key: it.series_key, status: 'updated' });
			writes.push({ idx, head: h });
			const changed = firstChangedMonth(h, it);
			if (changed)
				notes.push(
					issue(
						RET_RULES.history,
						`history_changed ${it.series_key} first_changed_month=${changed}`,
						'items'
					)
				);
			const dropped = droppedHistory(h, it);
			if (dropped)
				notes.push(
					issue(RET_RULES.history, `history_truncated ${it.series_key} ${dropped}`, 'items')
				);
		}
	});
	const inserts = writes.filter((w) => !w.head).length;
	if (inserts > 0) {
		const c = await countReturnSeries(repo);
		if (c.missing) notReady();
		const total = unwrapDb({ data: c.data, error: c.error });
		if (total + inserts > RET_OWNER_ROWS_MAX)
			fail(
				'VALIDATION',
				issue(
					RET_RULES.limits,
					`owner row limit ${RET_OWNER_ROWS_MAX} would be exceeded (now ${total}, adding ${inserts})`,
					'items'
				)
			);
	}
	const rejectedWarnings = results
		.filter((r) => r.status === 'rejected')
		.map((r) =>
			issue(
				RET_RULES.owned,
				`${r.series_key}: ${r.reason === 'ARCHIVED' ? 'archived by the user — drop it from the batch' : 'row was not created by this key (PM must adopt it first)'}`,
				'items'
			)
		);
	const counts = (rs: ItemResult[]) => ({
		inserted: rs.filter((r) => r.status === 'inserted').length,
		updated: rs.filter((r) => r.status === 'updated').length,
		unchanged: rs.filter((r) => r.status === 'unchanged').length,
		rejected: rs.filter((r) => r.status === 'rejected').length
	});
	const summaryNote = (dry: boolean, rs: ItemResult[]) => {
		const c = counts(rs);
		return issue(
			'R-RET-00',
			`dry_run=${dry} inserted=${c.inserted} updated=${c.updated} unchanged=${c.unchanged} rejected=${c.rejected}`
		);
	};
	if (dryRun || writes.length === 0) {
		return {
			data: {
				dry_run: dryRun,
				results,
				counts: counts(results),
				...(rejectedWarnings.length ? { warnings: rejectedWarnings } : {})
			},
			auditNotes: [summaryNote(dryRun, results), ...notes]
		};
	}

	// 5) 쓰기(감사 기록 먼저). 항목마다 순서대로, 동시 쓰기·CHECK 위반은 그 항목만 rejected로.
	await input.auditIntent([
		issue('R-RET-00', `pre-write intent: inserts=${inserts} updates=${writes.length - inserts}`),
		...notes
	]);
	const affected: Array<{ table: string; id: string }> = [];
	for (const w of writes) {
		const it = items[w.idx];
		const row: ReturnSeriesRecord = { ...it, quality: it.quality };
		const written = w.head
			? await updateReturnSeries(repo, w.head.id, w.head.sha256, row)
			: await insertReturnSeries(repo, row);
		if (written.error) {
			const code = pgCode(written.error);
			if (code === '23505') {
				results[w.idx] = { series_key: it.series_key, status: 'rejected', reason: 'CONFLICT' };
				rejectedWarnings.push(
					issue(
						RET_RULES.owned,
						`${it.series_key}: another write happened at the same time; resend (idempotent)`,
						'items'
					)
				);
				continue;
			}
			// 쓰기 전 검사가 DB 제약을 그대로 따르므로 여기까지 오면 예상 밖이다. 이미 쓴 항목을 잃지 않도록 던지지 않고
			// 이 항목만 rejected STORAGE로 남긴다(affectedIds·감사에 쓴 항목이 그대로 남는다 — L-3).
			results[w.idx] = { series_key: it.series_key, status: 'rejected', reason: 'STORAGE' };
			const why =
				code === '23514'
					? 'rejected by the storage shape check; fix it (do not resend as is)'
					: 'storage error; resend later (idempotent)';
			rejectedWarnings.push(issue(RET_RULES.storage, `${it.series_key}: ${why}`, 'items'));
			notes.push(
				issue(
					RET_RULES.storage,
					`storage_rejected ${it.series_key} code=${String(code ?? 'unknown')}`
				)
			);
			continue;
		}
		if (!written.data) {
			results[w.idx] = { series_key: it.series_key, status: 'rejected', reason: 'CONFLICT' };
			rejectedWarnings.push(
				issue(
					RET_RULES.owned,
					`${it.series_key}: stored row changed during this call; resend (idempotent)`,
					'items'
				)
			);
			continue;
		}
		affected.push({ table: 'return_series', id: String(written.data.id) });
	}
	return {
		data: {
			dry_run: false,
			results,
			counts: counts(results),
			...(rejectedWarnings.length ? { warnings: rejectedWarnings } : {})
		},
		affectedIds: affected,
		auditNotes: [summaryNote(false, results), ...notes],
		auditRequired: true
	};
}

const listArgs = z.strictObject({
	series_keys: z.array(z.string().regex(SERIES_KEY_RE)).min(1).max(20).optional(),
	include_archived: z.boolean().optional()
});

/** list_return_series: levels 없이 키·기간·신선도·판단 보류 계산 결과만(오늘 KST로 다시 계산). */
export async function listReturnSeriesHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	const p = listArgs.safeParse(input.args);
	if (!p.success)
		return fail(
			'VALIDATION',
			...p.error.issues
				.slice(0, 10)
				.map((i) => issue(RET_RULES.schema, i.message.slice(0, 160), i.path.join('.') || '(root)'))
		);
	const repo = requireRepo(input.repo);
	const r = await listReturnSeries(repo, {
		keys: p.data.series_keys,
		limit: RET_LIST_MAX + 1,
		includeArchived: p.data.include_archived ?? false
	});
	if (r.missing) notReady(true);
	const rows = unwrapDb({ data: r.data, error: r.error });
	const truncated = rows.length > RET_LIST_MAX;
	const today = kstDate(returnSeriesClock.now());
	const items = rows.slice(0, RET_LIST_MAX).map((s) => {
		const h = assessHold(s, today);
		return {
			series_key: s.series_key,
			name: s.name,
			asset_class: s.asset_class,
			market: s.market,
			currency: s.currency,
			basis: s.basis,
			dividends_included: s.dividends_included,
			first_month: s.first_month,
			last_month: s.last_month,
			fetched_at: s.fetched_at,
			sha256: s.sha256,
			archived: s.archived_at !== null,
			hold: {
				hold: h.hold,
				reasons: h.reasons,
				history_months: h.historyMonths,
				flagged_ratio: h.flaggedRatio,
				stale_lag_months: h.staleLagMonths
			}
		};
	});
	return { data: { as_of: today, count: items.length, truncated, items } };
}

export function registerReturnSeriesTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([...RETURN_SERIES_TOOLS], reg.ctx));
	if (allowed.has(UPSERT_RETURN_SERIES))
		registerAuditedTool(reg, {
			name: 'upsert_return_series',
			title: 'Upsert monthly return series (FDR batch → return_series)',
			description:
				`과거 월말 수준값 시계열(목표 전략의 과거 수익률 분포용)을 올린다(scope returns:write 전용, finance-manager 박스 배치). 요청 ≤128KB, 항목 1~${RET_ITEMS_MAX}개, 소유자당 시리즈 ≤${RET_OWNER_ROWS_MAX}개. ` +
				'항목마다 series_key 기준: 없으면 inserted, 같은 sha256·first_month·last_month면 unchanged(쓰기 없음), 다르면 전체 덮어쓰기 updated(과거 값이 바뀌면 감사 경고 R-RET-02), ' +
				'다른 키가 만든 행은 rejected CONFLICT, 사용자가 보관한 행은 rejected ARCHIVED. dry_run=true면 검증·비교만 하고 쓰지 않는다. ' +
				'levels는 first_month~last_month 칸 수와 같아야 하고(빠진 달은 null, 보간 금지) 처음·끝 값은 있어야 한다. KRX 시리즈는 배당 미포함. sha256은 배치 정규 JSON 해시({v,series_key,basis,currency,first_month,levels}, 파이썬 json.dumps sort_keys·구분자 쉼표·콜론, 공백 없음)이고 서버가 다시 계산해 다르면 거절한다. 해시가 같아도 이름·출처(fetched_at 제외)·품질이 바뀌면 updated. 저장된 기간이 줄면 감사 경고(R-RET-02 history_truncated). 저장소가 한 항목을 거절하면 그 항목만 rejected STORAGE. ' +
				"항목 모양(strict, 모르는 키 거부): {series_key 'KRX:005930'|'US:GOOGL'|'IDX:KOSPI'|'FX:USDKRW', name, asset_class stock|etf|index|fx, market, currency KRW|USD, basis total_return|price, dividends_included, first_month 'YYYY-MM', last_month 'YYYY-MM', levels (number>0|null)[2..1200], source{primary,primary_column,fallback_used,cross_check,krx_regular_close,nxt_excluded,dividends,month_end_rule,fdr_version,pandas_version,batch_version,fetched_at}, quality{flagged_months,nxt_diff_months,record_only_months,cross_check_coverage,missing_months,dropped_rows,flag_threshold_pp}, sha256}. hold는 보내지 않는다(읽는 쪽이 오늘 날짜로 계산). " +
				'삭제 도구는 없다. 소유자는 키에서만 정한다(R-PERM-03).',
			// 항목 상세 검증·크기 선검사는 핸들러가 한다(SDK가 먼저 거부하면 128KB 선검사·오류 형식이 어긋난다)
			inputSchema: {
				items: z.array(z.record(z.string(), z.unknown())).describe('ReturnSeriesItem[1..8]'),
				dry_run: z.boolean().optional()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: upsertReturnSeriesHandler
		});
	if (allowed.has(LIST_RETURN_SERIES))
		registerAuditedTool(reg, {
			name: 'list_return_series',
			title: 'List monthly return series (freshness check, no levels)',
			description: `올라온 시계열의 키·기간·가져온 시각·판단 보류(오늘 KST 기준 재계산)를 읽는다. levels(값)는 돌려주지 않는다. 최대 ${RET_LIST_MAX}개, series_keys(≤20)로 좁힐 수 있다.`,
			inputSchema: {
				series_keys: z.array(z.string()).max(20).optional(),
				include_archived: z.boolean().optional()
			},
			strictInput: true,
			annotations: { readOnlyHint: true, idempotentHint: true },
			handler: listReturnSeriesHandler
		});
}
