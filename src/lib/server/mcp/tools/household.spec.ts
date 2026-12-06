import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	HH_DEFAULT_SETTINGS,
	type HhAccount,
	type HhCell,
	type HhFlow,
	type HhSettings
} from '$lib/household/model';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import { assertToolScope, importAllUnlocksTool, isKnownScope } from '../scopes';
import { createStubMcpContext } from '../testing';
import type { AuditSink, McpToolResult } from '../types';
import { householdClock } from './household';

type Row = Record<string, unknown>;
const A1 = '11111111-1111-4111-8111-111111111111';
const LOAN = '22222222-2222-4222-8222-222222222222';
const ARCH = '33333333-3333-4333-8333-333333333333';
const F1 = '44444444-4444-4444-8444-444444444444';
const NEW_ID = '55555555-5555-4555-8555-555555555555';
const OTHER = '99999999-9999-4999-8999-999999999999';

const db = vi.hoisted(() => ({
	missing: false,
	accounts: [] as Row[],
	flows: [] as Row[],
	balances: [] as Row[],
	flowValues: [] as Row[],
	settings: null as Row | null,
	stock: 0 as number | null,
	writes: [] as Array<{ op: string; args: unknown[] }>,
	cellError: null as null | { code: string; message: string }
}));

vi.mock('$lib/server/repo', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/repo')>();
	const miss = { data: null, error: null, missing: true };
	return {
		...actual,
		listHouseholdRefs: async () =>
			db.missing
				? miss
				: {
						data: {
							accounts: new Map(
								db.accounts.map((a) => [a.id, { kind: a.kind, archived: a.archived }])
							),
							flows: new Map(db.flows.map((f) => [f.id, { archived: f.archived }]))
						},
						error: null,
						missing: false
					},
		loadHousehold: async (_r: unknown, range: Row) => {
			db.writes.push({ op: 'read', args: [range] });
			return db.missing
				? miss
				: {
						data: {
							accounts: db.accounts,
							flows: db.flows,
							settings: { ...HH_DEFAULT_SETTINGS, ...(db.settings ?? {}) },
							settingsSaved: db.settings != null,
							balances: db.balances,
							flowValues: db.flowValues,
							truncated: false
						},
						error: null,
						missing: false
					};
		},
		loadDashboardValuation: async () =>
			db.stock == null
				? { data: null, error: { message: 'x' } }
				: { data: { totalKrw: db.stock }, error: null },
		getHouseholdSettings: async () =>
			db.missing ? miss : { data: db.settings, error: null, missing: false },
		insertHouseholdAccount: async (...a: unknown[]) => {
			db.writes.push({ op: 'insertAccount', args: a.slice(1) });
			return { data: { id: NEW_ID }, error: null };
		},
		updateHouseholdAccount: async (...a: unknown[]) => {
			db.writes.push({ op: 'updateAccount', args: a.slice(1) });
			return { data: { id: a[1] }, error: null };
		},
		insertHouseholdFlow: async (...a: unknown[]) => {
			db.writes.push({ op: 'insertFlow', args: a.slice(1) });
			return { data: { id: NEW_ID }, error: null };
		},
		updateHouseholdFlow: async (...a: unknown[]) => {
			db.writes.push({ op: 'updateFlow', args: a.slice(1) });
			return { data: { id: a[1] }, error: null };
		},
		upsertHouseholdCells: async (...a: unknown[]) => {
			db.writes.push({ op: 'cells', args: a.slice(1) });
			return { error: db.cellError };
		},
		upsertHouseholdSettings: async (...a: unknown[]) => {
			db.writes.push({ op: 'settings', args: a.slice(1) });
			return { error: null };
		}
	};
});

type ToolCb = (args: unknown, extra?: unknown) => Promise<McpToolResult>;

async function harness(
	scopes: string[] = ['read', 'household:read', 'household:write'],
	sink?: AuditSink
) {
	const { registerHouseholdTools } = await import('./household');
	const ctx = createStubMcpContext({ scopes });
	const tools = new Map<string, ToolCb>();
	const server = {
		registerTool: (name: string, _c: unknown, cb: ToolCb) => tools.set(name, cb)
	} as unknown as McpServer;
	const s = sink ?? createMemoryAuditSink();
	const recorder = createAuditRecorder({ sink: s, waitUntil: createImmediateWaitUntil() });
	registerHouseholdTools({
		server,
		ctx,
		repo: { actor: { kind: 'bot', ownerId: ctx.ownerId!, botClientId: ctx.botClientId } } as never,
		recorder,
		metaBase: {}
	});
	return {
		tools,
		sink: s as AuditSink & { rows: Array<Record<string, unknown>> },
		async call(name: string, args: Row) {
			const cb = tools.get(name);
			if (!cb) throw new Error(`tool not registered: ${name}`);
			const res = await cb(args);
			await recorder.drain();
			return res;
		}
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
const writes = (op?: string) => db.writes.filter((w) => w.op !== 'read' && (!op || w.op === op));

const account = (id: string, kind: HhAccount['kind'], archived = false): HhAccount => ({
	id,
	kind,
	name: id.slice(0, 4),
	institution: null,
	annual_rate_pct: null,
	maturity_month: null,
	memo: null,
	sort_order: 0,
	archived
});
const flowRow = (over: Partial<HhFlow>): HhFlow => ({
	id: F1,
	direction: 'income',
	category: '급여',
	name: '월급',
	amount: 3_000_000,
	cycle: 'monthly',
	start_month: '2026-01',
	end_month: null,
	account_id: null,
	grows: true,
	memo: null,
	sort_order: 0,
	archived: false,
	...over
});

beforeEach(() => {
	db.missing = false;
	db.accounts = [
		account(A1, 'deposit'),
		account(LOAN, 'loan'),
		account(ARCH, 'cash', true)
	] as unknown as Row[];
	db.flows = [
		flowRow({}),
		flowRow({
			id: 'f-rent',
			direction: 'fixed',
			category: '주거',
			name: '월세',
			amount: 1_000_000,
			grows: false
		})
	] as unknown as Row[];
	db.balances = [
		{ id: A1, month: '2026-11', value: 20_000_000 },
		{ id: LOAN, month: '2026-11', value: 5_000_000 }
	] satisfies HhCell[] as unknown as Row[];
	db.flowValues = [
		{ id: F1, month: '2026-12', value: 3_200_000 }
	] satisfies HhCell[] as unknown as Row[];
	db.settings = null;
	db.stock = 10_000_000;
	db.writes = [];
	db.cellError = null;
	vi.spyOn(householdClock, 'now').mockReturnValue(Date.parse('2026-12-06T12:00:00+09:00'));
});
afterEach(() => vi.restoreAllMocks());

describe('household tools — scopes', () => {
	it('household:read / household:write are known scopes; each opens only its own tools', async () => {
		expect(isKnownScope('household:read')).toBe(true);
		expect(isKnownScope('household:write')).toBe(true);
		expect([...(await harness(['read'])).tools.keys()]).toEqual([]);
		expect([...(await harness(['household:read'])).tools.keys()].sort()).toEqual([
			'get_household_summary',
			'list_household'
		]);
		expect([...(await harness(['household:write'])).tools.keys()].sort()).toEqual([
			'record_household_values',
			'update_household_settings',
			'upsert_household_account',
			'upsert_household_flow'
		]);
	});
	it('import:all does not unlock household tools', () => {
		for (const t of ['list_household', 'record_household_values', 'upsert_household_flow']) {
			expect(importAllUnlocksTool(t)).toBe(false);
			expect(assertToolScope({ scopes: ['import:all'] }, t)?.structuredContent.code).toBe(
				'FORBIDDEN_SCOPE'
			);
		}
		expect(
			assertToolScope({ scopes: ['household:write'] }, 'list_household')?.structuredContent.code
		).toBe('FORBIDDEN_SCOPE');
	});
});

describe('read tools', () => {
	it('list_household defaults to last 11 → next 12 months and hides archived', async () => {
		const h = await harness();
		const r = ok(await h.call('list_household', {}));
		expect(r).toMatchObject({ from_month: '2026-01', to_month: '2027-12', settings_saved: false });
		expect((r.accounts as Row[]).map((a) => a.id)).toEqual([A1, LOAN]);
		expect(r.balances).toContainEqual({ account_id: A1, month: '2026-11', balance: 20_000_000 });
		expect(r.flow_values).toEqual([{ flow_id: F1, month: '2026-12', amount: 3_200_000 }]);
		const all = ok(await h.call('list_household', { include_archived: true }));
		expect((all.accounts as Row[]).length).toBe(3);
	});
	it('list_household rejects a reversed or too-long range', async () => {
		const h = await harness();
		expect(
			err(await h.call('list_household', { from_month: '2026-12', to_month: '2026-01' })).code
		).toBe('VALIDATION');
		expect(
			err(await h.call('list_household', { from_month: '2020-01', to_month: '2026-01' })).code
		).toBe('VALIDATION');
		expect(err(await h.call('list_household', { from_month: '2026-13' })).code).toBe('VALIDATION');
	});
	it('get_household_summary: totals with read-only stock, this month mixed, next month planned, labeled projection', async () => {
		const h = await harness(['household:read']);
		const r = ok(await h.call('get_household_summary', { projection_years: 3 }));
		expect(r.month).toBe('2026-12');
		expect(r.totals).toMatchObject({
			assets: 30_000_000,
			liabilities: 5_000_000,
			net: 25_000_000,
			stock_krw: 10_000_000
		});
		expect(r.this_month).toMatchObject({
			income: 3_200_000,
			fixed: 1_000_000,
			left: 2_200_000,
			entered_items: 1
		});
		expect(r.next_month).toMatchObject({
			month: '2027-01',
			income: 3_000_000,
			fixed: 1_000_000,
			left: 2_000_000
		});
		const proj = r.projection as { basis: string; years: Row[] };
		expect(proj.basis).toMatch(/assumption/);
		expect(proj.years).toHaveLength(4);
		expect(writes()).toHaveLength(0);
	});
	it('summary still answers when stock valuation fails (stock = null, noted)', async () => {
		db.stock = null;
		const h = await harness();
		const r = ok(await h.call('get_household_summary', {}));
		expect(r.totals).toMatchObject({
			stock_krw: null,
			assets: 20_000_000,
			stock_note: 'stock valuation unavailable'
		});
	});
	it('missing tables → INTERNAL storage error, nothing invented', async () => {
		db.missing = true;
		const h = await harness();
		const e = err(await h.call('list_household', {}));
		expect(e.code).toBe('INTERNAL');
		expect(e.errors[0].rule).toBe('R-HH-05');
	});
});

describe('upsert_household_account / flow', () => {
	it('creates an account (trimmed, no owner_id from the bot) with an intent audit row first', async () => {
		const h = await harness();
		const r = ok(
			await h.call('upsert_household_account', {
				kind: 'savings',
				name: '  청년적금 ',
				annual_rate_pct: 4.5,
				dry_run: false
			})
		);
		expect(r).toMatchObject({ status: 'created', id: NEW_ID });
		const w = writes('insertAccount')[0].args[0] as Row;
		expect(w).toMatchObject({
			kind: 'savings',
			name: '청년적금',
			annual_rate_pct: 4.5,
			institution: null
		});
		expect(w).not.toHaveProperty('owner_id');
		expect(h.sink.rows.map((x) => x.tool)).toEqual([
			'upsert_household_account:intent',
			'upsert_household_account'
		]);
		expect(h.sink.rows[1].affected_ids).toEqual([{ table: 'hh_accounts', id: NEW_ID }]);
	});
	it('dry_run writes nothing; unknown id → NOT_FOUND; owner_id in args is refused', async () => {
		const h = await harness();
		expect(
			ok(await h.call('upsert_household_account', { kind: 'cash', name: '지갑', dry_run: true }))
		).toMatchObject({
			dry_run: true,
			status: 'created'
		});
		expect(
			err(
				await h.call('upsert_household_account', {
					id: OTHER,
					kind: 'cash',
					name: 'x',
					dry_run: false
				})
			).code
		).toBe('NOT_FOUND');
		const e = err(
			await h.call('upsert_household_account', {
				kind: 'cash',
				name: 'x',
				dry_run: false,
				owner_id: OTHER
			})
		);
		expect(e.code).toBe('VALIDATION');
		expect(writes()).toHaveLength(0);
	});
	it('rejects markup, bad kind, negative amount, end before start', async () => {
		const h = await harness();
		expect(
			err(
				await h.call('upsert_household_account', { kind: 'cash', name: '<script>', dry_run: false })
			).code
		).toBe('VALIDATION');
		expect(
			err(await h.call('upsert_household_account', { kind: 'crypto', name: 'x', dry_run: false }))
				.code
		).toBe('VALIDATION');
		const base = {
			direction: 'fixed',
			category: '보험',
			name: '실비',
			start_month: '2026-12',
			dry_run: false
		};
		expect(err(await h.call('upsert_household_flow', { ...base, amount: -1 })).code).toBe(
			'VALIDATION'
		);
		expect(err(await h.call('upsert_household_flow', { ...base, amount: 1.5 })).code).toBe(
			'VALIDATION'
		);
		expect(
			err(await h.call('upsert_household_flow', { ...base, amount: 100, end_month: '2026-11' }))
				.code
		).toBe('VALIDATION');
		expect(writes()).toHaveLength(0);
	});
	it('flow: linked account must be an active account of this owner; update keeps the id', async () => {
		const h = await harness();
		const base = {
			direction: 'fixed',
			category: '대출',
			name: '주담대 상환',
			amount: 800_000,
			start_month: '2026-12',
			dry_run: false
		};
		expect(err(await h.call('upsert_household_flow', { ...base, account_id: OTHER })).code).toBe(
			'NOT_FOUND'
		);
		expect(err(await h.call('upsert_household_flow', { ...base, account_id: ARCH })).code).toBe(
			'NOT_FOUND'
		);
		ok(await h.call('upsert_household_flow', { ...base, account_id: LOAN }));
		expect(writes('insertFlow')[0].args[0]).toMatchObject({
			account_id: LOAN,
			cycle: 'monthly',
			grows: true
		});
		const u = ok(await h.call('upsert_household_flow', { ...base, id: F1, amount: 900_000 }));
		expect(u).toMatchObject({ status: 'updated', id: F1 });
		expect(writes('updateFlow')[0].args[0]).toBe(F1);
	});
});

describe('record_household_values (sheet cells)', () => {
	it('splits balance/flow cells, dedupes (last wins), allows null to clear', async () => {
		const h = await harness();
		const r = ok(
			await h.call('record_household_values', {
				dry_run: false,
				cells: [
					{ kind: 'balance', id: A1, month: '2026-12', value: 1 },
					{ kind: 'balance', id: A1, month: '2026-12', value: 21_000_000 },
					{ kind: 'flow', id: F1, month: '2026-11', value: null, note: ' 휴직 ' }
				]
			})
		);
		expect(r).toMatchObject({ balance_cells: 1, flow_cells: 1, cleared: 1 });
		const cells = writes('cells');
		expect(cells[0].args).toEqual([
			'balance',
			[{ id: A1, month: '2026-12', value: 21_000_000, note: null }]
		]);
		expect(cells[1].args).toEqual([
			'flow',
			[{ id: F1, month: '2026-11', value: null, note: '휴직' }]
		]);
		expect(h.sink.rows.map((x) => x.tool)).toEqual([
			'record_household_values:intent',
			'record_household_values'
		]);
	});
	it('unknown target, bad month, too many cells → nothing written', async () => {
		const h = await harness();
		const one = { kind: 'balance', id: A1, month: '2026-12', value: 1 };
		expect(
			err(
				await h.call('record_household_values', { dry_run: false, cells: [{ ...one, id: OTHER }] })
			).code
		).toBe('NOT_FOUND');
		expect(
			err(
				await h.call('record_household_values', {
					dry_run: false,
					cells: [{ ...one, kind: 'flow' }]
				})
			).code
		).toBe('NOT_FOUND');
		expect(
			err(
				await h.call('record_household_values', {
					dry_run: false,
					cells: [{ ...one, month: '2026-12-01' }]
				})
			).code
		).toBe('VALIDATION');
		expect(
			err(
				await h.call('record_household_values', {
					dry_run: false,
					cells: Array.from({ length: 401 }, () => one)
				})
			).code
		).toBe('VALIDATION');
		expect(writes()).toHaveLength(0);
	});
	it('an unmapped DB error is an error (redacted INTERNAL), never a silent success', async () => {
		db.cellError = { code: '23514', message: 'new row violates check constraint hh_secret_ck' };
		const h = await harness();
		const e = err(
			await h.call('record_household_values', {
				dry_run: false,
				cells: [{ kind: 'balance', id: A1, month: '2026-12', value: 5 }]
			})
		);
		expect(e.code).toBe('INTERNAL');
		expect(JSON.stringify(e)).not.toContain('hh_secret_ck');
	});
	it('pre-write audit failure ⇒ nothing written', async () => {
		const failing: AuditSink = {
			insert: async () => {
				throw new Error('audit down');
			}
		};
		const h = await harness(['household:write'], failing);
		const e = err(
			await h.call('record_household_values', {
				dry_run: false,
				cells: [{ kind: 'balance', id: A1, month: '2026-12', value: 5 }]
			})
		);
		expect(e.code).toBe('INTERNAL');
		expect(writes()).toHaveLength(0);
	});
});

describe('update_household_settings', () => {
	it('merges only the sent keys over saved/default values', async () => {
		db.settings = { ...HH_DEFAULT_SETTINGS, inflation_pct: 2.5 } satisfies HhSettings;
		const h = await harness();
		const r = ok(
			await h.call('update_household_settings', { income_growth_pct: 4.25, dry_run: false })
		);
		expect(r.settings).toMatchObject({
			income_growth_pct: 4.25,
			inflation_pct: 2.5,
			projection_years: 10
		});
		expect(writes('settings')).toHaveLength(1);
	});
	it('rejects out-of-range values and missing dry_run', async () => {
		const h = await harness();
		expect(
			err(await h.call('update_household_settings', { projection_years: 41, dry_run: false })).code
		).toBe('VALIDATION');
		expect(
			err(await h.call('update_household_settings', { surplus_save_pct: 120, dry_run: false })).code
		).toBe('VALIDATION');
		expect(err(await h.call('update_household_settings', { income_growth_pct: 3 })).code).toBe(
			'VALIDATION'
		);
		expect(err(await h.call('update_household_settings', { bogus: 1, dry_run: true })).code).toBe(
			'VALIDATION'
		);
		expect(writes()).toHaveLength(0);
	});
});
