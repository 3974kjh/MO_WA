import { describe, expect, it } from 'vitest';
import {
	assetHistory,
	cellMap,
	completeHistory,
	latestBalances,
	monthCash,
	plannedAmount,
	project,
	stockMonthly,
	totals
} from './calc';
import {
	HH_DEFAULT_SETTINGS,
	addMonths,
	kstMonth,
	monthRange,
	parseWon,
	wonShort,
	type HhAccount,
	type HhFlow,
	type HhSettings
} from './model';

const acc = (over: Partial<HhAccount> & Pick<HhAccount, 'id' | 'kind'>): HhAccount => ({
	name: over.id,
	institution: null,
	annual_rate_pct: null,
	maturity_month: null,
	memo: null,
	sort_order: 0,
	archived: false,
	...over
});
const flow = (over: Partial<HhFlow> & Pick<HhFlow, 'id' | 'direction' | 'amount'>): HhFlow => ({
	category: '기타',
	name: over.id,
	cycle: 'monthly',
	start_month: '2026-01',
	end_month: null,
	account_id: null,
	grows: false,
	memo: null,
	sort_order: 0,
	archived: false,
	...over
});
const zero: HhSettings = {
	...HH_DEFAULT_SETTINGS,
	income_growth_pct: 0,
	inflation_pct: 0,
	invest_return_pct: 0,
	deposit_rate_pct: 0,
	savings_rate_pct: 0,
	insurance_rate_pct: 0,
	pension_rate_pct: 0,
	cash_rate_pct: 0,
	real_estate_rate_pct: 0,
	other_rate_pct: 0,
	loan_rate_pct: 0
};

describe('model helpers', () => {
	it('parseWon reads commas, 만/억/천 and 원; empty clears; junk is NaN', () => {
		expect(parseWon('1,200,000')).toBe(1_200_000);
		expect(parseWon('120만')).toBe(1_200_000);
		expect(parseWon('1억 2000만')).toBe(120_000_000);
		expect(parseWon('3.5만원')).toBe(35_000);
		expect(parseWon('2천')).toBe(2_000);
		expect(parseWon('  ')).toBeNull();
		expect(parseWon('-5')).toBeNaN();
		expect(parseWon('abc')).toBeNaN();
		expect(parseWon('10만x')).toBeNaN();
		expect(parseWon('9999999999999999')).toBeNaN();
	});
	it('month math and KST month', () => {
		expect(addMonths('2026-11', 3)).toBe('2027-02');
		expect(addMonths('2026-01', -1)).toBe('2025-12');
		expect(monthRange('2026-11', '2027-01')).toEqual(['2026-11', '2026-12', '2027-01']);
		// 2026-11-30T16:00Z = 2026-12-01 01:00 KST
		expect(kstMonth(Date.parse('2026-11-30T16:00:00Z'))).toBe('2026-12');
	});
	it('wonShort', () => {
		expect(wonShort(123_456_789)).toBe('1.23억');
		expect(wonShort(3_500_000)).toBe('350만');
		expect(wonShort(-20_000)).toBe('\u22122만');
	});
});

describe('plannedAmount / monthCash', () => {
	const flows = [
		flow({ id: 'sal', direction: 'income', amount: 4_000_000 }),
		flow({
			id: 'bonus',
			direction: 'income',
			amount: 6_000_000,
			cycle: 'yearly',
			start_month: '2026-12'
		}),
		flow({ id: 'rent', direction: 'fixed', amount: 1_000_000, end_month: '2026-12' }),
		flow({
			id: 'trip',
			direction: 'variable',
			amount: 900_000,
			cycle: 'once',
			start_month: '2027-01'
		}),
		flow({ id: 'sav', direction: 'saving', amount: 500_000 }),
		flow({ id: 'old', direction: 'fixed', amount: 77, archived: true })
	];
	it('respects cycle, start/end and archive', () => {
		expect(plannedAmount(flows[1], '2027-12')).toBe(6_000_000);
		expect(plannedAmount(flows[1], '2027-11')).toBe(0);
		expect(plannedAmount(flows[2], '2027-01')).toBe(0);
		expect(plannedAmount(flows[3], '2027-01')).toBe(900_000);
		expect(plannedAmount(flows[3], '2027-02')).toBe(0);
		expect(plannedAmount(flows[5], '2026-12')).toBe(0);
		expect(plannedAmount(flows[0], '2025-12')).toBe(0);
	});
	it('plan / mixed / actual modes', () => {
		const vals = cellMap([{ id: 'sal', month: '2026-12', value: 4_200_000 }]);
		const plan = monthCash(flows, vals, '2026-12', 'plan');
		expect(plan).toMatchObject({
			income: 10_000_000,
			fixed: 1_000_000,
			saving: 500_000,
			left: 8_500_000,
			actual: 0
		});
		const mixed = monthCash(flows, vals, '2026-12', 'mixed');
		expect(mixed.income).toBe(10_200_000);
		expect(mixed.actual).toBe(1);
		const actual = monthCash(flows, vals, '2026-12', 'actual');
		expect(actual).toMatchObject({ income: 4_200_000, fixed: 0, saving: 0, actual: 1, planned: 0 });
	});
	it('an entered 0 counts as actual (not replaced by plan)', () => {
		const vals = cellMap([{ id: 'rent', month: '2026-12', value: 0 }]);
		expect(monthCash(flows, vals, '2026-12', 'mixed').fixed).toBe(0);
	});
});

describe('balances, totals, history (entered values only)', () => {
	const accounts = [
		acc({ id: 'dep', kind: 'deposit' }),
		acc({ id: 'loan', kind: 'loan' }),
		acc({ id: 'ins', kind: 'insurance' }),
		acc({ id: 'gone', kind: 'cash', archived: true })
	];
	const bal = cellMap([
		{ id: 'dep', month: '2026-10', value: 10_000_000 },
		{ id: 'dep', month: '2026-12', value: 12_000_000 },
		{ id: 'loan', month: '2026-11', value: 50_000_000 },
		{ id: 'gone', month: '2026-10', value: 3_000_000 }
	]);
	it('latestBalances picks last entered month up to the cutoff', () => {
		const l = latestBalances(accounts, bal, '2026-11');
		expect(l.get('dep')).toEqual({ value: 10_000_000, month: '2026-10' });
		expect(l.get('ins')).toBeUndefined();
	});
	it('totals: loans are liabilities, archived skipped, missing counted, stock added', () => {
		const t = totals(accounts, latestBalances(accounts, bal, '2026-12'), 30_000_000);
		expect(t).toMatchObject({
			assets: 42_000_000,
			liabilities: 50_000_000,
			net: -8_000_000,
			missing: 1,
			oldest: '2026-11'
		});
		expect(t.byKind).toMatchObject({ deposit: 12_000_000, loan: 50_000_000, stock: 30_000_000 });
	});
	it('assetHistory never carries a value forward into an empty month', () => {
		const h = assetHistory(accounts, bal, new Map([['2026-11', 1_000_000]]));
		expect(h.map((p) => p.month)).toEqual(['2026-10', '2026-11', '2026-12']);
		const nov = h[1];
		// dep has no Nov cell → not added; loan entered; stock added
		expect(nov).toMatchObject({ assets: 1_000_000, liabilities: 50_000_000 });
		// archived 'gone' (last cell Oct) is not expected after Oct; Nov misses dep, Dec misses loan+stock
		expect(nov).toMatchObject({ entered: 2, known: 3 });
		expect(completeHistory(h).map((p) => p.month)).toEqual(['2026-10']);
		expect(h[2]).toMatchObject({ entered: 1, known: 3 });
		// once every expected account is entered, the month counts again
		const full = cellMap([
			...[...bal].flatMap(([id, row]) => [...row].map(([month, value]) => ({ id, month, value }))),
			{ id: 'dep', month: '2026-11', value: 11_000_000 }
		]);
		expect(
			completeHistory(assetHistory(accounts, full, new Map([['2026-11', 1]]))).map((p) => p.month)
		).toEqual(['2026-10', '2026-11']);
		expect(h[0].assets).toBe(13_000_000); // dep + archived cash (history keeps archived)
		const noArch = assetHistory(accounts, bal, new Map(), { includeArchived: false });
		expect(noArch[0].assets).toBe(10_000_000);
	});
	it('stockMonthly keeps the last snapshot of each month', () => {
		const m = stockMonthly([
			{ as_of: '2026-11-03', total: 1 },
			{ as_of: '2026-11-28', total: 3 },
			{ as_of: '2026-11-10', total: 2 },
			{ as_of: '2026-12-01', total: 9 }
		]);
		expect([...m]).toEqual([
			['2026-11', 3],
			['2026-12', 9]
		]);
	});
});

describe('project (assumption-based projection)', () => {
	it('zero rates: net grows by exactly the monthly surplus', () => {
		const accounts = [acc({ id: 'dep', kind: 'deposit' })];
		const latest = new Map([['dep', { value: 1_000_000, month: '2026-12' }]]);
		const flows = [
			flow({ id: 'sal', direction: 'income', amount: 3_000_000 }),
			flow({ id: 'rent', direction: 'fixed', amount: 1_000_000 })
		];
		const p = project({
			accounts,
			flows,
			latest,
			stockKrw: null,
			settings: { ...zero, projection_years: 2 },
			start: '2026-12'
		});
		expect(p).toHaveLength(3);
		expect(p[0]).toMatchObject({ year: 0, month: '2026-12', net: 1_000_000 });
		expect(p[1]).toMatchObject({
			year: 1,
			month: '2027-12',
			net: 25_000_000,
			income: 36_000_000,
			spend: 12_000_000,
			saved: 24_000_000
		});
		expect(p[2].net).toBe(49_000_000);
		expect(p[2].realNet).toBe(49_000_000);
	});
	it('surplus_save_pct=0 keeps surplus out; a deficit still drains', () => {
		const flows = [
			flow({ id: 'sal', direction: 'income', amount: 100 }),
			flow({ id: 'x', direction: 'variable', amount: 300 })
		];
		const p = project({
			accounts: [],
			flows,
			latest: new Map(),
			stockKrw: null,
			settings: { ...zero, surplus_save_pct: 0, projection_years: 1 },
			start: '2026-12'
		});
		expect(p[1].net).toBe(-2400);
		expect(p[1].liabilities).toBe(2400);
	});
	it('income growth applies from the second year; inflation only on grows=true expenses', () => {
		const flows = [
			flow({ id: 'sal', direction: 'income', amount: 1000, grows: true }),
			flow({ id: 'fix', direction: 'fixed', amount: 100, grows: false }),
			flow({ id: 'food', direction: 'variable', amount: 100, grows: true })
		];
		const s = { ...zero, income_growth_pct: 10, inflation_pct: 50, projection_years: 2 };
		const p = project({
			accounts: [],
			flows,
			latest: new Map(),
			stockKrw: null,
			settings: s,
			start: '2026-12'
		});
		expect(p[1].income).toBe(12_000);
		expect(p[2].income).toBe(13_200);
		expect(p[1].spend).toBe(2_400);
		expect(p[2].spend).toBe(1_200 + 1_800);
		// real net deflates by inflation^year
		expect(p[1].realNet).toBe(Math.round(p[1].net / 1.5));
	});
	it('saving goes to the linked account; loan-linked fixed repayment shrinks the loan (never below 0)', () => {
		const accounts = [acc({ id: 'sav', kind: 'savings' }), acc({ id: 'loan', kind: 'loan' })];
		const latest = new Map([['loan', { value: 1000, month: '2026-12' }]]);
		const flows = [
			flow({ id: 'in', direction: 'income', amount: 500 }),
			flow({ id: 's', direction: 'saving', amount: 200, account_id: 'sav' }),
			flow({ id: 'repay', direction: 'fixed', amount: 300, account_id: 'loan' })
		];
		const p = project({
			accounts,
			flows,
			latest,
			stockKrw: null,
			settings: { ...zero, surplus_save_pct: 0, projection_years: 1 },
			start: '2026-12'
		});
		expect(p[1].liabilities).toBe(0);
		expect(p[1].assets).toBe(2400);
	});
	it('compounds account rate monthly (annual rate exact after 12 months) and stocks only when included', () => {
		const accounts = [acc({ id: 'dep', kind: 'deposit', annual_rate_pct: 12 })];
		const latest = new Map([['dep', { value: 1_000_000, month: '2026-12' }]]);
		const s = { ...zero, invest_return_pct: 10, projection_years: 1 };
		const p = project({
			accounts,
			flows: [],
			latest,
			stockKrw: 1_000_000,
			settings: s,
			start: '2026-12'
		});
		expect(p[1].assets).toBe(1_120_000 + 1_100_000);
		const q = project({
			accounts,
			flows: [],
			latest,
			stockKrw: 1_000_000,
			settings: { ...s, include_stocks: false },
			start: '2026-12'
		});
		expect(q[1].assets).toBe(1_120_000);
	});
	it('ignores archived accounts/flows and clamps years', () => {
		const p = project({
			accounts: [acc({ id: 'a', kind: 'cash', archived: true })],
			flows: [flow({ id: 'f', direction: 'income', amount: 5, archived: true })],
			latest: new Map([['a', { value: 99, month: '2026-12' }]]),
			stockKrw: null,
			settings: { ...zero, projection_years: 99 },
			start: '2026-12'
		});
		expect(p).toHaveLength(41);
		expect(p.every((x) => x.net === 0)).toBe(true);
	});
});
