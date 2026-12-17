/**
 * 비용·세금 모델 교차 확인: plans/goal-ref/ref.py(독립 파이썬 구현)의 출력과 computeNet이 같은지(G8 보고용 골든).
 * 값은 `python3 ref.py` 출력 그대로(2026-12-18).
 */
import { describe, expect, it } from 'vitest';
import { computeNet, TAX_RULES_2026, type CostInputs, type NetPlan } from './cost';

const ZERO: CostInputs = {
	buyFeeRate: 0,
	sellFeeRate: 0,
	fxSpreadRate: 0,
	fxPreferentialRate: 0,
	sellExchangeFeeRate: 0,
	domesticTxTaxRate: 0
};
const plan = (over: Partial<NetPlan> = {}, costs: Partial<CostInputs> = {}): NetPlan => ({
	start: 10_000_000,
	monthly: 0,
	months: 12,
	grossAnnualRate: 0.3,
	dividendYield: 0,
	assetClass: 'overseas_stock',
	dividendOrigin: 'us',
	sellYears: 1,
	otherRealizedByYear: [],
	otherFinancialIncomeAnnual: 0,
	costs: { ...ZERO, ...costs },
	rules: TAX_RULES_2026,
	...over
});
const run = (p: NetPlan) => {
	const r = computeNet(p);
	if (r.status !== 'ok') throw new Error(r.status);
	return { net: r.netEnd, cgt: r.cgtByYear.reduce((s, y) => s + y.tax, 0), gross: r.grossEnd };
};
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.01);

describe('computeNet ↔ ref.py 골든', () => {
	it('기본(30%, 비용 0): 세후 12,890,000 · 양도세 110,000', () => {
		const r = run(plan());
		near(r.net, 12890000.00000001);
		near(r.cgt, 110000.00000000287);
	});
	it('D1 배당 2%·미국 원천 15%', () => {
		near(run(plan({ grossAnnualRate: 0.07, dividendYield: 0.02 })).net, 10668286.157115806);
	});
	it('D2 적립·수수료·환전(우대 90%)·거래소 수수료', () => {
		const r = run(
			plan(
				{
					start: 5_000_000,
					monthly: 500_000,
					months: 36,
					grossAnnualRate: 0.08,
					dividendYield: 0.015
				},
				{
					buyFeeRate: 0.0025,
					sellFeeRate: 0.0025,
					fxSpreadRate: 0.01,
					fxPreferentialRate: 0.9,
					sellExchangeFeeRate: 0.00003
				}
			)
		);
		near(r.gross, 26481244.535172388);
		near(r.cgt, 36272.12996934241);
		near(r.net, 26149864.22724751);
	});
	it('K3 세 해에 나눠 팔기', () => {
		const r = run(plan({ grossAnnualRate: 1, sellYears: 3 }));
		near(r.cgt, 550000.0000000026);
		near(r.net, 19450000.000000007);
	});
	it('other 같은 해 다른 손실 −100만', () => {
		near(run(plan({ otherRealizedByYear: [-1_000_000] })).net, 13000000.000000013);
	});
	it('M1 같은 해 다른 손익에 따른 증분 양도세', () => {
		for (const [o, t] of [
			[10_000_000, 660000],
			[1_000_000, 330000],
			[-9_000_000, 0],
			[2_000_000, 550000]
		] as const)
			near(run(plan({ otherRealizedByYear: [o] })).cgt, t);
	});
	it('DOM 국내: 증권거래세 0.18%·배당 15.4%(ref.py 기본 w=0.15라 w=0.154로 돌린 값)', () => {
		const r = run(
			plan(
				{
					monthly: 200_000,
					months: 24,
					grossAnnualRate: 0.06,
					dividendYield: 0.02,
					assetClass: 'domestic_stock',
					dividendOrigin: null
				},
				{ buyFeeRate: 0.00015, sellFeeRate: 0.00015, domesticTxTaxRate: 0.0018 }
			)
		);
		near(r.gross, 16314529.676919341);
		near(r.cgt, 0);
		near(r.net, 16197072.87108704);
	});
	it('zero / K2', () => {
		near(run(plan({ grossAnnualRate: 0, otherRealizedByYear: [10_000_000] })).net, 10000000);
		near(
			run(plan({ grossAnnualRate: 1, sellYears: 2, otherRealizedByYear: [0, 5_000_000] })).cgt,
			1650000
		);
	});
});
