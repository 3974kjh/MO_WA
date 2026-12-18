import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import {
	assertToolScope,
	importAllUnlocksTool,
	isKnownScope,
	TOOL_REQUIRED_SCOPE
} from '../scopes';
import { createStubMcpContext } from '../testing';
import type { McpToolResult } from '../types';
import { goalPlansClock } from './goalPlans';

type Row = Record<string, unknown>;
const BOT = '00000000-0000-4000-8000-000000000001';
const PLAN = '11111111-1111-4111-8111-111111111111';
const PLAN2 = '22222222-2222-4222-8222-222222222222';

const db = vi.hoisted(() => ({
	plans: [] as Row[],
	checks: [] as Row[],
	plansMissing: false,
	checksMissing: false,
	inserts: [] as Row[],
	insertErr: null as null | Row,
	listArgs: null as null | Row
}));

vi.mock('$lib/server/repo', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/repo')>();
	return {
		...actual,
		listGoalPlansForRead: async (_r: unknown, opts: Row) => {
			db.listArgs = opts;
			if (db.plansMissing) return { data: [], error: null, missing: true };
			return {
				data: db.plans.filter((p) => opts.includeArchived || p.status !== 'archived'),
				error: null,
				missing: false
			};
		},
		getGoalPlanHead: async (_r: unknown, id: string) => {
			if (db.plansMissing) return { data: null, error: null, missing: true };
			const p = db.plans.find((x) => x.id === id);
			return {
				data: p
					? { id: p.id, status: p.status, version: p.version, created_at: p.created_at }
					: null,
				error: null,
				missing: false
			};
		},
		listRecentGoalPlanChecks: async (_r: unknown, ids: string[], per: number) => {
			if (db.checksMissing) return { data: [], error: null, missing: true };
			const out: Row[] = [];
			for (const id of ids) out.push(...db.checks.filter((c) => c.plan_id === id).slice(0, per));
			return { data: out, error: null, missing: false };
		},
		getGoalPlanCheckByRef: async (_r: unknown, ref: string) => {
			if (db.checksMissing) return { data: null, error: null, missing: true };
			return {
				data: db.checks.find((c) => c.client_ref === ref) ?? null,
				error: null,
				missing: false
			};
		},
		insertGoalPlanCheck: async (_r: unknown, row: Row) => {
			if (db.checksMissing) return { data: null, error: null, missing: true };
			if (db.insertErr) return { data: null, error: db.insertErr, missing: false };
			const saved = { ...row, id: 500 + db.inserts.length, source_bot_id: BOT, created_at: 'x' };
			db.inserts.push(saved);
			db.checks.push(saved);
			return { data: { id: saved.id }, error: null, missing: false };
		}
	};
});

type ToolCb = (args: unknown, extra?: unknown) => Promise<McpToolResult>;
async function harness(scopes: string[] = ['read', 'goal_plans:check']) {
	const { registerGoalPlanTools } = await import('./goalPlans');
	const ctx = createStubMcpContext({ scopes, botClientId: BOT });
	const tools = new Map<string, ToolCb>();
	const server = {
		registerTool: (name: string, _c: unknown, cb: ToolCb) => tools.set(name, cb)
	} as unknown as McpServer;
	const sink = createMemoryAuditSink() as ReturnType<typeof createMemoryAuditSink> & {
		rows: Array<Record<string, unknown>>;
	};
	const recorder = createAuditRecorder({ sink, waitUntil: createImmediateWaitUntil() });
	registerGoalPlanTools({
		server,
		ctx,
		repo: { actor: { kind: 'bot', ownerId: ctx.ownerId!, botClientId: BOT } } as never,
		recorder,
		metaBase: {}
	});
	return {
		tools,
		sink,
		async call(tool: string, args: Record<string, unknown>) {
			const cb = tools.get(tool);
			if (!cb) throw new Error('tool not registered: ' + tool);
			const res = await cb(args);
			await recorder.drain();
			return res;
		}
	};
}
const ok = (res: McpToolResult) => {
	expect(res.isError, JSON.stringify(res.structuredContent)).toBeFalsy();
	return res.structuredContent as Row;
};
const err = (res: McpToolResult) => {
	expect(res.isError).toBe(true);
	return (res as Extract<McpToolResult, { isError: true }>).structuredContent as Row & {
		code: string;
		errors: Row[];
	};
};

const NOW = Date.parse('2026-12-18T07:10:00+09:00');
function plan(over: Row = {}): Row {
	return {
		id: PLAN,
		title: '노후 계획',
		status: 'active',
		version: 3,
		target_date: '2041-12-31',
		target_kind: 'amount',
		target_value: '1000000000',
		start_amount: '50000000',
		monthly_amount: '1500000',
		max_drawdown_pct: '30',
		strategy_key: 'tiered_dca',
		instruments: [{ holding_id: 'h1', name: 'Alphabet', ticker: 'GOOGL' }],
		rules: { refPrice: '', tiers: [{ drop: '10', extra: '' }] },
		cost_profile: {},
		assumptions: { form: { years: '15' } },
		last_result: { median: 1 },
		schema_version: 1,
		locked_until: null,
		created_at: '2024-06-01T00:00:00Z',
		updated_at: 'u',
		archived_at: null,
		...over
	};
}
function check(over: Row = {}): Row {
	return {
		plan_id: PLAN,
		plan_version: 3,
		as_of: '2026-12-18',
		kind: 'daily',
		result: { drop_from_ref_pct: null, action: 'hold', source: 'kis 2026-12-17 close' },
		client_ref: 'fm:daily:2026-12-18',
		...over
	};
}

beforeEach(() => {
	db.plans = [plan()];
	db.checks = [];
	db.inserts = [];
	db.plansMissing = false;
	db.checksMissing = false;
	db.insertErr = null;
	db.listArgs = null;
	goalPlansClock.now = () => NOW;
});

describe('scopes', () => {
	it('get_goal_plans는 read, 기록은 goal_plans:check 전용(import:all로 안 열림)', async () => {
		expect(TOOL_REQUIRED_SCOPE.get_goal_plans).toBe('read');
		expect(TOOL_REQUIRED_SCOPE.record_goal_plan_check).toBe('goal_plans:check');
		expect(isKnownScope('goal_plans:check')).toBe(true);
		expect(importAllUnlocksTool('record_goal_plan_check')).toBe(false);
		expect(
			assertToolScope({ scopes: ['import:all', 'read'] }, 'record_goal_plan_check')
		).not.toBeNull();
		const readOnly = await harness(['read']);
		expect([...readOnly.tools.keys()]).toEqual(['get_goal_plans']);
		const imp = await harness(['read', 'import:all']);
		expect(imp.tools.has('record_goal_plan_check')).toBe(false);
		const both = await harness();
		expect([...both.tools.keys()].sort()).toEqual(['get_goal_plans', 'record_goal_plan_check']);
	});
});

describe('get_goal_plans', () => {
	it('활성 계획·잠금·최근 점검을 돌려주고 빈 글자는 그대로 둔다', async () => {
		db.checks = [{ ...check(), id: 1, note: null, source_bot_id: BOT, created_at: 'x' }];
		db.plans = [plan({ locked_until: '2027-01-01' }), plan({ id: PLAN2, status: 'archived' })];
		const h = await harness(['read']);
		const r = ok(await h.call('get_goal_plans', {}));
		expect(r.available).toBe(true);
		expect(r.checks_available).toBe(true);
		expect(r.as_of).toBe('2026-12-18');
		const plans = r.plans as Row[];
		expect(plans).toHaveLength(1);
		expect(plans[0].locked).toBe(true);
		expect(plans[0].target).toEqual({ date: '2041-12-31', kind: 'amount', value: 1_000_000_000 });
		expect((plans[0].rules as Row).refPrice).toBe('');
		expect(plans[0].form).toEqual({ years: '15' });
		expect((plans[0].recent_checks as Row[])[0].client_ref).toBe('fm:daily:2026-12-18');
		expect(db.listArgs).toEqual({ includeArchived: false, limit: 20 });
	});
	it('locked_until이 오늘이면 잠금 아님(오늘 KST 기준 초과만)', async () => {
		db.plans = [plan({ locked_until: '2026-12-18' })];
		const r = ok(await (await harness(['read'])).call('get_goal_plans', {}));
		expect((r.plans as Row[])[0].locked).toBe(false);
	});
	it('include_archived', async () => {
		db.plans = [plan(), plan({ id: PLAN2, status: 'archived' })];
		const r = ok(
			await (await harness(['read'])).call('get_goal_plans', { include_archived: true })
		);
		expect((r.plans as Row[]).length).toBe(2);
	});
	it('계획 표가 없으면 오류 없이 available=false', async () => {
		db.plansMissing = true;
		const r = ok(await (await harness(['read'])).call('get_goal_plans', {}));
		expect(r).toMatchObject({ available: false, checks_available: false, plans: [] });
	});
	it('점검 표만 없으면 checks_available=false, recent_checks=null', async () => {
		db.checksMissing = true;
		const r = ok(await (await harness(['read'])).call('get_goal_plans', {}));
		expect(r.available).toBe(true);
		expect(r.checks_available).toBe(false);
		expect((r.plans as Row[])[0].recent_checks).toBeNull();
	});
	it('checks_limit 범위 밖·모르는 키는 VALIDATION', async () => {
		const h = await harness(['read']);
		expect(err(await h.call('get_goal_plans', { checks_limit: 21 })).code).toBe('VALIDATION');
		expect(err(await h.call('get_goal_plans', { foo: 1 })).code).toBe('VALIDATION');
	});
});

describe('record_goal_plan_check', () => {
	it('pending_review 계획 점검 시 plan_status=reviewed 반환 + inactive 계획은 거부(G14b)', async () => {
		const h = await harness();
		db.plans = [plan({ id: PLAN, status: 'pending_review', version: 3 })];
		const res = ok(
			await h.call('record_goal_plan_check', check({ client_ref: 'fm:g14b:pending:1' }))
		);
		expect(res).toMatchObject({ status: 'inserted', plan_status: 'reviewed' });

		db.plans = [plan({ id: PLAN2, status: 'inactive', version: 3 })];
		const rej = err(
			await h.call(
				'record_goal_plan_check',
				check({ plan_id: PLAN2, client_ref: 'fm:g14b:inactive:1' })
			)
		);
		expect(rej.code).toBe('VALIDATION');
	});
	it('기록하고 감사 행(사전+결과)을 남긴다', async () => {
		const h = await harness();
		const r = ok(await h.call('record_goal_plan_check', check()));
		expect(r).toMatchObject({ status: 'inserted', id: 500, dry_run: false });
		expect(db.inserts).toHaveLength(1);
		expect(db.inserts[0]).toMatchObject({ plan_id: PLAN, plan_version: 3, note: null });
		const tools = h.sink.rows.map((x) => x.tool);
		expect(tools.length).toBeGreaterThanOrEqual(2);
		const last = h.sink.rows.at(-1)!;
		expect((last.affected_ids as Row[])[0]).toMatchObject({ table: 'goal_plan_checks', id: '500' });
	});
	it('같은 client_ref·같은 내용은 unchanged(쓰기 없음), 다른 내용은 CONFLICT', async () => {
		const h = await harness();
		ok(await h.call('record_goal_plan_check', check()));
		const again = ok(await h.call('record_goal_plan_check', check()));
		expect(again.status).toBe('unchanged');
		expect(db.inserts).toHaveLength(1);
		const c = err(await h.call('record_goal_plan_check', check({ result: { action: 'buy' } })));
		expect(c.code).toBe('CONFLICT');
		expect(db.inserts).toHaveLength(1);
	});
	it('동시 입력(23505)은 다시 읽어 같은 내용이면 unchanged', async () => {
		const h = await harness();
		db.insertErr = { code: '23505' };
		// 다른 요청이 먼저 넣은 것처럼: 조회 1회차는 없음, 2회차는 있음
		let first = true;
		const repo = await import('$lib/server/repo');
		const spy = vi.spyOn(repo, 'getGoalPlanCheckByRef');
		spy.mockImplementation(async () => {
			if (first) {
				first = false;
				return { data: null, error: null, missing: false };
			}
			return {
				data: { ...check(), id: 9, note: null, source_bot_id: BOT, created_at: 'x' } as never,
				error: null,
				missing: false
			};
		});
		const r = ok(await h.call('record_goal_plan_check', check()));
		expect(r).toMatchObject({ status: 'unchanged', id: 9 });
		spy.mockRestore();
	});
	it('다른 주인의(=없는) 계획은 NOT_FOUND, 보관 계획은 VALIDATION, 버전 다르면 CONFLICT', async () => {
		const h = await harness();
		expect(err(await h.call('record_goal_plan_check', check({ plan_id: PLAN2 }))).code).toBe(
			'NOT_FOUND'
		);
		db.plans = [plan({ status: 'archived' })];
		expect(err(await h.call('record_goal_plan_check', check())).code).toBe('VALIDATION');
		db.plans = [plan({ version: 4 })];
		const c = err(await h.call('record_goal_plan_check', check()));
		expect(c.code).toBe('CONFLICT');
		expect(JSON.stringify(c.errors)).toContain('version 4');
		expect(db.inserts).toHaveLength(0);
	});
	it('FK 위반(23503)은 NOT_FOUND', async () => {
		db.insertErr = { code: '23503' };
		expect(err(await (await harness()).call('record_goal_plan_check', check())).code).toBe(
			'NOT_FOUND'
		);
	});
	it('dry_run은 쓰지 않는다', async () => {
		const r = ok(await (await harness()).call('record_goal_plan_check', check({ dry_run: true })));
		expect(r.status).toBe('would_insert');
		expect(db.inserts).toHaveLength(0);
	});
	it('표가 없으면 INTERNAL(아무것도 쓰지 않음)', async () => {
		db.checksMissing = true;
		const e = err(await (await harness()).call('record_goal_plan_check', check()));
		expect(e.code).toBe('INTERNAL');
		expect(JSON.stringify(e.errors)).toContain('not enabled');
		db.checksMissing = false;
		db.plansMissing = true;
		expect(err(await (await harness()).call('record_goal_plan_check', check())).code).toBe(
			'INTERNAL'
		);
		expect(db.inserts).toHaveLength(0);
	});
	it.each([
		['미래 날짜', { as_of: '2026-12-19' }],
		['없는 날짜', { as_of: '2026-02-30' }],
		['너무 옛날', { as_of: '2025-01-01' }],
		['367일 전', { as_of: '2025-12-16' }],
		['모르는 kind', { kind: 'weekly' }],
		['client_ref 형식', { client_ref: 'a b' }],
		['다른 owner_id 주입', { owner_id: '00000000-0000-4000-8000-0000000000cc' }],
		['다른 source_bot_id 주입', { source_bot_id: '00000000-0000-4000-8000-0000000000dd' }],
		['빈 note', { note: '   ' }],
		['NUL', { note: 'a\u0000b' }],
		['짝 없는 서로게이트', { result: { x: '\ud800' } }],
		['키의 NUL', { result: { ['a\u0000']: 1 } }],
		['깊이 6', { result: { a: { b: { c: { d: { e: { f: 1 } } } } } } }],
		['plan_version 0', { plan_version: 0 }]
	])('%s → VALIDATION', async (_n, over) => {
		const e = err(await (await harness()).call('record_goal_plan_check', check(over as Row)));
		expect(e.code).toBe('VALIDATION');
		expect(db.inserts).toHaveLength(0);
	});
	it('저장 크기 초과는 PAYLOAD_TOO_LARGE', async () => {
		const big = { a: 'x'.repeat(8200) };
		expect(
			err(await (await harness()).call('record_goal_plan_check', check({ result: big }))).code
		).toBe('PAYLOAD_TOO_LARGE');
		const huge = { a: 'x'.repeat(17_000) };
		expect(
			err(await (await harness()).call('record_goal_plan_check', check({ result: huge }))).code
		).toBe('PAYLOAD_TOO_LARGE');
		expect(db.inserts).toHaveLength(0);
	});
});

describe('record_goal_plan_check — 날짜 경계(G6 I-2)', () => {
	it('366일 전까지는 받는다', async () => {
		const r = ok(
			await (await harness()).call('record_goal_plan_check', check({ as_of: '2025-12-17' }))
		);
		expect(r.status).toBe('inserted');
	});
	it('KST 자정 경계: 15:00Z는 다음 날 KST 00:00 → 그날 as_of 허용, 14:59:59Z면 미래', async () => {
		goalPlansClock.now = () => Date.parse('2026-12-18T14:59:59Z');
		const early = err(
			await (await harness()).call('record_goal_plan_check', check({ as_of: '2026-12-19' }))
		);
		expect(early.code).toBe('VALIDATION');
		expect(JSON.stringify(early.errors)).toContain('future');
		goalPlansClock.now = () => Date.parse('2026-12-18T15:00:00Z');
		const r = ok(
			await (await harness()).call('record_goal_plan_check', check({ as_of: '2026-12-19' }))
		);
		expect(r.status).toBe('inserted');
	});
	it('계획 생성일(KST) 이전 날짜는 거절, 생성 당일(KST)은 허용', async () => {
		// 2026-12-17T15:30Z = 2026-12-18 00:30 KST
		db.plans = [plan({ created_at: '2026-12-17T15:30:00Z' })];
		const before = err(
			await (await harness()).call('record_goal_plan_check', check({ as_of: '2026-12-17' }))
		);
		expect(before.code).toBe('VALIDATION');
		expect(JSON.stringify(before.errors)).toContain('2026-12-18');
		expect(db.inserts).toHaveLength(0);
		const same = ok(await (await harness()).call('record_goal_plan_check', check()));
		expect(same.status).toBe('inserted');
	});
	it('설명에 note 바이트 비교(NFC/NFD) 안내가 있다', async () => {
		const { registerGoalPlanTools } = await import('./goalPlans');
		const descs: string[] = [];
		const server = {
			registerTool: (_n: string, c: { description: string }) => descs.push(c.description)
		} as unknown as McpServer;
		const ctx = createStubMcpContext({ scopes: ['read', 'goal_plans:check'], botClientId: BOT });
		registerGoalPlanTools({
			server,
			ctx,
			repo: null as never,
			recorder: createAuditRecorder({
				sink: createMemoryAuditSink(),
				waitUntil: createImmediateWaitUntil()
			}),
			metaBase: {}
		});
		expect(descs.join(' ')).toContain('NFC/NFD');
		expect(descs.join(' ')).toContain('366일');
	});
});
