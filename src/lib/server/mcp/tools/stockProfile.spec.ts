import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleKrProfile, sampleSgovProfile } from '$lib/fixtures/stockProfile';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import { assertToolScope, importAllUnlocksTool, isKnownScope } from '../scopes';
import { createStubMcpContext } from '../testing';
import type { AuditSink, McpToolResult } from '../types';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { STOCK_PROFILE_MAX_BYTES } from '$lib/stocks/profile';
import {
	canonicalJson,
	jsonbText,
	jsonbTextBytes,
	MARKUP_RE,
	parseStoredProfilePayload,
	pgNumericText,
	stockProfileInputShape
} from './stockProfileSchema';
import { z } from 'zod';
import { stockProfileClock } from './stockProfile';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
	instruments: [] as Row[],
	profile: null as null | { id: number; as_of: string; payload_sha256: string },
	missing: false,
	inserts: [] as Row[],
	updates: [] as Array<{ id: number; expect: string; row: Row }>,
	raceOnUpdate: false,
	uniqueOnInsert: false,
	checkOnWrite: false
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
			if (db.checkOnWrite) return { data: null, error: { code: '23514', message: 'check' } };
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
			if (db.checkOnWrite) return { data: null, error: { code: '23514', message: 'check' } };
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
	db.checkOnWrite = false;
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

/* ---------------- 리뷰 수정(L-1·L-2·Nit-3·L-3) ---------------- */

/** 한글 근접 상한 payload: jsonb 텍스트 바이트가 정확히 target이 되게 memo(ASCII)로 맞춘다. */
function nearCapProfile(target: number) {
	const p = sampleKrProfile('2026-11-30', 260);
	p.rationale = [];
	for (let h = 0; h < 8; h++) p.rationale.push({ heading: `근거 ${h}`, paragraphs: [] });
	const para = (i: number) =>
		i % 7 === 0
			? `"따옴표" \\ 역슬래시 / 슬래시\n둘째 줄 ${'가'.repeat(740)}`
			: i % 5 === 0
				? `이모지 😀 섞기 ${'나'.repeat(760)}`
				: '나'.repeat(780);
	let i = 0;
	while (jsonbTextBytes(p) < target - 2600 && i < 48) {
		p.rationale[Math.floor(i / 6)].paragraphs.push(para(i));
		i++;
	}
	p.memo = 'm';
	for (let guard = 0; guard < 4 && target - jsonbTextBytes(p) > 599; guard++) {
		const g = p.rationale.find((r) => r.paragraphs.length < 6);
		if (!g) break;
		const chars = Math.min(780, Math.floor((target - jsonbTextBytes(p) - 300) / 3));
		g.paragraphs.push('다'.repeat(chars));
	}
	p.rationale = p.rationale.filter((r) => r.paragraphs.length);
	const gap = target - jsonbTextBytes(p);
	if (gap < 0 || gap > 599) throw new Error(`cannot tune near-cap payload (gap ${gap})`);
	p.memo = 'm'.repeat(1 + gap);
	return p;
}

/** 경계 숫자(스키마 허용 범위)를 metrics에 넣은 payload */
function edgeNumberProfile() {
	const p = sampleKrProfile('2026-11-30', 30);
	const vals = [
		1e-6,
		0.000001234,
		0.30000000000000004,
		123456789012345,
		1e15,
		1 / 3,
		99.99,
		-0,
		-1e15
	];
	p.metrics = vals.map((v, i) => ({
		key: `m${i}`,
		label: `지표${i}`,
		value: v,
		unit: 'x' as const,
		sector_avg: i % 2 ? -v : null,
		note: null
	}));
	return p;
}

/** PG 55451에서 잰 octet_length(payload::jsonb::text) — MOWA_PG_PARITY=1이면 실제 PG와 다시 대조 */
const PG_PARITY = process.env.MOWA_PG_PARITY === '1';
function pgOctets(value: unknown): number {
	const json = JSON.stringify(value);
	if (json.includes('$mowa$')) throw new Error('tag clash');
	const out = execFileSync(
		'psql',
		['-h', '/tmp', '-p', '55451', '-U', 'postgres', '-d', 'mowa_local_b5b', '-X', '-At', '-f', '-'],
		{ input: `select octet_length($mowa$${json}$mowa$::jsonb::text);`, encoding: 'utf8' }
	);
	return Number(out.trim());
}

describe('L-1 크기 기준 = DB CHECK octet_length(payload::text)', () => {
	it('pgNumericText = PG numeric 텍스트(지수 없이 펼침)', () => {
		expect(pgNumericText(1e-7)).toBe('0.0000001');
		expect(pgNumericText(1.5e-7)).toBe('0.00000015');
		expect(pgNumericText(1e21)).toBe('1000000000000000000000');
		expect(pgNumericText(1.25e22)).toBe('12500000000000000000000');
		expect(pgNumericText(-0)).toBe('0');
		expect(pgNumericText(5e-324)).toBe(`0.${'0'.repeat(323)}5`);
		expect(jsonbText({ a: [1, 'x\n"\\'], b: null, c: {} })).toBe(
			'{"a": [1, "x\\n\\"\\\\"], "b": null, "c": {}}'
		);
	});

	// 골든 값은 PG 17 (55451)에서 잰 값. 앱 계산이 같아야 한다.
	const GOLD = { nearCap: 98_304, edge: 7_087, raw: 454 };
	it('한글 근접 상한 payload: 앱 바이트 = 상한, 스키마 통과', () => {
		const p = nearCapProfile(STOCK_PROFILE_MAX_BYTES);
		expect(jsonbTextBytes(p)).toBe(STOCK_PROFILE_MAX_BYTES);
		expect(parseStoredProfilePayload(p)).not.toBeNull();
		expect(jsonbTextBytes(parseStoredProfilePayload(p))).toBe(GOLD.nearCap);
		if (PG_PARITY) expect(pgOctets(p)).toBe(jsonbTextBytes(p));
		// SQL 시험(실제 테이블 CHECK)용으로 상한·상한+1 payload를 파일로 남긴다
		const dump = process.env.MOWA_PG_PARITY_DUMP;
		if (dump) {
			writeFileSync(`${dump}/nearcap.json`, JSON.stringify(p));
			writeFileSync(
				`${dump}/over.json`,
				JSON.stringify(nearCapProfile(STOCK_PROFILE_MAX_BYTES + 1))
			);
		}
	});
	it('경계 숫자·원시 숫자(스키마 밖 포함)도 PG와 같은 바이트', () => {
		const p = edgeNumberProfile();
		expect(parseStoredProfilePayload(p)).not.toBeNull();
		const raw = { tiny: 5e-324, small: 1.5e-7, huge: 1e21, big: 1.25e22, neg: -0, s: '가😀\n"\\/' };
		expect(jsonbTextBytes(p)).toBe(GOLD.edge);
		expect(jsonbTextBytes(raw)).toBe(GOLD.raw);
		// 옛 기준(키 정렬 compact JSON)은 jsonb 텍스트보다 작다 = 리뷰 L-1의 원인
		expect(new TextEncoder().encode(canonicalJson(raw)).length).toBeLessThan(GOLD.raw);
		if (PG_PARITY) {
			expect(pgOctets(p)).toBe(jsonbTextBytes(p));
			expect(pgOctets(raw)).toBe(jsonbTextBytes(raw));
		}
	});

	it('상한 정확히 = dry_run·실제 쓰기 모두 통과, bytes는 jsonb 기준', async () => {
		const h = await harness();
		const p = nearCapProfile(STOCK_PROFILE_MAX_BYTES);
		const dry = ok(await h.call(args({ dry_run: true }, p)));
		expect(dry.bytes).toBe(STOCK_PROFILE_MAX_BYTES);
		const real = ok(await h.call(args({}, p)));
		expect(real).toMatchObject({ status: 'created', bytes: STOCK_PROFILE_MAX_BYTES });
		expect(jsonbTextBytes(db.inserts[0].payload)).toBe(STOCK_PROFILE_MAX_BYTES);
	});
	it('상한+1 = dry_run에서도 PAYLOAD_TOO_LARGE(쓰기 전에 같은 결론)', async () => {
		const h = await harness();
		const p = nearCapProfile(STOCK_PROFILE_MAX_BYTES + 1);
		for (const dry_run of [true, false]) {
			expect(err(await h.call(args({ dry_run }, p)))).toMatchObject({
				code: 'PAYLOAD_TOO_LARGE',
				errors: [{ rule: 'R-SP-02' }]
			});
		}
		expect(db.inserts).toHaveLength(0);
	});
	it('지수 표기로 길어지는 작은 수(0 < |x| < 1e-6)는 VALIDATION', async () => {
		const h = await harness();
		for (const v of [5e-324, 1e-7, -9.99e-7]) {
			const p = sampleKrProfile();
			p.metrics[0].value = v;
			expect(err(await h.call(args({ dry_run: true }, p))).code).toBe('VALIDATION');
		}
		const p = sampleKrProfile();
		p.metrics[0].value = 1e-6;
		ok(await h.call(args({ dry_run: true }, p)));
	});
	it('백스톱: DB CHECK 위반(23514) ⇒ PAYLOAD_TOO_LARGE(재시도 금지), INTERNAL 아님', async () => {
		const h = await harness();
		db.checkOnWrite = true;
		expect(err(await h.call(args()))).toMatchObject({
			code: 'PAYLOAD_TOO_LARGE',
			errors: [{ rule: 'R-SP-02' }]
		});
	});
});

describe('L-2·Nit-3 입력 거부', () => {
	it('URL에 NUL·제어문자·DEL·짝 없는 서러게이트 ⇒ VALIDATION(INTERNAL 아님)', async () => {
		const h = await harness();
		for (const url of [
			'https://a.com/\u0000x',
			'https://a.com/\u001fx',
			'https://a.com/\u007fx',
			'https://a.com/\ud800x'
		]) {
			const p = sampleKrProfile();
			p.sources[0].url = url;
			expect(err(await h.call(args({ dry_run: true }, p))).code, JSON.stringify(url)).toBe(
				'VALIDATION'
			);
		}
		const q = sampleKrProfile();
		q.memo = '짝 없는 \udc00 서러게이트';
		expect(err(await h.call(args({ dry_run: true }, q))).code).toBe('VALIDATION');
	});
	it('__proto__·constructor·prototype 키(어느 깊이든) ⇒ VALIDATION', async () => {
		const base = JSON.stringify(args({ dry_run: true }));
		// MCP SDK가 먼저 거는 입력 스키마(strictObject(stockProfileInputShape)): 모든 경우 거부
		const sdk = z.strictObject(stockProfileInputShape);
		const rootCase = base.replace('{"ticker"', '{"__proto__":{"x":1},"ticker"');
		const cases = [
			base.replace('"profile":{', '"profile":{"__proto__":1,'),
			base.replace('"profile":{', '"profile":{"constructor":{"a":1},'),
			base.replace('"header":{', '"header":{"__proto__":{"y":1},'),
			base.replace('"metrics":[{', '"metrics":[{"constructor":2,'),
			base.replace('"header":{', '"header":{"prototype":3,')
		];
		expect(sdk.safeParse(JSON.parse(base)).success).toBe(true);
		for (const c of [rootCase, ...cases]) {
			expect(c).not.toBe(base);
			expect(sdk.safeParse(JSON.parse(c)).success, c.slice(0, 80)).toBe(false);
		}
		// 실제 MCP SDK 경로(InMemoryTransport, 직렬화 없이 객체 전달): isError + 아무것도 안 씀
		const { registerStockProfileTools } = await import('./stockProfile');
		const ctx = createStubMcpContext({ scopes: ['read', 'stocks:profile'] });
		const server = new McpServer({ name: 't', version: '0' }, { capabilities: { tools: {} } });
		const recorder = createAuditRecorder({
			sink: createMemoryAuditSink(),
			waitUntil: createImmediateWaitUntil()
		});
		registerStockProfileTools({
			server,
			ctx,
			repo: {
				actor: { kind: 'bot', ownerId: ctx.ownerId!, botClientId: ctx.botClientId }
			} as never,
			recorder,
			metaBase: {}
		});
		const [clientT, serverT] = InMemoryTransport.createLinkedPair();
		await server.connect(serverT);
		const client = new Client({ name: 'c', version: '0' });
		await client.connect(clientT);
		const good = (await client.callTool({
			name: 'upsert_stock_profile',
			arguments: JSON.parse(base)
		})) as McpToolResult;
		expect(good.isError, JSON.stringify(good).slice(0, 200)).toBeFalsy();
		// 루트 인자의 __proto__는 SDK의 CallToolRequest 파싱(arguments record 복사)에서 도구 코드 전에 사라진다(저장 없음, 한계로 기록).
		for (const c of cases) {
			const res = (await client.callTool({
				name: 'upsert_stock_profile',
				arguments: JSON.parse(c)
			})) as McpToolResult;
			expect(res.isError, c.slice(0, 80)).toBe(true);
		}
		expect(db.inserts).toHaveLength(0);
		await client.close();
	});
});

describe('L-3 읽기 검사(parseStoredProfilePayload)', () => {
	it('정상은 통과, 깨진 모양·위험 URL·null 원소는 null(예외 없음)', () => {
		expect(parseStoredProfilePayload(sampleKrProfile())).not.toBeNull();
		expect(parseStoredProfilePayload(sampleSgovProfile())).not.toBeNull();
		const bad: unknown[] = [null, 1, 'x', [], {}];
		const mk = (f: (p: Row) => void) => {
			const p = structuredClone(sampleKrProfile()) as unknown as Row;
			f(p);
			return p;
		};
		bad.push(mk((p) => ((p.metrics as unknown[])[0] = null)));
		bad.push(mk((p) => ((p.sources as Row[])[0].url = 'javascript:alert(1)')));
		bad.push(mk((p) => ((p.research as unknown[])[0] = null)));
		bad.push(mk((p) => ((p.schedule as unknown[])[0] = null)));
		bad.push(mk((p) => ((p.header as Row).price = 'x')));
		bad.push(mk((p) => ((p.ohlcv as Row).rows = [[null]])));
		for (const b of bad) expect(parseStoredProfilePayload(b)).toBeNull();
	});
});
