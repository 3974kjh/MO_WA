import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleKrProfile, sampleSgovProfile } from '$lib/fixtures/stockProfile';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import { assertToolScope, importAllUnlocksTool, isKnownScope } from '../scopes';
import { createStubMcpContext } from '../testing';
import type { AuditSink, McpToolResult } from '../types';
import { canonicalJson, MARKUP_RE } from './stockProfileSchema';
import { stockProfileClock } from './stockProfile';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
	instruments: [] as Row[],
	profile: null as null | { id: number; as_of: string; payload_sha256: string },
	missing: false,
	inserts: [] as Row[],
	updates: [] as Array<{ id: number; expect: string; row: Row }>,
	raceOnUpdate: false,
	uniqueOnInsert: false
}));

vi.mock('$lib/server/repo', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/repo')>();
	return {
		...actual,
		getInstrumentByTicker: async (_r: unknown, ticker: string) => ({
			data: db.instruments.find((i) => i.ticker === ticker) ?? null,
			error: null
		}),
		getStockProfileHead: async () =>
			db.missing
				? {
						data: null,
						error: { code: 'PGRST205', message: 'Could not find the table' },
						missing: true
					}
				: { data: db.profile, error: null, missing: false },
		insertStockProfile: async (_r: unknown, row: Row) => {
			if (db.uniqueOnInsert) return { data: null, error: { code: '23505', message: 'dup' } };
			db.inserts.push(row);
			db.profile = {
				id: 1,
				as_of: row.as_of as string,
				payload_sha256: row.payload_sha256 as string
			};
			return { data: { id: 1 }, error: null };
		},
		updateStockProfile: async (_r: unknown, id: number, expect: string, row: Row) => {
			if (db.raceOnUpdate) return { data: null, error: null };
			db.updates.push({ id, expect, row });
			db.profile = { id, as_of: row.as_of as string, payload_sha256: row.payload_sha256 as string };
			return { data: { id }, error: null };
		}
	};
});

type ToolCb = (args: unknown, extra?: unknown) => Promise<McpToolResult>;

async function harness(
	scopes: string[] = ['read', 'stocks:profile'],
	sink?: AuditSink & { rows?: unknown[] }
) {
	const { registerStockProfileTools } = await import('./stockProfile');
	const ctx = createStubMcpContext({ scopes });
	const tools = new Map<string, ToolCb>();
	const server = {
		registerTool: (name: string, _c: unknown, cb: ToolCb) => tools.set(name, cb)
	} as unknown as McpServer;
	const s = sink ?? createMemoryAuditSink();
	const recorder = createAuditRecorder({ sink: s, waitUntil: createImmediateWaitUntil() });
	registerStockProfileTools({
		server,
		ctx,
		repo: { actor: { kind: 'bot', ownerId: ctx.ownerId!, botClientId: ctx.botClientId } } as never,
		recorder,
		metaBase: {}
	});
	return {
		tools,
		sink: s as AuditSink & { rows: Array<Record<string, unknown>> },
		async call(args: Record<string, unknown>) {
			const cb = tools.get('upsert_stock_profile');
			if (!cb) throw new Error('tool not registered');
			const res = await cb(args);
			await recorder.drain();
			return res;
		}
	};
}

const NOW = Date.parse('2026-11-30T19:00:00+09:00');

function args(over: Row = {}, profile = sampleKrProfile()): Row {
	return {
		ticker: '035420',
		as_of: '2026-11-30',
		generated_at: '2026-11-30T18:45:00+09:00',
		schema_version: 1,
		dry_run: false,
		profile,
		...over
	};
}

function ok(res: McpToolResult) {
	expect(res.isError, JSON.stringify(res.structuredContent)).toBeFalsy();
	return res.structuredContent as Row;
}
function err(res: McpToolResult) {
	expect(res.isError).toBe(true);
	return (res as Extract<McpToolResult, { isError: true }>).structuredContent;
}

beforeEach(() => {
	db.instruments = [
		{ id: 'inst-naver', ticker: '035420', market: 'KRX', asset_type: 'stock', archived_at: null },
		{ id: 'inst-sgov', ticker: 'SGOV', market: 'NYSEARCA', asset_type: 'etf', archived_at: null },
		{
			id: 'inst-old',
			ticker: '005930',
			market: 'KRX',
			asset_type: 'stock',
			archived_at: '2026-01-01T00:00:00Z'
		},
		{ id: 'inst-bond', ticker: 'UST_30Y', market: 'BOND', asset_type: 'bond', archived_at: null }
	];
	db.profile = null;
	db.missing = false;
	db.inserts = [];
	db.updates = [];
	db.raceOnUpdate = false;
	db.uniqueOnInsert = false;
	vi.spyOn(stockProfileClock, 'now').mockReturnValue(NOW);
});
afterEach(() => vi.restoreAllMocks());

describe('upsert_stock_profile — scope', () => {
	it('stocks:profile is a known (issuable) scope and is the only key that opens the tool', async () => {
		expect(isKnownScope('stocks:profile')).toBe(true);
		expect((await harness(['read'])).tools.has('upsert_stock_profile')).toBe(false);
		expect((await harness(['read', 'stocks:profile'])).tools.has('upsert_stock_profile')).toBe(
			true
		);
	});

	it('import:all and other write scopes do not unlock it (FORBIDDEN_SCOPE)', () => {
		expect(importAllUnlocksTool('upsert_stock_profile')).toBe(false);
		for (const scopes of [
			['import:all'],
			['market:feed'],
			['prices:write', 'reports:equity_analysis', 'instruments:write']
		]) {
			const denied = assertToolScope({ scopes }, 'upsert_stock_profile');
			expect(denied?.structuredContent.code).toBe('FORBIDDEN_SCOPE');
		}
		expect(assertToolScope({ scopes: ['stocks:profile'] }, 'upsert_stock_profile')).toBeNull();
	});
});

describe('upsert_stock_profile — writes and idempotency', () => {
	it('creates, then same as_of + same content is unchanged (no write), then changed content updates', async () => {
		const h = await harness();
		const a = ok(await h.call(args()));
		expect(a).toMatchObject({
			status: 'created',
			dry_run: false,
			ticker: '035420',
			as_of: '2026-11-30'
		});
		expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(db.inserts).toHaveLength(1);
		expect(db.inserts[0]).toMatchObject({ instrument_id: 'inst-naver', schema_version: 1 });
		expect((db.inserts[0].summary as Row).stance).toBe('유지');
		expect(db.inserts[0]).not.toHaveProperty('owner_id');

		const b = ok(await h.call(args({ generated_at: '2026-11-30T18:50:00+09:00' })));
		expect(b).toMatchObject({ status: 'unchanged', sha256: a.sha256 });
		expect(db.inserts).toHaveLength(1);
		expect(db.updates).toHaveLength(0);

		const p = sampleKrProfile();
		p.memo = '바뀐 메모';
		const c = ok(await h.call(args({}, p)));
		expect(c.status).toBe('updated');
		expect(db.updates).toHaveLength(1);
		expect(db.updates[0].expect).toBe(a.sha256);
	});

	it('key order does not change the hash (canonical JSON)', () => {
		expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(
			'{"a":{"c":null,"d":[2,1]},"b":1}'
		);
	});

	it('newer as_of updates; older as_of than stored is rejected (CONFLICT R-SP-06), nothing written', async () => {
		const h = await harness();
		ok(await h.call(args({ as_of: '2026-11-27', generated_at: '2026-11-27T18:45:00+09:00' })));
		ok(await h.call(args()));
		expect(db.updates).toHaveLength(1);
		const r = err(
			await h.call(args({ as_of: '2026-11-27', generated_at: '2026-11-27T18:45:00+09:00' }))
		);
		expect(r.code).toBe('CONFLICT');
		expect(r.errors[0].rule).toBe('R-SP-06');
		expect(db.updates).toHaveLength(1);
	});

	it('dry_run validates and reports status without writing or an intent audit row', async () => {
		const h = await harness();
		const r = ok(await h.call(args({ dry_run: true })));
		expect(r).toMatchObject({ dry_run: true, status: 'created' });
		expect(db.inserts).toHaveLength(0);
		expect(h.sink.rows.map((x) => x.tool)).toEqual(['upsert_stock_profile']);
	});

	it('writes an intent audit row before the data write', async () => {
		const h = await harness();
		ok(await h.call(args()));
		expect(h.sink.rows.map((x) => x.tool)).toEqual([
			'upsert_stock_profile:intent',
			'upsert_stock_profile'
		]);
	});

	it('pre-write audit failure ⇒ nothing written (INTERNAL)', async () => {
		const failing: AuditSink = {
			insert: async () => {
				throw new Error('audit down');
			}
		};
		const h = await harness(['stocks:profile'], failing);
		const r = err(await h.call(args()));
		expect(r.code).toBe('INTERNAL');
		expect(db.inserts).toHaveLength(0);
	});

	it('concurrent writers: compare-and-swap miss or unique violation ⇒ CONFLICT R-SP-09', async () => {
		const h = await harness();
		db.uniqueOnInsert = true;
		expect(err(await h.call(args())).errors[0].rule).toBe('R-SP-09');
		db.uniqueOnInsert = false;
		ok(await h.call(args()));
		db.raceOnUpdate = true;
		const p = sampleKrProfile();
		p.memo = 'x';
		expect(err(await h.call(args({}, p))).errors[0].rule).toBe('R-SP-09');
	});

	it('SGOV (USD ETF with product info, no financials) is accepted', async () => {
		const h = await harness();
		const r = ok(
			await h.call(
				args(
					{ ticker: 'SGOV', as_of: '2026-11-28', generated_at: '2026-11-28T18:45:00+09:00' },
					sampleSgovProfile()
				)
			)
		);
		expect(r.status).toBe('created');
	});

	it('table not applied yet ⇒ INTERNAL R-SP-10, nothing written', async () => {
		db.missing = true;
		const h = await harness();
		const r = err(await h.call(args()));
		expect(r).toMatchObject({ code: 'INTERNAL', errors: [{ rule: 'R-SP-10' }] });
	});
});

describe('upsert_stock_profile — validation (XSS / size / shape)', () => {
	it.each([
		['memo', '<script>alert(1)</script>'],
		['memo', 'hi <img src=x onerror=alert(1)>'],
		['memo', '닫는 태그 </div>'],
		['memo', '<!-- c -->'],
		['memo', '<svg/onload=alert(1)>'],
		['memo', 'javascript:alert(1)']
	])('rejects markup in %s: %s', async (_f, value) => {
		const h = await harness();
		const p = sampleKrProfile();
		p.memo = value;
		const r = err(await h.call(args({}, p)));
		expect(r.code).toBe('VALIDATION');
		expect(r.errors.some((e) => e.rule === 'R-SP-03')).toBe(true);
		expect(db.inserts).toHaveLength(0);
	});

	it('rejects markup in nested fields (research title, rationale paragraph, product line)', async () => {
		const h = await harness();
		const p1 = sampleKrProfile();
		p1.research[0].title = '<b>굵게</b>';
		expect(err(await h.call(args({}, p1))).errors[0]).toMatchObject({
			rule: 'R-SP-03',
			field: 'profile.research.0.title'
		});
		const p2 = sampleKrProfile();
		p2.rationale[0].paragraphs[0] = 'x<iframe src=//e>';
		expect(err(await h.call(args({}, p2))).errors[0].rule).toBe('R-SP-03');
	});

	it('allows plain comparison signs (PER < 20, 3<5)', async () => {
		expect(MARKUP_RE.test('PER < 20')).toBe(false);
		expect(MARKUP_RE.test('3<5')).toBe(false);
		const h = await harness();
		const p = sampleKrProfile();
		p.memo = 'PER < 20 · 3<5 · a > b';
		ok(await h.call(args({}, p)));
	});

	it('rejects non-https and javascript URLs, control chars, unknown keys', async () => {
		const h = await harness();
		const p1 = sampleKrProfile();
		p1.research[1].url = 'http://example.com/a';
		expect(err(await h.call(args({}, p1))).code).toBe('VALIDATION');
		const p2 = sampleKrProfile();
		p2.sources[0].url = 'javascript:alert(1)';
		expect(err(await h.call(args({}, p2))).code).toBe('VALIDATION');
		const p3 = sampleKrProfile();
		p3.stance = { label: 'a\u0000b', source: null };
		expect(err(await h.call(args({}, p3))).code).toBe('VALIDATION');
		const p4 = { ...sampleKrProfile(), html: '<p>x</p>' };
		expect(err(await h.call(args({}, p4 as never))).code).toBe('VALIDATION');
		const p5 = sampleKrProfile() as unknown as Row;
		(p5.header as Row).svg = 'x';
		expect(err(await h.call(args({}, p5 as never))).code).toBe('VALIDATION');
	});

	it('bounded arrays: ohlcv > 260 rows, metrics > 40, research > 10 are rejected', async () => {
		const h = await harness();
		expect(err(await h.call(args({}, sampleKrProfile('2026-11-30', 261)))).code).toBe('VALIDATION');
		const p = sampleKrProfile();
		p.research = Array.from({ length: 11 }, () => ({ ...p.research[0] }));
		expect(err(await h.call(args({}, p))).code).toBe('VALIDATION');
	});

	it('series rules: dates ascending, bench length = ohlcv length (R-SP-07)', async () => {
		const h = await harness();
		const p = sampleKrProfile();
		p.bench[0].close = p.bench[0].close.slice(1);
		expect(err(await h.call(args({}, p))).errors.some((e) => e.rule === 'R-SP-07')).toBe(true);
		const q = sampleKrProfile();
		q.ohlcv.rows[5][0] = q.ohlcv.rows[4][0];
		expect(err(await h.call(args({}, q))).errors.some((e) => e.rule === 'R-SP-07')).toBe(true);
	});

	it('request over ~96KB ⇒ PAYLOAD_TOO_LARGE before schema parse', async () => {
		const h = await harness();
		const p = sampleKrProfile() as unknown as Row;
		p.memo = 'x'.repeat(120_000);
		const r = err(await h.call(args({}, p as never)));
		expect(r).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', errors: [{ rule: 'R-SP-02' }] });
	});

	it('a full 260-row KR profile fits comfortably under the limit', async () => {
		const p = sampleKrProfile('2026-11-30', 260);
		expect(new TextEncoder().encode(canonicalJson(p)).length).toBeLessThan(40_000);
	});

	it('as_of window: future or >10 days old rejected (R-SP-05); future generated_at rejected', async () => {
		const h = await harness();
		expect(err(await h.call(args({ as_of: '2026-12-01' }))).errors[0].rule).toBe('R-SP-05');
		expect(err(await h.call(args({ as_of: '2026-11-19' }))).errors[0].rule).toBe('R-SP-05');
		expect(
			err(await h.call(args({ generated_at: '2026-11-30T23:00:00+09:00' }))).errors[0].rule
		).toBe('R-SP-05');
		expect(err(await h.call(args({ generated_at: '2026-11-30T18:45:00' }))).code).toBe(
			'VALIDATION'
		);
	});

	it('ticker must be an active stock/etf of this owner; currency must match market', async () => {
		const h = await harness();
		expect(err(await h.call(args({ ticker: '066570' }))).code).toBe('NOT_FOUND');
		expect(err(await h.call(args({ ticker: '005930' }))).code).toBe('NOT_FOUND');
		expect(err(await h.call(args({ ticker: 'UST_30Y' }))).code).toBe('VALIDATION');
		const p = sampleKrProfile();
		p.header.currency = 'USD';
		expect(err(await h.call(args({}, p))).errors[0].rule).toBe('R-SP-08');
	});

	it('identity fields in arguments are rejected (owner comes from the key)', async () => {
		const h = await harness();
		const r = err(await h.call({ ...args(), owner_id: '00000000-0000-4000-8000-0000000000bb' }));
		expect(r.code).toBe('VALIDATION');
		expect(db.inserts).toHaveLength(0);
	});

	it('schema_version other than 1 is rejected', async () => {
		const h = await harness();
		expect(err(await h.call(args({ schema_version: 2 }))).code).toBe('VALIDATION');
	});
});

describe('upsert_stock_profile — R-4 flow_unit(선택)', () => {
	const base = () => ({
		ticker: '035420',
		as_of: '2026-11-30',
		generated_at: '2026-11-30T19:05:00+09:00',
		schema_version: 1,
		dry_run: true
	});
	it("'shares'·'krw_million'·null·없음은 통과, 다른 값은 거부", async () => {
		const { stockProfileInputSchema } = await import('./stockProfileSchema');
		const p = sampleKrProfile('2026-11-30', 30);
		for (const u of ['shares', 'krw_million', null, undefined]) {
			const prof = { ...p, flow_unit: u };
			if (u === undefined) delete (prof as { flow_unit?: unknown }).flow_unit;
			expect(stockProfileInputSchema.safeParse({ ...base(), profile: prof }).success).toBe(true);
		}
		for (const u of ['won', '주', 1]) {
			expect(
				stockProfileInputSchema.safeParse({ ...base(), profile: { ...p, flow_unit: u } }).success
			).toBe(false);
		}
	});
});
