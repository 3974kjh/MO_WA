/** t502 자산·현금흐름 웹 액션(시트 칸 저장·항목·가정값). 저장소는 mock. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HH_DEFAULT_SETTINGS } from '$lib/household/model';

const A1 = '11111111-1111-4111-8111-111111111111';
const ARCH = '33333333-3333-4333-8333-333333333333';
const F1 = '44444444-4444-4444-8444-444444444444';
const OTHER = '99999999-9999-4999-8999-999999999999';

const state = vi.hoisted(() => ({ missing: false }));
const repoMock = vi.hoisted(() => ({
	forUser: vi.fn((_sb: unknown, ownerId: string) => ({
		actor: { kind: 'user', ownerId, botClientId: null }
	})),
	listHouseholdRefs: vi.fn(async () =>
		state.missing
			? { data: null, error: null, missing: true }
			: {
					data: {
						accounts: new Map([
							['11111111-1111-4111-8111-111111111111', { kind: 'deposit', archived: false }],
							['33333333-3333-4333-8333-333333333333', { kind: 'cash', archived: true }]
						]),
						flows: new Map([['44444444-4444-4444-8444-444444444444', { archived: false }]])
					},
					error: null,
					missing: false
				}
	),
	upsertHouseholdCells: vi.fn(async (_r: unknown, _k: string, cells: unknown[]) => ({
		count: cells.length,
		error: null
	})),
	insertHouseholdAccount: vi.fn(async () => ({ data: { id: 'new' }, error: null }) as never),
	updateHouseholdAccount: vi.fn(async () => ({ data: { id: 'x' }, error: null }) as never),
	insertHouseholdFlow: vi.fn(async () => ({ data: { id: 'new' }, error: null }) as never),
	updateHouseholdFlow: vi.fn(async () => ({ data: { id: 'x' }, error: null }) as never),
	setHouseholdArchived: vi.fn(async () => ({ data: { id: 'x' }, error: null }) as never),
	getHouseholdSettings: vi.fn(async () => ({ data: null, error: null, missing: false }) as never),
	upsertHouseholdSettings: vi.fn(async () => ({ error: null }))
}));
vi.mock('$lib/server/repo', () => repoMock);

import {
	HH_NOT_READY,
	handleArchiveItem,
	handleSaveAccount,
	handleSaveCells,
	handleSaveFlow,
	handleSaveSettings
} from './householdActions';

const sb = {} as never;
const OWNER = 'owner-x';
function fd(obj: Record<string, string>) {
	const f = new FormData();
	for (const [k, v] of Object.entries(obj)) f.set(k, v);
	return f;
}
type Fail = {
	status: number;
	data: { ok: false; message: string; issues?: { field: string }[]; code?: string };
};
const isFail = (r: unknown): r is Fail => typeof r === 'object' && r != null && 'status' in r;

beforeEach(() => {
	state.missing = false;
	vi.clearAllMocks();
});

describe('saveCells (grid save)', () => {
	it('splits by table, last value wins, null clears; owner from session only', async () => {
		const cells = [
			{ kind: 'balance', id: A1, month: '2026-12', value: 5 },
			{ kind: 'balance', id: A1, month: '2026-12', value: 12_000_000 },
			{ kind: 'flow', id: F1, month: '2026-11', value: null }
		];
		const r = await handleSaveCells(sb, OWNER, fd({ cells: JSON.stringify(cells) }));
		expect(r).toEqual({ ok: true, saved: 2 });
		expect(repoMock.forUser).toHaveBeenCalledWith(sb, OWNER);
		expect(repoMock.upsertHouseholdCells.mock.calls.map((c) => [c[1], c[2]])).toEqual([
			['balance', [{ id: A1, month: '2026-12', value: 12_000_000 }]],
			['flow', [{ id: F1, month: '2026-11', value: null }]]
		]);
	});
	it('archived accounts can still get history cells', async () => {
		const r = await handleSaveCells(
			sb,
			OWNER,
			fd({ cells: JSON.stringify([{ kind: 'balance', id: ARCH, month: '2025-01', value: 1 }]) })
		);
		expect(r).toMatchObject({ ok: true });
	});
	it.each([
		['not json', '{oops'],
		['empty', '[]'],
		['negative', JSON.stringify([{ kind: 'balance', id: A1, month: '2026-12', value: -1 }])],
		['fraction', JSON.stringify([{ kind: 'balance', id: A1, month: '2026-12', value: 1.5 }])],
		['bad month', JSON.stringify([{ kind: 'balance', id: A1, month: '2026-00', value: 1 }])],
		[
			'extra field',
			JSON.stringify([{ kind: 'balance', id: A1, month: '2026-12', value: 1, owner_id: OTHER }])
		],
		['foreign id', JSON.stringify([{ kind: 'balance', id: OTHER, month: '2026-12', value: 1 }])],
		['kind mismatch', JSON.stringify([{ kind: 'flow', id: A1, month: '2026-12', value: 1 }])]
	])('rejects %s with 400 and writes nothing', async (_n, raw) => {
		const r = await handleSaveCells(sb, OWNER, fd({ cells: raw }));
		expect(isFail(r) && r.status).toBe(400);
		expect(repoMock.upsertHouseholdCells).not.toHaveBeenCalled();
	});
	it('tables missing → 503 NOT_READY', async () => {
		state.missing = true;
		const r = await handleSaveCells(
			sb,
			OWNER,
			fd({ cells: JSON.stringify([{ kind: 'balance', id: A1, month: '2026-12', value: 1 }]) })
		);
		expect(isFail(r) && r.status).toBe(503);
		expect(isFail(r) && r.data.message).toBe(HH_NOT_READY);
	});
	it('a DB error is mapped without leaking raw text', async () => {
		repoMock.upsertHouseholdCells.mockResolvedValueOnce({
			count: 0,
			error: { code: '23514', message: 'violates hh_secret_ck' } as never
		});
		const r = await handleSaveCells(
			sb,
			OWNER,
			fd({ cells: JSON.stringify([{ kind: 'balance', id: A1, month: '2026-12', value: 1 }]) })
		);
		expect(isFail(r)).toBe(true);
		expect(JSON.stringify(r)).not.toContain('hh_secret_ck');
	});
});

describe('saveAccount / saveFlow / archiveItem', () => {
	it('account: create with trimmed text, blank optional → null', async () => {
		const r = await handleSaveAccount(
			sb,
			OWNER,
			fd({
				kind: 'deposit',
				name: ' 정기예금 ',
				institution: '',
				annual_rate_pct: '3.2',
				maturity_month: '2027-06'
			})
		);
		expect(r).toEqual({ ok: true, id: 'new' });
		expect((repoMock.insertHouseholdAccount.mock.calls[0] as unknown[])[1]).toMatchObject({
			name: '정기예금',
			institution: null,
			annual_rate_pct: 3.2,
			maturity_month: '2027-06'
		});
	});
	it('account: unknown id and bad kind rejected', async () => {
		expect(
			isFail(await handleSaveAccount(sb, OWNER, fd({ id: OTHER, kind: 'deposit', name: 'x' })))
		).toBe(true);
		expect(isFail(await handleSaveAccount(sb, OWNER, fd({ kind: 'gold', name: 'x' })))).toBe(true);
		expect(repoMock.insertHouseholdAccount).not.toHaveBeenCalled();
		expect(repoMock.updateHouseholdAccount).not.toHaveBeenCalled();
	});
	it('flow: amount with commas; archived linked account refused', async () => {
		const base = {
			direction: 'fixed',
			category: '보험',
			name: '실비',
			amount: '120,000',
			start_month: '2026-12',
			grows: '0'
		};
		expect(await handleSaveFlow(sb, OWNER, fd(base))).toEqual({ ok: true, id: 'new' });
		expect((repoMock.insertHouseholdFlow.mock.calls[0] as unknown[])[1]).toMatchObject({
			amount: 120_000,
			grows: false,
			cycle: 'monthly',
			account_id: null
		});
		const r = await handleSaveFlow(sb, OWNER, fd({ ...base, account_id: ARCH }));
		expect(isFail(r) && r.data.issues?.[0].field).toBe('account_id');
	});
	it('archive: only own items; restore with archived=0', async () => {
		expect(
			await handleArchiveItem(sb, OWNER, fd({ table: 'flow', id: F1, archived: '1' }))
		).toMatchObject({ ok: true, archived: true });
		expect(
			await handleArchiveItem(sb, OWNER, fd({ table: 'account', id: ARCH, archived: '0' }))
		).toMatchObject({ ok: true, archived: false });
		expect(isFail(await handleArchiveItem(sb, OWNER, fd({ table: 'flow', id: OTHER })))).toBe(true);
		expect(isFail(await handleArchiveItem(sb, OWNER, fd({ table: 'positions', id: F1 })))).toBe(
			true
		);
	});
});

describe('saveSettings', () => {
	it('merges over defaults and returns the saved settings', async () => {
		const r = await handleSaveSettings(
			sb,
			OWNER,
			fd({ income_growth_pct: '4', projection_years: '20', include_stocks: '0' })
		);
		expect(r).toEqual({
			ok: true,
			settings: {
				...HH_DEFAULT_SETTINGS,
				income_growth_pct: 4,
				projection_years: 20,
				include_stocks: false
			}
		});
	});
	it('out of range → 400, nothing saved', async () => {
		const r = await handleSaveSettings(sb, OWNER, fd({ inflation_pct: '31' }));
		expect(isFail(r) && r.status).toBe(400);
		expect(repoMock.upsertHouseholdSettings).not.toHaveBeenCalled();
	});
});
