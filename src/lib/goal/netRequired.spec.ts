import { describe, expect, it } from 'vitest';
import { computeNet, TAX_RULES_2026, type CostInputs, type NetPlan } from './cost';
import { requiredCagr } from './math';
import { requiredGrossRate, requiredMonthlyNet } from './netRequired';

const COSTS: CostInputs = {
	buyFeeRate: 0.0025,
	sellFeeRate: 0.0025,
	fxSpreadRate: 0.01,
	fxPreferentialRate: 0.5,
	sellExchangeFeeRate: 0.00003,
	domesticTxTaxRate: 0
};
const base: Omit<NetPlan, 'grossAnnualRate'> = {
	start: 10_000_000,
	monthly: 1_000_000,
	months: 120,
	dividendYield: 0.015,
	assetClass: 'overseas_stock',
	dividendOrigin: 'us',
	sellYears: 1,
	otherRealizedByYear: [],
	otherFinancialIncomeAnnual: 0,
	costs: COSTS,
	rules: TAX_RULES_2026
};
const netAt = (plan: NetPlan) => {
	const r = computeNet(plan);
	if (r.status !== 'ok') throw new Error(r.status);
	return r.netEnd;
};

describe('requiredGrossRate: 세후·비용 후 목표에 닿는 세전 필요 수익률', () => {
	it('왕복: 구한 세전 수익률로 다시 계산하면 목표와 1원 안', () => {
		for (const target of [1.5e8, 2e8, 3e8]) {
			const r = requiredGrossRate({ plan: base, targetNet: target });
			expect(r.ok).toBe(true);
			if (r.ok)
				expect(Math.abs(netAt({ ...base, grossAnnualRate: r.rate }) - target)).toBeLessThan(1);
		}
	});
	it('비용·세금이 있으면 세전 필요 수익률이 비용 전 필요 수익률보다 높다', () => {
		const plain = requiredCagr({
			start: base.start,
			monthly: base.monthly,
			months: base.months,
			target: 2e8
		});
		const gross = requiredGrossRate({ plan: base, targetNet: 2e8 });
		expect(plain.ok && gross.ok).toBe(true);
		if (plain.ok && gross.ok) expect(gross.rate).toBeGreaterThan(plain.rate);
	});
	it('비용 0·배당 0·차익이 공제 안이면 비용 전 필요 수익률과 같다', () => {
		const zero = {
			...COSTS,
			buyFeeRate: 0,
			sellFeeRate: 0,
			fxSpreadRate: 0,
			sellExchangeFeeRate: 0
		};
		const p = { ...base, start: 1_000_000, monthly: 0, months: 12, dividendYield: 0, costs: zero };
		const g = requiredGrossRate({ plan: p, targetNet: 1_100_000 });
		expect(g.ok && g.rate).toBeCloseTo(0.1, 9);
	});
	it('목표가 커질수록 필요 수익률이 오른다', () => {
		let prev = -Infinity;
		for (const t of [1.5e8, 2e8, 3e8, 5e8]) {
			const g = requiredGrossRate({ plan: base, targetNet: t });
			expect(g.ok).toBe(true);
			if (g.ok) {
				expect(g.rate).toBeGreaterThan(prev);
				prev = g.rate;
			}
		}
	});
	it('이미 달성/닿을 수 없음/입력 부족/잘못된 입력', () => {
		const met = requiredGrossRate({ plan: base, targetNet: 50_000_000 });
		expect(met).toMatchObject({ ok: true, alreadyMet: true });
		expect(requiredGrossRate({ plan: base, targetNet: 1e22 })).toEqual({
			ok: false,
			reason: 'UNREACHABLE'
		});
		expect(
			requiredGrossRate({
				plan: { ...base, costs: { ...COSTS, buyFeeRate: null, fxSpreadRate: null } },
				targetNet: 2e8
			})
		).toEqual({
			ok: false,
			reason: 'MISSING_INPUTS',
			missing: ['buyFeeRate', 'fxSpreadRate']
		});
		expect(requiredGrossRate({ plan: { ...base, months: 0 }, targetNet: 2e8 })).toEqual({
			ok: false,
			reason: 'INVALID',
			field: 'months'
		});
		expect(requiredGrossRate({ plan: base, targetNet: 0 })).toMatchObject({
			ok: false,
			reason: 'INVALID'
		});
	});
});

describe('회귀(M-1): 다른 해외주식 이익이 있어도 이 계획의 세금만 빠진다', () => {
	const zero = {
		buyFeeRate: 0,
		sellFeeRate: 0,
		fxSpreadRate: 0,
		fxPreferentialRate: 0,
		sellExchangeFeeRate: 0,
		domesticTxTaxRate: null
	};
	const p = { ...base, start: 10_000_000, monthly: 0, months: 12, dividendYield: 0, costs: zero };
	it('세후 1,100만 목표: 다른 이익 없음 10.0%(차익 100만은 공제 안), 다른 이익 1천만 ≈ 12.8%(34.0%가 아님)', () => {
		const alone = requiredGrossRate({ plan: p, targetNet: 11_000_000 });
		expect(alone.ok && alone.rate).toBeCloseTo(0.1, 6);
		const withOther = requiredGrossRate({
			plan: { ...p, otherRealizedByYear: [10_000_000] },
			targetNet: 11_000_000
		});
		// 10M(1+r) − 0.22 × 10M r = 11M → r = 1M / 7.8M
		expect(withOther.ok && withOther.rate).toBeCloseTo(1 / 7.8, 6);
		expect(withOther.ok && withOther.rate).toBeLessThan(0.14);
	});
	it('왕복: 다른 이익이 있을 때도 구한 수익률로 다시 계산하면 목표와 1원 안', () => {
		const plan = { ...p, otherRealizedByYear: [10_000_000] };
		const g = requiredGrossRate({ plan, targetNet: 11_000_000 });
		expect(g.ok).toBe(true);
		if (g.ok)
			expect(Math.abs(netAt({ ...plan, grossAnnualRate: g.rate }) - 11_000_000)).toBeLessThan(1);
	});
	it('월 적립 역산도 같은 증분 규칙: 왕복 오차 < 1원', () => {
		const { monthly: _m, ...rest } = p;
		void _m;
		const plan = { ...rest, grossAnnualRate: 0.08, months: 60, otherRealizedByYear: [10_000_000] };
		const m = requiredMonthlyNet({ plan, targetNet: 90_000_000 });
		expect(m.ok && !m.alreadyMet).toBe(true);
		if (m.ok) expect(Math.abs(netAt({ ...plan, monthly: m.monthly }) - 90_000_000)).toBeLessThan(1);
	});
});

describe('requiredMonthlyNet: 세전 수익률을 가정할 때 필요한 월 적립액', () => {
	const noMonthly: Omit<NetPlan, 'monthly'> = { ...base, grossAnnualRate: 0.07 };
	delete (noMonthly as { monthly?: number }).monthly;
	it('왕복 오차 < 1원', () => {
		for (const t of [1.5e8, 2e8, 4e8]) {
			const m = requiredMonthlyNet({ plan: noMonthly, targetNet: t });
			expect(m.ok && !m.alreadyMet).toBe(true);
			if (m.ok) expect(Math.abs(netAt({ ...noMonthly, monthly: m.monthly }) - t)).toBeLessThan(1);
		}
	});
	it('비용·세금이 있어 비용 전 역산보다 더 많이 넣어야 한다', () => {
		const withCost = requiredMonthlyNet({ plan: noMonthly, targetNet: 2e8 });
		const free = requiredMonthlyNet({
			plan: {
				...noMonthly,
				dividendYield: 0,
				costs: { ...COSTS, buyFeeRate: 0, sellFeeRate: 0, fxSpreadRate: 0, sellExchangeFeeRate: 0 },
				rules: { ...TAX_RULES_2026, overseasCgtRate: 0 }
			},
			targetNet: 2e8
		});
		expect(withCost.ok && free.ok).toBe(true);
		if (withCost.ok && free.ok) expect(withCost.monthly).toBeGreaterThan(free.monthly);
	});
	it('이미 달성이면 0, 입력 부족·오류', () => {
		expect(requiredMonthlyNet({ plan: noMonthly, targetNet: 1_000_000 })).toEqual({
			ok: true,
			monthly: 0,
			alreadyMet: true
		});
		expect(
			requiredMonthlyNet({
				plan: { ...noMonthly, costs: { ...COSTS, sellFeeRate: null } },
				targetNet: 2e8
			})
		).toEqual({
			ok: false,
			reason: 'MISSING_INPUTS',
			missing: ['sellFeeRate']
		});
		expect(requiredMonthlyNet({ plan: { ...noMonthly, sellYears: 0 }, targetNet: 2e8 })).toEqual({
			ok: false,
			reason: 'INVALID',
			field: 'sellYears'
		});
		expect(requiredMonthlyNet({ plan: noMonthly, targetNet: -1 })).toMatchObject({
			ok: false,
			reason: 'INVALID'
		});
	});
});
