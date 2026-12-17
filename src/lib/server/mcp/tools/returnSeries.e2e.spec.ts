/**
 * G7b 도구 ↔ 실제 repo 계층 ↔ 메모리 DB 왕복(운영 DB 없음). 확인할 것:
 * - 도구는 return_series 표만 건드린다(positions·journal_entries 등 보유 데이터는 접근 자체가 없고, 행 수·해시가 전후 같다).
 * - 모든 읽기·쓰기에 키의 owner_id가 강제된다(다른 소유자의 같은 키 행은 보이지도 바뀌지도 않는다).
 * - 봇 신원(source_bot_id)은 서버가 찍는다.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { monthAdd } from '$lib/goal/returnSeries';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import { createStubMcpContext } from '../testing';
import type { McpToolResult } from '../types';
import { forBot } from '$lib/server/repo';
import { mintBotRepoIdentity } from '$lib/server/repo/botIdentityBrand';
import { returnSeriesClock } from './returnSeries';
import { canonicalReturnSeriesJson } from './returnSeriesHash';

type Row = Record<string, unknown>;
const OWNER = '00000000-0000-4000-8000-0000000000aa';
const OTHER_OWNER = '00000000-0000-4000-8000-0000000000cc';
const BOT = '00000000-0000-4000-8000-000000000001';

const mem = vi.hoisted(() => ({
	tables: {} as Record<string, Row[]>,
	touched: [] as string[],
	nextId: 1000
}));

vi.mock('$lib/supabase/admin', () => ({
	createSupabaseAdminClient: () => ({
		from(table: string) {
			mem.touched.push(table);
			return makeBuilder(table);
		}
	})
}));

function makeBuilder(table: string) {
	const st = {
		op: 'select' as 'select' | 'insert' | 'update',
		eq: [] as Array<[string, unknown]>,
		inl: [] as Array<[string, unknown[]]>,
		isnull: [] as string[],
		payload: null as Row | Row[] | null,
		returning: false,
		single: false,
		head: false,
		limit: null as number | null
	};
	const rows = () => (mem.tables[table] ??= []);
	const match = (r: Row) =>
		st.eq.every(([c, v]) => r[c] === v) &&
		st.inl.every(([c, vs]) => vs.includes(r[c])) &&
		st.isnull.every((c) => r[c] === null || r[c] === undefined);
	const run = () => {
		if (st.op === 'insert') {
			const arr = Array.isArray(st.payload) ? st.payload : [st.payload as Row];
			const out: Row[] = [];
			for (const p of arr) {
				if (rows().some((r) => r.owner_id === p.owner_id && r.series_key === p.series_key))
					return { data: null, error: { code: '23505', message: 'dup' }, count: null };
				const row = { id: ++mem.nextId, archived_at: null, ...p };
				rows().push(row);
				out.push(row);
			}
			return finish(out);
		}
		if (st.op === 'update') {
			const hit = rows().filter(match);
			for (const r of hit) Object.assign(r, st.payload);
			return finish(hit);
		}
		const hit = rows().filter(match);
		const lim = st.limit === null ? hit : hit.slice(0, st.limit);
		return { data: st.head ? null : lim, error: null, count: hit.length };
	};
	const finish = (hit: Row[]) => {
		if (!st.returning) return { data: null, error: null, count: hit.length };
		if (st.single) return { data: hit[0] ?? null, error: null, count: hit.length };
		return { data: hit, error: null, count: hit.length };
	};
	const b: Record<string, unknown> = {
		select(_cols?: string, opts?: { head?: boolean }) {
			if (st.op === 'select') st.head = !!opts?.head;
			else st.returning = true;
			return b;
		},
		insert(p: Row | Row[]) {
			st.op = 'insert';
			st.payload = p;
			return b;
		},
		update(p: Row) {
			st.op = 'update';
			st.payload = p;
			return b;
		},
		eq(c: string, v: unknown) {
			st.eq.push([c, v]);
			return b;
		},
		in(c: string, vs: unknown[]) {
			st.inl.push([c, vs]);
			return b;
		},
		is(c: string, v: null) {
			if (v === null) st.isnull.push(c);
			return b;
		},
		order() {
			return b;
		},
		limit(n: number) {
			st.limit = n;
			return b;
		},
		single() {
			st.single = true;
			return Promise.resolve(run());
		},
		maybeSingle() {
			st.single = true;
			const r = run();
			return Promise.resolve(r);
		},
		then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
			return Promise.resolve(run()).then(res, rej);
		}
	};
	return b;
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const SHA = 'a'.repeat(64);
const NOW = Date.parse('2026-12-18T07:10:00+09:00');
const N = 131;
const levels = (bump = 0) =>
	Array.from({ length: N }, (_, i) => 100 + i * 0.5 + (i === 40 ? bump : 0));
/** 배치와 같은 정규 해시(서버가 다시 계산해 확인) */
const canon = (r: Row) =>
	createHash('sha256')
		.update(canonicalReturnSeriesJson(r as Parameters<typeof canonicalReturnSeriesJson>[0]))
		.digest('hex');
function item(over: Row = {}): Row {
	const r = baseItem(over);
	return 'sha256' in over ? r : { ...r, sha256: canon(r) };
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
		first_month: '2016-01',
		last_month: monthAdd('2016-01', N - 1),
		levels: levels(),
		source: {
			primary: 'FDR',
			primary_column: 'Close',
			fallback_used: false,
			cross_check: null,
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
			cross_check_coverage: { compared_months: 0, from: null, to: null },
			missing_months: [],
			dropped_rows: { nonpositive: 0, nan: 0 },
			flag_threshold_pp: 1
		},
		sha256: SHA,
		...over
	};
}

async function setup() {
	const { registerReturnSeriesTools } = await import('./returnSeries');
	const ctx = createStubMcpContext({
		scopes: ['read', 'returns:write'],
		botClientId: BOT,
		ownerId: OWNER
	});
	const tools = new Map<string, (a: unknown) => Promise<McpToolResult>>();
	const server = {
		registerTool: (n: string, _c: unknown, cb: (a: unknown) => Promise<McpToolResult>) =>
			tools.set(n, cb)
	} as unknown as McpServer;
	const recorder = createAuditRecorder({
		sink: createMemoryAuditSink(),
		waitUntil: createImmediateWaitUntil()
	});
	registerReturnSeriesTools({
		server,
		ctx,
		repo: forBot(mintBotRepoIdentity(OWNER, BOT)),
		recorder,
		metaBase: {}
	});
	return async (args: Record<string, unknown>, tool = 'upsert_return_series') => {
		const res = await tools.get(tool)!(args);
		await recorder.drain();
		return res;
	};
}

beforeEach(() => {
	mem.touched = [];
	mem.tables = {
		positions: [
			{ id: 'p1', owner_id: OWNER, qty: 10, avg_price: 1000 },
			{ id: 'p2', owner_id: OWNER, qty: 3, avg_price: 250 }
		],
		journal_entries: [
			{ id: 'j1', owner_id: OWNER, note: 'a' },
			{ id: 'j2', owner_id: OWNER, note: 'b' },
			{ id: 'j3', owner_id: OTHER_OWNER, note: 'c' }
		],
		return_series: [
			// 다른 소유자의 같은 키 — 보이지도 바뀌지도 않아야 한다
			{
				id: 1,
				owner_id: OTHER_OWNER,
				series_key: 'US:GOOGL',
				sha256: 'z'.repeat(64),
				first_month: '2016-01-01',
				last_month: '2026-11-01',
				levels: levels(),
				source_bot_id: 'other',
				archived_at: null
			}
		]
	};
	vi.spyOn(returnSeriesClock, 'now').mockReturnValue(NOW);
});

describe('G7b 도구 왕복: 보유 데이터 무변경', () => {
	it('dry_run → insert → unchanged → updated 전 과정에서 return_series 표만 접근, positions·journal_entries 행 수·해시 전후 동일', async () => {
		const call = await setup();
		const before = {
			positions: sha(mem.tables.positions),
			journal: sha(mem.tables.journal_entries),
			counts: [mem.tables.positions.length, mem.tables.journal_entries.length]
		};
		const dry = (await call({ items: [item()], dry_run: true })).structuredContent as Row;
		expect((dry.results as Row[])[0].status).toBe('inserted');
		expect(mem.tables.return_series).toHaveLength(1); // dry_run 쓰기 0
		const ins = (await call({ items: [item()] })).structuredContent as Row;
		expect((ins.results as Row[])[0].status).toBe('inserted');
		const same = (await call({ items: [item()] })).structuredContent as Row;
		expect((same.results as Row[])[0].status).toBe('unchanged');
		const upd = (await call({ items: [item({ levels: levels(5) })] })).structuredContent as Row;
		expect((upd.results as Row[])[0].status).toBe('updated');

		expect([...new Set(mem.touched)]).toEqual(['return_series']);
		expect(sha(mem.tables.positions)).toBe(before.positions);
		expect(sha(mem.tables.journal_entries)).toBe(before.journal);
		expect([mem.tables.positions.length, mem.tables.journal_entries.length]).toEqual(before.counts);
	});
	it('키의 소유자 행만 만들고(owner_id·source_bot_id는 서버가 찍음), 다른 소유자의 같은 키 행은 그대로', async () => {
		const call = await setup();
		await call({ items: [item()] });
		const mine = mem.tables.return_series.find((r) => r.owner_id === OWNER)!;
		expect(mine).toMatchObject({
			series_key: 'US:GOOGL',
			source_bot_id: BOT,
			sha256: canon(item()),
			first_month: '2016-01-01'
		});
		expect(mine.fetched_at).toBe('2026-12-18T07:05:00+09:00');
		const other = mem.tables.return_series.find((r) => r.owner_id === OTHER_OWNER)!;
		expect(other).toMatchObject({ sha256: 'z'.repeat(64), source_bot_id: 'other' });
		// 갱신 때도 다른 소유자 행은 안 바뀐다
		await call({ items: [item({ levels: levels(7) })] });
		expect(other.sha256).toBe('z'.repeat(64));
		expect(mem.tables.return_series.filter((r) => r.owner_id === OWNER)).toHaveLength(1);
	});
	it('list_return_series는 자기 소유 행만 읽고 levels를 돌려주지 않는다', async () => {
		const call = await setup();
		await call({ items: [item({ series_key: 'US:SPY', name: 'SPY' })] });
		const r = (await call({}, 'list_return_series')).structuredContent as Row & { items: Row[] };
		expect(r.items.map((i) => i.series_key)).toEqual(['US:SPY']);
		expect(JSON.stringify(r)).not.toContain('"levels"');
		expect(r.items[0].first_month).toBe('2016-01');
	});
});

/**
 * 배치→도구 왕복(로컬 박스 파일이 있을 때만): FDR 배치가 만든 payload의 arguments를 그대로 보내 dry_run과 실제 쓰기가 모두 통과하고,
 * 다시 보내면 전부 unchanged. 파일이 없으면(다른 환경·CI) 건너뛴다.
 */
const PAYLOAD_ROOT = process.env.MOWA_RET_PAYLOAD_ROOT ?? '/workspace/mowa-goal/fdr-batch/runs';
function payloadFiles(): string[] {
	if (!existsSync(PAYLOAD_ROOT)) return [];
	return readdirSync(PAYLOAD_ROOT)
		.sort()
		.slice(-1)
		.flatMap((d) => {
			const dir = `${PAYLOAD_ROOT}/${d}/payload`;
			return existsSync(dir)
				? readdirSync(dir)
						.filter((f) => f.endsWith('.json'))
						.sort()
						.map((f) => `${dir}/${f}`)
				: [];
		});
}
describe.skipIf(payloadFiles().length === 0)('G7b 배치 payload → 도구 왕복', () => {
	it('모든 payload가 dry_run과 실제 쓰기를 통과하고, 재전송은 전부 unchanged', async () => {
		vi.spyOn(returnSeriesClock, 'now').mockReturnValue(Date.parse('2026-12-19T00:00:00+09:00'));
		const call = await setup();
		let total = 0;
		for (const f of payloadFiles()) {
			const args = (JSON.parse(readFileSync(f, 'utf8')) as { arguments: Record<string, unknown> })
				.arguments;
			const dry = await call({ ...args, dry_run: true });
			expect(
				dry.isError,
				f + ' ' + JSON.stringify(dry.structuredContent).slice(0, 400)
			).toBeFalsy();
			const r = await call({ ...args, dry_run: false });
			const c = (r.structuredContent as { counts: Record<string, number> }).counts;
			expect(c.rejected).toBe(0);
			total += c.inserted;
		}
		expect(total).toBeGreaterThan(0);
		for (const f of payloadFiles()) {
			const args = (JSON.parse(readFileSync(f, 'utf8')) as { arguments: Record<string, unknown> })
				.arguments;
			const again = (await call({ ...args, dry_run: false })).structuredContent as {
				counts: Record<string, number>;
			};
			expect(again.counts.inserted + again.counts.updated).toBe(0);
		}
		expect(mem.tables.return_series.filter((r) => r.owner_id === OWNER)).toHaveLength(total);
	});
});
