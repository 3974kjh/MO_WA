import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import {
	ALL_MCP_TOOL_NAMES,
	assertToolScope,
	importAllUnlocksTool,
	isKnownScope,
	TOOL_REQUIRED_SCOPE
} from '../scopes';
import { createStubMcpContext } from '../testing';
import type { AuditSink, McpToolResult } from '../types';
import { monthAdd } from '$lib/goal/returnSeries';
import { returnSeriesClock, firstChangedMonth, RET_LIST_MAX } from './returnSeries';
import { RET_MAX_REQUEST_BYTES } from './returnSeriesSchema';
import { createHash } from 'node:crypto';
import { canonicalReturnSeriesJson } from './returnSeriesHash';

type Row = Record<string, unknown>;
const BOT = '00000000-0000-4000-8000-000000000001';
const OTHER_BOT = '00000000-0000-4000-8000-0000000000bb';

const db = vi.hoisted(() => ({
	heads: [] as Row[],
	listRows: [] as Row[],
	count: 0,
	missing: false,
	inserts: [] as Row[],
	updates: [] as Array<{ id: number; expect: string; row: Row }>,
	raceOnUpdate: false,
	uniqueOnInsert: false,
	checkOnWrite: false,
	checkOnInsertNo: 0,
	insertCalls: 0,
	listArgs: null as null | Row
}));

vi.mock('$lib/server/repo', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/repo')>();
	const missingErr = { code: 'PGRST205', message: 'Could not find the table' };
	return {
		...actual,
		getReturnSeriesHeads: async (_r: unknown, keys: string[]) =>
			db.missing
				? { data: [], error: null, missing: true }
				: {
						data: db.heads.filter((h) => keys.includes(h.series_key as string)),
						error: null,
						missing: false
					},
		countReturnSeries: async () =>
			db.missing
				? { data: 0, error: missingErr, missing: true }
				: { data: db.count, error: null, missing: false },
		insertReturnSeries: async (_r: unknown, row: Row) => {
			db.insertCalls++;
			if (db.checkOnInsertNo && db.insertCalls === db.checkOnInsertNo)
				return { data: null, error: { code: '23514', message: 'check' } };
			if (db.uniqueOnInsert) return { data: null, error: { code: '23505', message: 'dup' } };
			if (db.checkOnWrite) return { data: null, error: { code: '23514', message: 'check' } };
			db.inserts.push(row);
			return { data: { id: 100 + db.inserts.length }, error: null };
		},
		updateReturnSeries: async (_r: unknown, id: number, expectSha: string, row: Row) => {
			if (db.raceOnUpdate) return { data: null, error: null };
			if (db.checkOnWrite) return { data: null, error: { code: '23514', message: 'check' } };
			db.updates.push({ id, expect: expectSha, row });
			return { data: { id }, error: null };
		},
		listReturnSeries: async (_r: unknown, opts: Row) => {
			db.listArgs = opts;
			return db.missing
				? { data: [], error: null, missing: true }
				: { data: db.listRows, error: null, missing: false };
		}
	};
});

type ToolCb = (args: unknown, extra?: unknown) => Promise<McpToolResult>;

async function harness(
	scopes: string[] = ['read', 'returns:write'],
	sink?: AuditSink & { rows?: unknown[] }
) {
	const { registerReturnSeriesTools } = await import('./returnSeries');
	const ctx = createStubMcpContext({ scopes, botClientId: BOT });
	const tools = new Map<string, ToolCb>();
	const server = {
		registerTool: (name: string, _c: unknown, cb: ToolCb) => tools.set(name, cb)
	} as unknown as McpServer;
	const s = sink ?? createMemoryAuditSink();
	const recorder = createAuditRecorder({ sink: s, waitUntil: createImmediateWaitUntil() });
	registerReturnSeriesTools({
		server,
		ctx,
		repo: { actor: { kind: 'bot', ownerId: ctx.ownerId!, botClientId: BOT } } as never,
		recorder,
		metaBase: {}
	});
	return {
		tools,
		sink: s as AuditSink & { rows: Array<Record<string, unknown>> },
		async call(args: Record<string, unknown>, tool = 'upsert_return_series') {
			const cb = tools.get(tool);
			if (!cb) throw new Error('tool not registered: ' + tool);
			const res = await cb(args);
			await recorder.drain();
			return res;
		}
	};
}

const NOW = Date.parse('2026-12-18T07:10:00+09:00');
const SHA = 'a'.repeat(64);
const FIRST = '2016-01';
const N = 131; // 2016-01 ~ 2026-11
const LAST = monthAdd(FIRST, N - 1);

function levels(n = N, bump?: { at: number; v: number }): Array<number | null> {
	return Array.from({ length: n }, (_, i) => (bump && i === bump.at ? bump.v : 100 + i * 0.5));
}
/** 배치와 같은 정규 해시(서버가 다시 계산해 확인한다) */
function canon(r: Row): string {
	return createHash('sha256')
		.update(canonicalReturnSeriesJson(r as Parameters<typeof canonicalReturnSeriesJson>[0]))
		.digest('hex');
}
/** sha256을 직접 주지 않으면 내용으로 계산해 넣는다 */
function sealed(r: Row, over: Row): Row {
	return 'sha256' in over ? r : { ...r, sha256: canon(r) };
}
function item(over: Row = {}): Row {
	return sealed(baseItem(over), over);
}
function baseItem(over: Row = {}): Row {
	return {
		series_key: 'US:GOOGL',
		name: 'Alphabet',
		asset_class: 'stock',
		market: 'NASDAQ',
		currency: 'USD',
		basis: 'total_return',
		dividends_included: true,
		first_month: FIRST,
		last_month: LAST,
		levels: levels(),
		source: {
			primary: 'FDR',
			primary_column: 'Close',
			fallback_used: false,
			cross_check: 'yahoo',
			krx_regular_close: false,
			nxt_excluded: false,
			dividends: true,
			month_end_rule: 'last trading day',
			fdr_version: '0.9.9',
			pandas_version: '2.2.0',
			batch_version: '1',
			fetched_at: '2026-12-18T07:05:00+09:00'
		},
		quality: {
			flagged_months: [],
			nxt_diff_months: [],
			record_only_months: [],
			cross_check_coverage: { compared_months: 130, from: '2016-02', to: LAST },
			missing_months: [],
			dropped_rows: { nonpositive: 0, nan: 0 },
			flag_threshold_pp: 1
		},
		sha256: SHA,
		...over
	};
}
const krx = (over: Row = {}) =>
	item({
		series_key: 'KRX:005930',
		name: '삼성전자',
		market: 'KRX',
		currency: 'KRW',
		basis: 'price',
		dividends_included: false,
		source: {
			...(item().source as Row),
			krx_regular_close: true,
			nxt_excluded: true,
			dividends: false
		},
		...over
	});
const head = (over: Row = {}): Row => {
	const base = baseItem();
	const r: Row = {
		id: 7,
		series_key: 'US:GOOGL',
		first_month: FIRST,
		last_month: LAST,
		levels: levels(),
		name: base.name,
		asset_class: base.asset_class,
		market: base.market,
		dividends_included: base.dividends_included,
		source: base.source,
		quality: base.quality,
		basis: base.basis,
		currency: base.currency,
		source_bot_id: BOT,
		archived_at: null,
		...over
	};
	return sealed(r, over);
};
function ok(res: McpToolResult) {
	expect(res.isError, JSON.stringify(res.structuredContent)).toBeFalsy();
	return res.structuredContent as Row & {
		results: Array<{ series_key: string; status: string; reason?: string }>;
		counts: Record<string, number>;
	};
}
function err(res: McpToolResult) {
	expect(res.isError).toBe(true);
	return (res as Extract<McpToolResult, { isError: true }>).structuredContent;
}

beforeEach(() => {
	db.heads = [];
	db.listRows = [];
	db.count = 0;
	db.missing = false;
	db.inserts = [];
	db.updates = [];
	db.raceOnUpdate = false;
	db.uniqueOnInsert = false;
	db.checkOnWrite = false;
	db.checkOnInsertNo = 0;
	db.insertCalls = 0;
	db.listArgs = null;
	vi.spyOn(returnSeriesClock, 'now').mockReturnValue(NOW);
});
afterEach(() => vi.restoreAllMocks());

describe('upsert_return_series — 권한', () => {
	it('returns:write는 발급 가능한 scope이고, 이 scope 키만 도구를 연다', async () => {
		expect(isKnownScope('returns:write')).toBe(true);
		expect(TOOL_REQUIRED_SCOPE.upsert_return_series).toBe('returns:write');
		expect((await harness(['read'])).tools.has('upsert_return_series')).toBe(false);
		expect((await harness(['read', 'returns:write'])).tools.has('upsert_return_series')).toBe(true);
	});
	it('scope 없는 키·import:all·다른 쓰기 scope는 FORBIDDEN_SCOPE', () => {
		expect(importAllUnlocksTool('upsert_return_series')).toBe(false);
		for (const scopes of [
			['read'],
			['import:all'],
			['import:all', 'read'],
			['market:feed', 'stocks:profile', 'prices:write', 'indicators:write', 'realestate:write']
		]) {
			expect(assertToolScope({ scopes }, 'upsert_return_series')?.structuredContent.code).toBe(
				'FORBIDDEN_SCOPE'
			);
		}
		expect(assertToolScope({ scopes: ['returns:write'] }, 'upsert_return_series')).toBeNull();
	});
	it('읽기 도구는 read 범위, 삭제·보관 도구는 없다', async () => {
		expect(TOOL_REQUIRED_SCOPE.list_return_series).toBe('read');
		expect((await harness(['read'])).tools.has('list_return_series')).toBe(true);
		expect(ALL_MCP_TOOL_NAMES.filter((n) => /return_series/.test(n)).sort()).toEqual([
			'list_return_series',
			'upsert_return_series'
		]);
		expect(
			ALL_MCP_TOOL_NAMES.some((n) =>
				/(delete|remove|archive|drop).*return|return.*(delete|remove|archive|drop)/.test(n)
			)
		).toBe(false);
		const h = await harness(['read', 'returns:write', 'import:all']);
		expect([...h.tools.keys()].sort()).toEqual(['list_return_series', 'upsert_return_series']);
	});
});

describe('upsert_return_series — 쓰기·멱등', () => {
	it('없으면 inserted, 같은 sha256·같은 기간 재전송은 unchanged(쓰기 0), 해시가 다르면 updated', async () => {
		const h = await harness();
		const a = ok(await h.call({ items: [item()] }));
		expect(a.results).toEqual([{ series_key: 'US:GOOGL', status: 'inserted' }]);
		expect(a.counts).toEqual({ inserted: 1, updated: 0, unchanged: 0, rejected: 0 });
		expect(db.inserts).toHaveLength(1);
		expect(db.inserts[0]).toMatchObject({
			series_key: 'US:GOOGL',
			sha256: canon(item()),
			first_month: FIRST
		});
		expect(db.inserts[0]).not.toHaveProperty('owner_id');

		db.heads = [head()];
		const b = ok(await h.call({ items: [item()] }));
		expect(b.results[0].status).toBe('unchanged');
		expect(db.inserts).toHaveLength(1);
		expect(db.updates).toHaveLength(0);

		const changed = item({ levels: levels(N, { at: N - 1, v: 777 }) });
		const c = ok(await h.call({ items: [changed] }));
		expect(c.results[0].status).toBe('updated');
		expect(db.updates).toHaveLength(1);
		expect(db.updates[0]).toMatchObject({ id: 7, expect: canon(item()) });
		expect(db.updates[0].row.sha256).toBe(canon(changed));
	});
	it('L-1: 서버가 정규 해시를 다시 계산한다 — 가짜 sha·내용과 다른 sha는 VALIDATION(쓰기 0)', async () => {
		const h = await harness();
		for (const bad of [SHA, canon(item({ levels: levels(N, { at: 3, v: 1 }) }))]) {
			const e = err(await h.call({ items: [item({ sha256: bad })] }));
			expect(e.code).toBe('VALIDATION');
			expect(e.errors[0]).toMatchObject({ rule: 'R-RET-01', field: 'items.0.sha256' });
		}
		expect(db.inserts).toHaveLength(0);
	});
	it('L-1: 해시가 같아도 이름·출처·품질이 바뀌면 updated, fetched_at만 바뀌면 unchanged', async () => {
		const h = await harness();
		db.heads = [head()];
		const src = item().source as Row;
		expect(
			ok(
				await h.call({
					items: [item({ source: { ...src, fetched_at: '2026-12-18T07:09:00+09:00' } })]
				})
			).results[0].status
		).toBe('unchanged');
		for (const over of [
			{ name: 'Alphabet Inc.' },
			{ source: { ...src, cross_check: 'naver' } },
			{
				quality: {
					...(item().quality as Row),
					flagged_months: [{ month: '2020-03', diff_pp: 1.5 }]
				}
			}
		]) {
			db.updates = [];
			const r = ok(await h.call({ items: [item(over)] }));
			expect(r.results[0].status, JSON.stringify(over)).toBe('updated');
			expect(db.updates).toHaveLength(1);
		}
	});
	it('같은 해시라도 first/last 달이 다르면 updated(전체 덮어쓰기)', async () => {
		const h = await harness();
		db.heads = [head({ last_month: monthAdd(LAST, -1) })];
		expect(ok(await h.call({ items: [item()] })).results[0].status).toBe('updated');
	});
	it('한 번에 여러 항목: 섞인 결과와 counts', async () => {
		const h = await harness();
		db.heads = [head()];
		const r = ok(
			await h.call({
				items: [
					item(),
					krx(),
					item({
						series_key: 'FX:USDKRW',
						name: 'USD/KRW',
						asset_class: 'fx',
						market: 'FX',
						currency: 'KRW',
						basis: 'price',
						dividends_included: false
					})
				]
			})
		);
		expect(r.results.map((x) => x.status)).toEqual(['unchanged', 'inserted', 'inserted']);
		expect(r.counts).toEqual({ inserted: 2, updated: 0, unchanged: 1, rejected: 0 });
		expect(db.inserts).toHaveLength(2);
	});
	it('과거 값이 바뀌면 감사 경고 R-RET-02(바뀐 첫 달), 끝에 새 달만 붙으면 경고 없음', async () => {
		const h = await harness();
		db.heads = [
			head({ levels: levels(N - 1), last_month: monthAdd(LAST, -1), sha256: 'c'.repeat(64) })
		];
		ok(await h.call({ items: [item()] }));
		const clean = h.sink.rows.flatMap((r) => (r.warnings as Row[]) ?? []);
		expect(clean.some((w) => w.rule === 'R-RET-02')).toBe(false);

		db.heads = [head({ levels: levels(N, { at: 40, v: 999 }), sha256: 'c'.repeat(64) })];
		await h.call({ items: [item()] });
		const warns = h.sink.rows
			.flatMap((r) => (r.warnings as Row[]) ?? [])
			.filter((w) => w.rule === 'R-RET-02');
		expect(warns.length).toBeGreaterThan(0);
		expect(String(warns[0].message)).toContain(`first_changed_month=${monthAdd(FIRST, 40)}`);
	});
	it('L-2: 저장된 기간이 줄면(앞 first_month가 늦어지거나 끝이 빨라짐) R-RET-02 history_truncated, 늘어나기만 하면 없음', async () => {
		const h = await harness();
		const warnsOf = () =>
			h.sink.rows
				.flatMap((r) => (r.warnings as Row[]) ?? [])
				.filter((w) => w.rule === 'R-RET-02' && String(w.message).includes('history_truncated'))
				.filter((w, i, a) => a.findIndex((x) => x.message === w.message) === i);
		// 132개월 저장 → 60개월만 보냄(앞 72개월 삭제)
		db.heads = [head()];
		const lateFirst = monthAdd(FIRST, N - 60);
		await h.call({ items: [item({ first_month: lateFirst, levels: levels(N).slice(N - 60) })] });
		expect(warnsOf()).toHaveLength(1);
		expect(String(warnsOf()[0].message)).toContain(`dropped_before=${lateFirst}`);
		// 끝을 줄임
		h.sink.rows.length = 0;
		await h.call({ items: [item({ last_month: monthAdd(LAST, -12), levels: levels(N - 12) })] });
		expect(String(warnsOf()[0].message)).toContain(`dropped_after=${monthAdd(LAST, -12)}`);
		// 앞에 붙이기(prepend)·뒤에 붙이기(append)는 경고 없음
		h.sink.rows.length = 0;
		db.heads = [
			head({
				first_month: monthAdd(FIRST, 1),
				last_month: monthAdd(LAST, -1),
				levels: levels(N).slice(1, N - 1)
			})
		];
		await h.call({ items: [item()] });
		expect(warnsOf()).toHaveLength(0);
	});
	it('firstChangedMonth: 겹치는 달에서 둘 다 값이 있고 다른 첫 달', () => {
		expect(
			firstChangedMonth(
				{ first_month: '2020-01', levels: [1, 2, 3] },
				{ first_month: '2020-01', levels: [1, 2, 3, 4] }
			)
		).toBeNull();
		expect(
			firstChangedMonth(
				{ first_month: '2020-01', levels: [1, 2, 3] },
				{ first_month: '2020-01', levels: [1, 2.5, 3] }
			)
		).toBe('2020-02');
		expect(
			firstChangedMonth(
				{ first_month: '2020-01', levels: [1, null, 3] },
				{ first_month: '2020-01', levels: [1, 9, 3] }
			)
		).toBeNull();
		expect(
			firstChangedMonth(
				{ first_month: '2020-01', levels: [1, 2] },
				{ first_month: '2020-02', levels: [5, 6] }
			)
		).toBe('2020-02');
	});
});

describe('upsert_return_series — dry_run', () => {
	it('검증·비교만 하고 쓰기 0, 결과 상태는 실제와 같다', async () => {
		const h = await harness();
		db.heads = [head({ series_key: 'KRX:005930', sha256: 'd'.repeat(64) })];
		const r = ok(await h.call({ items: [item(), krx()], dry_run: true }));
		expect(r.dry_run).toBe(true);
		expect(r.results.map((x) => x.status)).toEqual(['inserted', 'updated']);
		expect(db.inserts).toHaveLength(0);
		expect(db.updates).toHaveLength(0);
		expect(h.sink.rows.map((x) => x.tool)).toEqual(['upsert_return_series']); // 사전 기록(intent) 없음
	});
	it('dry_run도 검증 실패는 그대로 거부', async () => {
		const h = await harness();
		expect(err(await h.call({ items: [item({ levels: levels(10) })], dry_run: true })).code).toBe(
			'VALIDATION'
		);
	});
});

describe('upsert_return_series — 거부', () => {
	it('칸 수 불일치·처음/끝 null·KRX 배당 포함·모르는 키·잘못된 키 모양은 VALIDATION(R-RET-01), 쓰기 0', async () => {
		const h = await harness();
		const bad: Row[] = [
			item({ levels: levels(N - 1) }),
			item({ levels: [null, ...levels(N - 1)] }),
			item({ levels: [...levels(N - 1), null] }),
			krx({ dividends_included: true }),
			item({ extra_field: 1 }),
			item({ series_key: 'us:googl' }),
			item({ first_month: '2016-13' }),
			item({ levels: [100, 0, 100] }),
			item({ sha256: 'xyz' }),
			item({ source: { ...(item().source as Row), extra: 1 } })
		];
		for (const b of bad) {
			const e = err(await h.call({ items: [b] }));
			expect(e.code).toBe('VALIDATION');
			expect(e.errors[0].rule).toBe('R-RET-01');
		}
		expect(db.inserts).toHaveLength(0);
	});
	it('9개 항목 거부, 0개 거부, 같은 키 두 번 거부', async () => {
		const h = await harness();
		const nine = Array.from({ length: 9 }, (_, i) => item({ series_key: `US:T${i}` }));
		expect(err(await h.call({ items: nine })).code).toBe('VALIDATION');
		expect(err(await h.call({ items: [] })).code).toBe('VALIDATION');
		const dup = err(await h.call({ items: [item(), item()] }));
		expect(dup.code).toBe('VALIDATION');
		expect(dup.errors[0].rule).toBe('R-RET-04');
		const eight = Array.from({ length: 8 }, (_, i) => item({ series_key: `US:T${i}` }));
		expect(ok(await h.call({ items: eight, dry_run: true })).counts.inserted).toBe(8);
	});
	it('요청이 128KB를 넘으면 PAYLOAD_TOO_LARGE(파싱 전), 저장 형태가 크면 PAYLOAD_TOO_LARGE(R-RET-03)', async () => {
		const h = await harness();
		const huge = { items: [item({ name: 'x'.repeat(RET_MAX_REQUEST_BYTES) })] };
		const e = err(await h.call(huge));
		expect(e.code).toBe('PAYLOAD_TOO_LARGE');
		expect(e.errors[0].rule).toBe('R-RET-03');
		// 응답 오류 문구에 호출자 본문이 그대로 실리지 않는다
		expect(JSON.stringify(e)).not.toContain('xxxxxxxxxxxxxxxx');
		const bigQuality = item();
		(bigQuality.quality as Row).missing_months = Array.from({ length: 1200 }, (_, i) =>
			monthAdd('1900-01', i)
		);
		(bigQuality.quality as Row).flagged_months = Array.from({ length: 600 }, (_, i) => ({
			month: monthAdd('1900-01', i),
			diff_pp: 123.456789
		}));
		(bigQuality.quality as Row).nxt_diff_months = Array.from({ length: 600 }, (_, i) => ({
			month: monthAdd('1900-01', i),
			diff_pp: 123.456789
		}));
		const e2 = err(await h.call({ items: [bigQuality] }));
		expect(e2.code).toBe('PAYLOAD_TOO_LARGE');
		expect(db.inserts).toHaveLength(0);
	});
	it('levels가 16KB(compact)를 넘으면 거부', async () => {
		const h = await harness();
		const n = 1200;
		const e = err(
			await h.call({
				items: [
					item({
						first_month: '1926-01',
						last_month: monthAdd('1926-01', n - 1),
						levels: Array.from({ length: n }, (_, i) => 123456.789012 + i)
					})
				]
			})
		);
		expect(e.code).toBe('VALIDATION');
	});
	it('미래 달·미래 fetched_at 거부', async () => {
		const h = await harness();
		const fut = monthAdd(LAST, 2);
		expect(
			err(await h.call({ items: [item({ last_month: fut, levels: levels(N + 2) })] })).code
		).toBe('VALIDATION');
		expect(
			err(
				await h.call({
					items: [
						item({ source: { ...(item().source as Row), fetched_at: '2026-12-19T07:05:00+09:00' } })
					]
				})
			).code
		).toBe('VALIDATION');
	});
	it('owner_id 같은 신원 필드는 거부(R-PERM-03)', async () => {
		const h = await harness();
		const e = err(
			await h.call({ items: [item()], owner_id: '11111111-1111-4111-8111-111111111111' })
		);
		expect(['VALIDATION']).toContain(e.code);
		expect(db.inserts).toHaveLength(0);
	});
});

describe('upsert_return_series — 소유·보관·동시 쓰기', () => {
	it('다른 봇이 만든 행은 rejected CONFLICT, 보관된 행은 rejected ARCHIVED, 나머지 항목은 계속 처리', async () => {
		const h = await harness();
		db.heads = [
			head({ series_key: 'US:GOOGL', source_bot_id: OTHER_BOT }),
			head({ id: 8, series_key: 'KRX:005930', archived_at: '2026-12-01T00:00:00Z' })
		];
		const r = ok(
			await h.call({ items: [item(), krx(), item({ series_key: 'US:SPY', name: 'SPY' })] })
		);
		expect(r.results).toEqual([
			{ series_key: 'US:GOOGL', status: 'rejected', reason: 'CONFLICT' },
			{ series_key: 'KRX:005930', status: 'rejected', reason: 'ARCHIVED' },
			{ series_key: 'US:SPY', status: 'inserted' }
		]);
		expect(r.counts).toEqual({ inserted: 1, updated: 0, unchanged: 0, rejected: 2 });
		expect(db.inserts).toHaveLength(1);
		expect(db.updates).toHaveLength(0);
		expect((r.warnings as Row[]).length).toBe(2);
	});
	it('사용자 소유(봇 아님, source_bot_id null) 행도 봇은 덮어쓰지 못한다', async () => {
		const h = await harness();
		db.heads = [head({ source_bot_id: null, sha256: 'e'.repeat(64) })];
		expect(ok(await h.call({ items: [item()] })).results[0]).toMatchObject({
			status: 'rejected',
			reason: 'CONFLICT'
		});
		expect(db.updates).toHaveLength(0);
	});
	it('해시 비교 교체가 0행이면(동시 쓰기) 그 항목만 rejected CONFLICT, 유일키 충돌도 같다', async () => {
		const h = await harness();
		db.heads = [head({ sha256: 'f'.repeat(64) })];
		db.raceOnUpdate = true;
		expect(ok(await h.call({ items: [item()] })).results[0]).toMatchObject({
			status: 'rejected',
			reason: 'CONFLICT'
		});
		db.heads = [];
		db.uniqueOnInsert = true;
		expect(ok(await h.call({ items: [item()] })).results[0]).toMatchObject({
			status: 'rejected',
			reason: 'CONFLICT'
		});
	});
	it('L-3: 저장소가 한 항목을 거절해도(23514) 던지지 않고 그 항목만 rejected STORAGE, 감사에 남긴다', async () => {
		const h = await harness();
		db.checkOnWrite = true;
		const r = ok(await h.call({ items: [item()] }));
		expect(r.results).toEqual([{ series_key: 'US:GOOGL', status: 'rejected', reason: 'STORAGE' }]);
		expect(JSON.stringify(r.warnings)).toContain('storage shape check');
	});
	it('L-3: 앞 항목을 쓴 뒤 다음 항목이 저장소에서 거절되면 앞 항목은 affected로 남는다(부분 쓰기가 감사에 보인다)', async () => {
		const sink = createMemoryAuditSink() as AuditSink & { rows: Array<Record<string, unknown>> };
		const h = await harness(undefined, sink);
		db.checkOnInsertNo = 2; // 두 번째 insert에서만 23514
		const r = ok(await h.call({ items: [item(), krx()] }));
		expect(r.results.map((x) => x.status)).toEqual(['inserted', 'rejected']);
		expect(r.results[1].reason).toBe('STORAGE');
		const final = sink.rows.at(-1) as Record<string, unknown>;
		expect(JSON.stringify(final)).toContain('return_series');
		expect(JSON.stringify(final)).toContain('storage_rejected KRX:005930');
	});
	it('L-3: NUL·짝 없는 서로게이트는 어느 칸이든 쓰기 전에 전부 거절(앞 항목도 안 씀)', async () => {
		const h = await harness();
		const src = item().source as Row;
		for (const bad of [
			[item(), krx({ name: 'a\u0000b' })],
			[item(), krx({ source: { ...src, month_end_rule: 'x\u0000' } })],
			[item({ name: '\ud800' })],
			[item({ market: 'NAS\udc00' })]
		]) {
			const e = err(await h.call({ items: bad }));
			expect(e.code).toBe('VALIDATION');
			expect(JSON.stringify(e.errors)).toContain('NUL or unpaired surrogate');
		}
		expect(db.inserts).toHaveLength(0);
		// 짝이 맞는 서로게이트(이모지 등)는 통과
		expect(ok(await h.call({ items: [item({ name: 'Alphabet 😀' })] })).counts.inserted).toBe(1);
	});
	it('소유자당 200개 상한: 새 행이 상한을 넘기면 거부(쓰기 0), 갱신만이면 통과', async () => {
		const h = await harness();
		db.count = 200;
		const e = err(await h.call({ items: [item()] }));
		expect(e.code).toBe('VALIDATION');
		expect(e.errors[0].rule).toBe('R-RET-04');
		expect(db.inserts).toHaveLength(0);
		db.count = 199;
		expect(ok(await h.call({ items: [item()] })).counts.inserted).toBe(1);
		db.count = 200;
		db.heads = [head({ sha256: 'f'.repeat(64) })];
		expect(ok(await h.call({ items: [item()] })).counts.updated).toBe(1);
	});
	it('표가 아직 없으면(마이그레이션 적용 전) INTERNAL R-RET-06, 아무것도 쓰지 않는다(dry_run도)', async () => {
		const h = await harness();
		db.missing = true;
		for (const dry of [true, false]) {
			const e = err(await h.call({ items: [item()], dry_run: dry }));
			expect(e.code).toBe('INTERNAL');
			expect(e.errors[0].rule).toBe('R-RET-06');
		}
		expect(db.inserts).toHaveLength(0);
	});
});

describe('upsert_return_series — 감사', () => {
	it('쓰기 호출은 최종 행 1개(+ 쓰기 전 intent 1개), 읽기·dry_run·unchanged는 1행', async () => {
		const h = await harness();
		await h.call({ items: [item(), krx()] });
		expect(h.sink.rows.map((x) => x.tool)).toEqual([
			'upsert_return_series:intent',
			'upsert_return_series'
		]);
		expect(h.sink.rows.filter((x) => x.tool === 'upsert_return_series')).toHaveLength(1);
		expect((h.sink.rows[1].affected_ids as Row[]).map((a) => a.table)).toEqual([
			'return_series',
			'return_series'
		]);
		const h2 = await harness();
		db.heads = [head()];
		await h2.call({ items: [item()] });
		expect(h2.sink.rows.map((x) => x.tool)).toEqual(['upsert_return_series']);
	});
	it('쓰기 전 감사 기록을 못 남기면 쓰지 않는다(fail-closed)', async () => {
		const failing: AuditSink = {
			insert: async (row) => {
				if (String(row.tool).endsWith(':intent')) throw new Error('audit down');
			}
		};
		const h = await harness(['read', 'returns:write'], failing as never);
		const res = await h.call({ items: [item()] });
		expect(res.isError).toBe(true);
		expect(db.inserts).toHaveLength(0);
	});
	it('감사 args에는 levels 같은 큰 본문이 통째로 남지 않는다(미리보기만)', async () => {
		const h = await harness();
		await h.call({ items: [item()], dry_run: true });
		const preview = JSON.stringify(h.sink.rows[0].args_preview);
		expect(preview.length).toBeLessThan(4096);
	});
});

describe('list_return_series', () => {
	const row = (over: Row = {}) => ({
		series_key: 'US:GOOGL',
		name: 'Alphabet',
		asset_class: 'stock',
		market: 'NASDAQ',
		currency: 'USD',
		basis: 'total_return',
		dividends_included: true,
		first_month: FIRST,
		last_month: LAST,
		levels: levels(),
		source: {},
		quality: { flagged_months: [] },
		sha256: SHA,
		fetched_at: '2026-12-18T07:05:00+09:00',
		archived_at: null,
		...over
	});
	it('levels 없이 키·기간·신선도·보류 계산(오늘 KST 기준)만', async () => {
		const h = await harness(['read']);
		db.listRows = [
			row(),
			row({
				series_key: 'KRX:000660',
				first_month: '2024-01',
				last_month: '2026-11',
				levels: levels(35)
			})
		];
		const r = (await h.call({}, 'list_return_series')).structuredContent as Row & { items: Row[] };
		expect(r.count).toBe(2);
		expect(r.truncated).toBe(false);
		expect(r.as_of).toBe('2026-12-18');
		expect(JSON.stringify(r)).not.toContain('"levels"');
		expect(r.items[0]).toMatchObject({
			series_key: 'US:GOOGL',
			archived: false,
			hold: { hold: false, reasons: [], stale_lag_months: 0 }
		});
		expect((r.items[1].hold as Row).reasons).toEqual(['SHORT_HISTORY']);
		expect(db.listArgs).toMatchObject({ includeArchived: false, limit: RET_LIST_MAX + 1 });
	});
	it('50개 넘으면 truncated, 키를 주면 그 키만 요청, 모양 틀린 키는 거부', async () => {
		const h = await harness(['read']);
		db.listRows = Array.from({ length: RET_LIST_MAX + 1 }, (_, i) =>
			row({ series_key: `US:T${i}` })
		);
		const r = (await h.call({}, 'list_return_series')).structuredContent as Row & { items: Row[] };
		expect(r.truncated).toBe(true);
		expect(r.items).toHaveLength(RET_LIST_MAX);
		await h.call({ series_keys: ['US:GOOGL'] }, 'list_return_series');
		expect(db.listArgs).toMatchObject({ keys: ['US:GOOGL'] });
		expect((await h.call({ series_keys: ['bad key'] }, 'list_return_series')).isError).toBe(true);
	});
	it('표가 없으면 INTERNAL R-RET-06', async () => {
		const h = await harness(['read']);
		db.missing = true;
		const e = err(await h.call({}, 'list_return_series'));
		expect(e.code).toBe('INTERNAL');
	});
});
