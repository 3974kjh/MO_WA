import { describe, expect, it } from 'vitest';
import {
	computeNet,
	missingCostInputs,
	requiredCostFields,
	TAX_RULES_2026,
	type CostInputs,
	type NetPlan,
	type NetResult
} from './cost';
import { futureValue, requiredCagr } from './math';

const ZERO: CostInputs = {
	buyFeeRate: 0,
	sellFeeRate: 0,
	fxSpreadRate: 0,
	fxPreferentialRate: 0,
	sellExchangeFeeRate: 0,
	domesticTxTaxRate: 0
};

function plan(over: Partial<NetPlan> = {}, costs: Partial<CostInputs> = {}): NetPlan {
	return {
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
	};
}

function ok(r: NetResult) {
	if (r.status !== 'ok') throw new Error('expected ok, got ' + r.status);
	return r;
}
const row = (r: ReturnType<typeof ok>, key: string) =>
	r.waterfall.find((w) => w.key === key)!.amount;

describe('세법 설정(사용자 확정 2026-12-18)', () => {
	it('해외 양도세 22%·공제 250만원, 배당 15%, 종합과세 기준 2천만원', () => {
		expect(TAX_RULES_2026).toEqual({
			taxYear: 2026,
			overseasCgtRate: 0.22,
			overseasCgtDeduction: 2_500_000,
			dividendWithholdingRate: 0.15,
			domesticDividendRate: 0.154,
			financialIncomeThreshold: 20_000_000
		});
	});
});

describe('해외주식: 양도세만(손으로 푼 원화 순수익 예제)', () => {
	it('1천만원 → +30%: 양도차익 300만 − 공제 250만 = 50만 × 22% = 11만원', () => {
		const r = ok(computeNet(plan()));
		expect(r.grossEnd).toBeCloseTo(13_000_000, 4);
		expect(r.cgtByYear).toHaveLength(1);
		expect(r.cgtByYear[0].gain).toBeCloseTo(3_000_000, 4);
		expect(r.cgtByYear[0].taxable).toBeCloseTo(500_000, 4);
		expect(row(r, 'cgt')).toBeCloseTo(-110_000, 4);
		expect(r.netEnd).toBeCloseTo(12_890_000, 4);
		expect(r.netProfit).toBeCloseTo(2_890_000, 4);
		expect(r.rulesLabel).toBe('기준: 2026년 세법(사용자 확인)');
	});
	it('매수·매도 수수료 0.1%: 수수료는 필요경비라 양도차익에서 빠진다', () => {
		const r = ok(computeNet(plan({}, { buyFeeRate: 0.001, sellFeeRate: 0.001 })));
		// 낸 돈 1천만 → 주식 9,990,000 → 평가 12,987,000. 차익 = 12,987,000 − 9,990,000 − 매수 10,000 − 매도 12,987 = 2,974,013
		expect(r.cgtByYear[0].gain).toBeCloseTo(2_974_013, 3);
		expect(r.cgtByYear[0].tax).toBeCloseTo(104_282.86, 2);
		expect(row(r, 'buy_fee')).toBeCloseTo(-13_000, 3); // 세전 1,300만 − 수수료 뗀 평가 12,987,000
		expect(r.netEnd).toBeCloseTo(12_987_000 - 12_987 - 104_282.86, 2);
	});
	it('환전 스프레드 1% · 우대 50% = 편도 0.5%: 수익 0%라도 매수·매도에서 비용', () => {
		const r = ok(
			computeNet(plan({ grossAnnualRate: 0 }, { fxSpreadRate: 0.01, fxPreferentialRate: 0.5 }))
		);
		expect(row(r, 'buy_fx')).toBeCloseTo(-50_000, 6);
		expect(row(r, 'sell_fx')).toBeCloseTo(-49_750, 6);
		expect(r.cgtByYear[0].tax).toBe(0); // 손실 해 → 양도세 0(환전수수료는 필요경비가 아니지만 이익이 없다)
		expect(r.netEnd).toBeCloseTo(9_900_250, 6);
	});
	it('우대율 100%면 환전 비용 0, 매도 거래소 비용은 매도 금액 비율', () => {
		const r = ok(
			computeNet(
				plan(
					{ grossAnnualRate: 0 },
					{ fxSpreadRate: 0.01, fxPreferentialRate: 1, sellExchangeFeeRate: 0.0000278 }
				)
			)
		);
		expect(row(r, 'buy_fx')).toBeCloseTo(0, 9);
		expect(row(r, 'sell_exchange')).toBeCloseTo(-10_000_000 * 0.0000278, 6);
	});
	it('공제 경계: 차익 정확히 250만원이면 세금 0, 1천원 넘으면 그 22%', () => {
		const at = ok(computeNet(plan({ grossAnnualRate: 0.25 })));
		expect(at.cgtByYear[0].tax).toBeCloseTo(0, 6);
		const over = ok(computeNet(plan({ grossAnnualRate: 0.2501 })));
		expect(over.cgtByYear[0].tax).toBeCloseTo(220, 3);
		const under = ok(computeNet(plan({ grossAnnualRate: 0.2499 })));
		expect(under.cgtByYear[0].tax).toBe(0);
	});
	it('손실이면 세금 0이고 이월·환급 없음', () => {
		const r = ok(computeNet(plan({ grossAnnualRate: -0.2 })));
		expect(r.cgtByYear[0].gain).toBeCloseTo(-2_000_000, 4);
		expect(r.cgtByYear[0].tax).toBe(0);
		expect(r.netEnd).toBeCloseTo(8_000_000, 4);
	});
	it('같은 해 다른 해외 실현손익은 통산(손실은 차익을 줄이고, 이익은 늘린다)', () => {
		const loss = ok(computeNet(plan({ otherRealizedByYear: [-1_000_000] }))); // 300만 − 100만 = 200만 < 250만
		expect(loss.cgtByYear[0].tax).toBe(0);
		expect(loss.netEnd).toBeCloseTo(13_000_000, 4);
		const gain = ok(computeNet(plan({ otherRealizedByYear: [2_000_000] }))); // 500만 − 250만 = 250만 × 22% = 55만
		expect(gain.cgtByYear[0].taxable).toBeCloseTo(2_500_000, 4);
		expect(gain.cgtByYear[0].tax).toBeCloseTo(550_000, 4);
	});
	it('회귀(M-1): 이 계획 차익이 0이고 다른 이익이 1천만이면 이 계획의 세금은 0 — 세후 금액이 그대로', () => {
		const r = ok(computeNet(plan({ grossAnnualRate: 0, otherRealizedByYear: [10_000_000] })));
		expect(r.cgtByYear[0].gain).toBeCloseTo(0, 6);
		expect(r.cgtByYear[0].tax).toBeCloseTo(0, 6);
		expect(r.netEnd).toBeCloseTo(10_000_000, 4);
		expect(row(r, 'cgt')).toBeCloseTo(0, 6);
	});
	it('회귀(M-1): 다른 이익이 공제를 이미 다 썼으면 이 계획 차익 전체가 22%(증분)', () => {
		const alone = ok(computeNet(plan({ grossAnnualRate: 0.3 })));
		const withOther = ok(
			computeNet(plan({ grossAnnualRate: 0.3, otherRealizedByYear: [10_000_000] }))
		);
		expect(alone.cgtByYear[0].tax).toBeCloseTo(110_000, 3);
		expect(withOther.cgtByYear[0].tax).toBeCloseTo(660_000, 3); // 300만 × 22%
		expect(withOther.cgtByYear[0].taxable).toBeCloseTo(3_000_000, 3);
		expect(withOther.netEnd).toBeCloseTo(13_000_000 - 660_000, 3);
	});
	it('회귀(M-1): 다른 손익이 공제를 일부만 썼을 때(100만 이익) — 남은 공제 150만만 이 계획이 쓴다', () => {
		const r = ok(computeNet(plan({ grossAnnualRate: 0.3, otherRealizedByYear: [1_000_000] })));
		// 전체 (300만+100만−250만)×22% = 33만, 다른 이익만 (100만−250만 → 0) = 0 → 증분 33만
		expect(r.cgtByYear[0].tax).toBeCloseTo(330_000, 3);
	});
	it('회귀(M-1): 다른 손실이 있으면 이 계획 차익이 손실을 먼저 메운다(증분 세금 ≥ 0)', () => {
		const r = ok(computeNet(plan({ grossAnnualRate: 0.3, otherRealizedByYear: [-9_000_000] })));
		expect(r.cgtByYear[0].tax).toBe(0);
		const r2 = ok(computeNet(plan({ grossAnnualRate: 0.3, otherRealizedByYear: [-1_000_000] })));
		expect(r2.cgtByYear[0].tax).toBe(0); // 300만 − 100만 = 200만 < 250만
	});
	it('L-D1: 이 계획이 손실이고 같은 해 다른 이익이 있으면 증분 세금은 음수(통산 효과) — 0으로 막지 않는다', () => {
		// 차익 −200만(연 −20%), 다른 이익 1천만: 전체 (−200만+1천만−250만)×22% = 121만 − 다른 이익만 (1천만−250만)×22% = 165만 → −44만
		const r = ok(computeNet(plan({ grossAnnualRate: -0.2, otherRealizedByYear: [10_000_000] })));
		expect(r.cgtByYear[0].gain).toBeCloseTo(-2_000_000, 3);
		expect(r.cgtByYear[0].tax).toBeCloseTo(-440_000, 3);
		const row = r.waterfall.find((w) => w.key === 'cgt')!;
		expect(row.label).toBe('해외주식 양도세(통산 효과 포함)');
		expect(row.amount).toBeCloseTo(440_000, 3);
		expect(r.netEnd).toBeCloseTo(8_000_000 + 440_000, 3);
		// 행 합계는 그대로 세후와 같다
		const sum = r.waterfall.filter((w) => w.key !== 'net_end').reduce((s, w) => s + w.amount, 0);
		expect(sum).toBeCloseTo(r.netEnd, 3);
		// 다른 이익이 없으면 손실은 세금 0(음수 아님)
		const alone = ok(computeNet(plan({ grossAnnualRate: -0.2 })));
		expect(alone.cgtByYear[0].tax).toBe(0);
	});
	it('이 계획이 이익이면 증분 세금은 0 이상이고 다른 이익이 늘수록 (포화될 때까지) 늘기만 한다', () => {
		let prev = -1;
		for (const o of [-5_000_000, 0, 1_000_000, 2_500_000, 4_000_000, 10_000_000, 50_000_000]) {
			const r = ok(computeNet(plan({ grossAnnualRate: 0.3, otherRealizedByYear: [o] })));
			expect(r.cgtByYear[0].tax).toBeGreaterThanOrEqual(0);
			expect(r.cgtByYear[0].tax).toBeGreaterThanOrEqual(prev - 1e-6);
			prev = r.cgtByYear[0].tax;
		}
	});
	it('나눠 팔면 공제가 매년: 3년이면 차익 1000만/3 = 333만 − 250만을 3번', () => {
		const one = ok(computeNet(plan({ grossAnnualRate: 1 })));
		expect(one.cgtByYear[0].tax).toBeCloseTo(1_650_000, 3); // (1천만 − 250만) × 22%
		const three = ok(computeNet(plan({ grossAnnualRate: 1, sellYears: 3 })));
		expect(three.cgtByYear.map((y) => y.year)).toEqual([1, 2, 3]);
		expect(three.cgtByYear.reduce((s, y) => s + y.tax, 0)).toBeCloseTo(550_000, 3);
		expect(three.netEnd - one.netEnd).toBeCloseTo(1_100_000, 3);
	});
	it('매년 다른 해의 실현손익도 해당 해에 적용', () => {
		const r = ok(
			computeNet(plan({ grossAnnualRate: 1, sellYears: 2, otherRealizedByYear: [0, 5_000_000] }))
		);
		// 해마다 차익 500만. 1년차(다른 손익 0): (500만−250만)×22% = 55만.
		// 2년차(다른 이익 500만): 전체 (1,000만−250만)×22% = 165만 − 다른 이익만의 세금 (500만−250만)×22% = 55만 = 증분 110만
		expect(r.cgtByYear[0].tax).toBeCloseTo(550_000, 3);
		expect(r.cgtByYear[1].tax).toBeCloseTo(1_100_000, 3);
		expect(r.cgtByYear[1].taxable).toBeCloseTo(5_000_000, 3);
	});
});

describe('배당: 원천징수 후 재투자(취득가액에 더함)', () => {
	it('연 7%(배당 2%), 15% 원천징수 — 독립 계산(파이썬)과 대조', () => {
		const r = ok(computeNet(plan({ grossAnnualRate: 0.07, dividendYield: 0.02 })));
		expect(r.grossEnd).toBeCloseTo(10_700_000, 4);
		expect(r.dividendWithholdingTotal).toBeCloseTo(30_750.79484399073, 4);
		expect(r.annualDividendGrossMax).toBeCloseTo(205_005.29895993823, 4);
		expect(r.netEnd).toBeCloseTo(10_668_286.157115806, 4);
		expect(row(r, 'dividend_tax')).toBeCloseTo(-(10_700_000 - 10_668_286.157115806), 4);
		expect(r.cgtByYear[0].gain).toBeCloseTo(10_668_286.157115806 - 10_174_254.504115947, 4); // 재투자 배당은 취득가액
	});
	it('배당이 없으면 원천징수 0', () => {
		const r = ok(computeNet(plan()));
		expect(r.dividendWithholdingTotal).toBe(0);
		expect(row(r, 'dividend_tax')).toBeCloseTo(0, 9);
	});
	it('원천징수율을 올리면 손에 남는 돈이 줄어든다', () => {
		const a = ok(computeNet(plan({ grossAnnualRate: 0.07, dividendYield: 0.03 })));
		const b = ok(
			computeNet(
				plan({
					grossAnnualRate: 0.07,
					dividendYield: 0.03,
					rules: { ...TAX_RULES_2026, dividendWithholdingRate: 0.3 }
				})
			)
		);
		expect(b.netEnd).toBeLessThan(a.netEnd);
	});
	it('금융소득 2천만원 초과 가능성은 경고만(계산에 넣지 않음) — 다른 금융소득 합산', () => {
		const small = ok(computeNet(plan({ grossAnnualRate: 0.07, dividendYield: 0.02 })));
		expect(small.comprehensiveTaxRisk).toBe(false);
		const big = ok(
			computeNet(plan({ start: 1_000_000_000, grossAnnualRate: 0.07, dividendYield: 0.03 }))
		);
		expect(big.annualDividendGrossMax).toBeGreaterThan(20_000_000);
		expect(big.comprehensiveTaxRisk).toBe(true);
		const withOther = ok(
			computeNet(
				plan({ grossAnnualRate: 0.07, dividendYield: 0.02, otherFinancialIncomeAnnual: 19_900_000 })
			)
		);
		expect(withOther.comprehensiveTaxRisk).toBe(true);
	});
});

describe('종합 예제(적립식·모든 비용) — 독립 계산(파이썬)과 대조', () => {
	it('500만 + 월 50만 × 36개월, 연 8%(배당 1.5%), 수수료 0.25%, 스프레드 1% 우대 90%, 거래소 비용', () => {
		const r = ok(
			computeNet(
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
			)
		);
		expect(r.principal).toBe(23_000_000);
		expect(r.grossEnd).toBeCloseTo(26_481_244.535172388, 3);
		expect(r.dividendWithholdingTotal).toBeCloseTo(100_661.980214172, 3);
		expect(row(r, 'sell_fee')).toBeCloseTo(-65_697.08539084578, 3);
		expect(row(r, 'sell_exchange')).toBeCloseTo(-788.3650246901494, 3);
		expect(row(r, 'sell_fx')).toBeCloseTo(-26_212.34870592277, 3);
		expect(row(r, 'cgt')).toBeCloseTo(-36_272.12996934241, 3);
		expect(r.netEnd).toBeCloseTo(26_149_864.22724751, 3);
	});
});

describe('국내 주식: 양도세 없음, 증권거래세만(세율은 사용자 입력)', () => {
	it('독립 계산(파이썬)과 대조: 월 20만 × 24개월, 연 6%, 수수료 0.015%, 거래세 0.18%', () => {
		const r = ok(
			computeNet(
				plan(
					{
						start: 10_000_000,
						monthly: 200_000,
						months: 24,
						grossAnnualRate: 0.06,
						dividendYield: 0.02,
						assetClass: 'domestic_stock'
					},
					{ buyFeeRate: 0.00015, sellFeeRate: 0.00015, domesticTxTaxRate: 0.0018 }
				)
			)
		);
		expect(r.cgtByYear).toEqual([]);
		expect(row(r, 'cgt')).toBeCloseTo(0, 9);
		expect(row(r, 'tx_tax')).toBeCloseTo(-29_211.69397120051, 3);
		expect(row(r, 'sell_fx')).toBeCloseTo(0, 9);
		expect(r.netEnd).toBeCloseTo(16_197_072.87108704, 3);
	});
	it('국내 종목에는 환전·거래소 비용 입력을 요구하지 않는다', () => {
		expect(requiredCostFields('domestic_stock')).toEqual([
			'buyFeeRate',
			'sellFeeRate',
			'domesticTxTaxRate'
		]);
		expect(requiredCostFields('overseas_stock')).toEqual([
			'buyFeeRate',
			'sellFeeRate',
			'fxSpreadRate',
			'fxPreferentialRate',
			'sellExchangeFeeRate'
		]);
	});
});

describe('입력이 비면 숫자를 만들지 않는다(프리셋 없음)', () => {
	const none: CostInputs = {
		buyFeeRate: null,
		sellFeeRate: null,
		fxSpreadRate: null,
		fxPreferentialRate: null,
		sellExchangeFeeRate: null,
		domesticTxTaxRate: null
	};
	it('해외: 5칸, 국내: 3칸', () => {
		expect(computeNet(plan({}, none))).toEqual({
			status: 'missing_inputs',
			missing: [
				'buyFeeRate',
				'sellFeeRate',
				'fxSpreadRate',
				'fxPreferentialRate',
				'sellExchangeFeeRate'
			]
		});
		expect(computeNet(plan({ assetClass: 'domestic_stock' }, none))).toEqual({
			status: 'missing_inputs',
			missing: ['buyFeeRate', 'sellFeeRate', 'domesticTxTaxRate']
		});
	});
	it('0은 입력한 값이다(null과 다르다)', () => {
		expect(missingCostInputs('overseas_stock', ZERO)).toEqual([]);
		expect(missingCostInputs('overseas_stock', { ...ZERO, fxSpreadRate: null })).toEqual([
			'fxSpreadRate'
		]);
	});
});

describe('잘못된 입력 거부', () => {
	it.each([
		['months', { months: 0 }],
		['months', { months: 12.5 }],
		['start', { start: -1 }],
		['monthly', { monthly: NaN }],
		['grossAnnualRate', { grossAnnualRate: -1 }],
		['dividendYield', { dividendYield: -0.01 }],
		['sellYears', { sellYears: 0 }],
		['otherRealizedByYear', { otherRealizedByYear: [NaN] }],
		['otherFinancialIncomeAnnual', { otherFinancialIncomeAnnual: -1 }]
	])('%s', (field, over) => {
		expect(computeNet(plan(over as Partial<NetPlan>))).toEqual({ status: 'invalid', field });
	});
	it('비용 비율이 50%를 넘거나 우대율이 1을 넘으면 오입력', () => {
		expect(computeNet(plan({}, { buyFeeRate: 0.6 }))).toEqual({
			status: 'invalid',
			field: 'buyFeeRate'
		});
		expect(computeNet(plan({}, { fxPreferentialRate: 1.2 }))).toEqual({
			status: 'invalid',
			field: 'fxPreferentialRate'
		});
		expect(computeNet(plan({}, { sellFeeRate: -0.001 }))).toEqual({
			status: 'invalid',
			field: 'sellFeeRate'
		});
	});
	it('세법 설정이 깨졌으면 거부', () => {
		expect(computeNet(plan({ rules: { ...TAX_RULES_2026, overseasCgtRate: 1.5 } }))).toEqual({
			status: 'invalid',
			field: 'rules'
		});
	});
});

describe('속성', () => {
	const grid: Partial<NetPlan>[] = [];
	for (const r of [-0.3, 0, 0.05, 0.12, 0.4])
		for (const y of [0, 0.02])
			for (const k of [1, 3])
				for (const [s, m, n] of [
					[1e7, 0, 12],
					[0, 3e5, 60],
					[3e7, 5e5, 120]
				])
					grid.push({
						grossAnnualRate: r,
						dividendYield: y,
						sellYears: k,
						start: s,
						monthly: m,
						months: n
					});
	const costs: Partial<CostInputs> = {
		buyFeeRate: 0.0025,
		sellFeeRate: 0.0025,
		fxSpreadRate: 0.01,
		fxPreferentialRate: 0.5,
		sellExchangeFeeRate: 0.00003
	};
	it('폭포표 합계가 정확히 맞는다(세전 + 비용·세금 = 세후)', () => {
		for (const g of grid) {
			const r = ok(computeNet(plan(g, costs)));
			const sum = r.waterfall.reduce((s, w) => s + (w.key === 'net_end' ? 0 : w.amount), 0);
			expect(Math.abs(sum - r.netEnd)).toBeLessThan(1e-4);
		}
	});
	it('비용·세금이 0이고 양도차익이 공제 안이면 만기 가치와 같다(math.futureValue 일치)', () => {
		for (const g of grid) {
			const r = ok(
				computeNet(plan({ ...g, dividendYield: 0, assetClass: 'domestic_stock', sellYears: 1 }))
			);
			const fv = futureValue({
				start: r.principal > 0 ? (g.start as number) : 0,
				monthly: g.monthly as number,
				annualRate: g.grossAnnualRate as number,
				months: g.months as number
			});
			expect(Math.abs(r.grossEnd - fv)).toBeLessThan(1e-4);
			expect(Math.abs(r.netEnd - fv)).toBeLessThan(1e-4);
		}
	});
	it('세후 금액은 세전보다 작거나 같고, 수익률이 오르면 세후도 오른다', () => {
		for (const base of [{ start: 1e7, monthly: 2e5, months: 60 }]) {
			let prev = -Infinity;
			for (const r of [-0.2, -0.05, 0, 0.05, 0.1, 0.2, 0.4, 0.8]) {
				const x = ok(computeNet(plan({ ...base, grossAnnualRate: r, dividendYield: 0.02 }, costs)));
				expect(x.netEnd).toBeLessThanOrEqual(x.grossEnd + 1e-6);
				expect(x.netEnd).toBeGreaterThan(prev);
				prev = x.netEnd;
			}
		}
	});
	it('비용이 늘면 손에 남는 돈이 줄어든다', () => {
		const a = ok(computeNet(plan({ grossAnnualRate: 0.1 }, costs)));
		const b = ok(computeNet(plan({ grossAnnualRate: 0.1 }, { ...costs, buyFeeRate: 0.01 })));
		expect(b.netEnd).toBeLessThan(a.netEnd);
	});
	it('세후 연 수익률(적립 시점 반영)은 비용이 없고 차익이 공제 안이면 세전 수익률과 같다', () => {
		const r = ok(computeNet(plan({ start: 1_000_000, grossAnnualRate: 0.1 })));
		expect(r.netMoneyWeightedRate).toBeCloseTo(0.1, 8);
		const withCost = ok(computeNet(plan({ start: 1_000_000, grossAnnualRate: 0.1 }, costs)));
		expect(withCost.netMoneyWeightedRate!).toBeLessThan(0.1);
		const q = requiredCagr({ start: 1_000_000, monthly: 0, months: 12, target: withCost.netEnd });
		expect(q.ok && q.rate).toBeCloseTo(withCost.netMoneyWeightedRate!, 10);
	});
});

describe('배당 원천징수율: 자산·나라별(L-1)', () => {
	const withDiv = (over: Partial<NetPlan>) =>
		plan({ grossAnnualRate: 0.07, dividendYield: 0.02, ...over });
	it('미국 15%: 독립 계산과 같은 원천징수(30,750.79원)', () => {
		const r = ok(computeNet(withDiv({ dividendOrigin: 'us' })));
		expect(r.dividendWithholdingTotal).toBeCloseTo(30_750.79484399073, 4);
	});
	it('국내 상장주식 15.4%: 독립 계산(파이썬, 월 20만 × 24개월)과 같은 원천징수', () => {
		const r = ok(
			computeNet(
				plan(
					{
						start: 10_000_000,
						monthly: 200_000,
						months: 24,
						grossAnnualRate: 0.06,
						dividendYield: 0.02,
						assetClass: 'domestic_stock',
						dividendOrigin: null
					},
					{ buyFeeRate: 0.00015, sellFeeRate: 0.00015, domesticTxTaxRate: 0.0018 }
				)
			)
		);
		expect(r.dividendWithholdingTotal).toBeCloseTo(79_160.37423155627, 3);
		expect(r.annualDividendGrossMax).toBeCloseTo(287_903.4024990886, 3);
	});
	it('국내 배당은 나라 입력을 요구하지 않고, 15.4%는 미국 15%보다 세금이 크다', () => {
		const us = ok(computeNet(withDiv({ assetClass: 'overseas_stock', dividendOrigin: 'us' })));
		const dom = ok(
			computeNet(
				withDiv({
					assetClass: 'domestic_stock',
					dividendOrigin: null,
					costs: { ...ZERO, domesticTxTaxRate: 0 }
				})
			)
		);
		expect(dom.dividendWithholdingTotal).toBeGreaterThan(us.dividendWithholdingTotal);
	});
	it('그 밖의 나라: 세율을 사용자가 넣어야 한다 — 없으면 dividend_origin / dividend_tax_rate 요청', () => {
		expect(computeNet(withDiv({ dividendOrigin: null }))).toEqual({
			status: 'missing_inputs',
			missing: ['dividend_origin']
		});
		expect(computeNet(withDiv({ dividendOrigin: undefined }))).toEqual({
			status: 'missing_inputs',
			missing: ['dividend_origin']
		});
		expect(computeNet(withDiv({ dividendOrigin: 'other' }))).toEqual({
			status: 'missing_inputs',
			missing: ['dividend_tax_rate']
		});
		expect(computeNet(withDiv({ dividendOrigin: 'other', otherDividendRate: null }))).toEqual({
			status: 'missing_inputs',
			missing: ['dividend_tax_rate']
		});
	});
	it('그 밖의 나라 세율을 넣으면 그 값으로(0%도 입력한 값): 25% > 15% > 0%', () => {
		const t = (rate: number) =>
			ok(computeNet(withDiv({ dividendOrigin: 'other', otherDividendRate: rate })))
				.dividendWithholdingTotal;
		expect(t(0)).toBe(0);
		expect(t(0.25)).toBeGreaterThan(t(0.15));
		expect(t(0.15)).toBeCloseTo(30_750.79484399073, 4); // 같은 15%면 미국과 같다
		expect(t(0.15)).toBeGreaterThan(0);
	});
	it('배당이 없으면 나라·세율을 묻지 않는다', () => {
		expect(
			ok(computeNet(plan({ dividendOrigin: null, dividendYield: 0 }))).dividendWithholdingTotal
		).toBe(0);
	});
	it('잘못된 나라·세율·시작 월은 거부', () => {
		expect(computeNet(withDiv({ dividendOrigin: 'jp' as never }))).toEqual({
			status: 'invalid',
			field: 'dividendOrigin'
		});
		expect(computeNet(withDiv({ dividendOrigin: 'other', otherDividendRate: 1.5 }))).toEqual({
			status: 'invalid',
			field: 'otherDividendRate'
		});
		expect(computeNet(withDiv({ dividendOrigin: 'other', otherDividendRate: -0.1 }))).toEqual({
			status: 'invalid',
			field: 'otherDividendRate'
		});
		expect(computeNet(withDiv({ startMonth: 0 }))).toEqual({
			status: 'invalid',
			field: 'startMonth'
		});
		expect(computeNet(withDiv({ startMonth: 13 }))).toEqual({
			status: 'invalid',
			field: 'startMonth'
		});
		expect(computeNet(withDiv({ startMonth: 1.5 }))).toEqual({
			status: 'invalid',
			field: 'startMonth'
		});
	});
});

describe('종합과세 판정용 배당: 달력 연도별로 묶는다', () => {
	const big = (over: Partial<NetPlan>) =>
		plan({ start: 1_000_000_000, grossAnnualRate: 0.07, dividendYield: 0.03, ...over });
	it('1월 시작 12개월 = 한 해, 7월 시작 12개월 = 두 해(각각 약 절반)', () => {
		const jan = ok(computeNet(big({ startMonth: 1 })));
		const jul = ok(computeNet(big({ startMonth: 7 })));
		expect(jul.annualDividendGrossMax).toBeLessThan(jan.annualDividendGrossMax * 0.6);
		expect(jul.annualDividendGrossMax).toBeGreaterThan(jan.annualDividendGrossMax * 0.4);
	});
	it('같은 6개월이 한 해 안에 들어가면 시작 월과 무관하게 같은 합계(1월·7월 시작, 6개월)', () => {
		const a = ok(computeNet(big({ startMonth: 1, months: 6 })));
		const b = ok(computeNet(big({ startMonth: 7, months: 6 })));
		expect(b.annualDividendGrossMax).toBeCloseTo(a.annualDividendGrossMax, 6);
	});
	it('걸쳐 있는 해: 12월 시작 12개월은 첫 달만 첫 해, 나머지 11개월이 다음 해', () => {
		const dec = ok(computeNet(big({ startMonth: 12 })));
		const jan = ok(computeNet(big({ startMonth: 1 })));
		expect(dec.annualDividendGrossMax).toBeLessThan(jan.annualDividendGrossMax);
		expect(dec.annualDividendGrossMax).toBeGreaterThan(jan.annualDividendGrossMax * 0.85);
	});
	it('경고 판정이 해를 나눈 값 기준: 한 해로 묶으면 넘고 나누면 안 넘는 경계', () => {
		const p = (startMonth: number) =>
			big({ start: 800_000_000, dividendYield: 0.03, startMonth, otherFinancialIncomeAnnual: 0 });
		const whole = ok(computeNet(p(1)));
		expect(whole.annualDividendGrossMax).toBeGreaterThan(20_000_000);
		expect(whole.comprehensiveTaxRisk).toBe(true);
		const split = ok(computeNet(p(7)));
		expect(split.annualDividendGrossMax).toBeLessThan(20_000_000);
		expect(split.comprehensiveTaxRisk).toBe(false);
	});
	it('시작 월을 안 주면 1월로 본다(기존 값과 같음)', () => {
		const a = ok(computeNet(big({})));
		const b = ok(computeNet(big({ startMonth: 1 })));
		expect(a.annualDividendGrossMax).toBe(b.annualDividendGrossMax);
	});
});

describe('금액 상한(10조원)', () => {
	it('시작·적립·다른 손익·다른 금융소득이 상한을 넘으면 invalid', () => {
		expect(computeNet(plan({ start: 10_000_000_000_001 }))).toEqual({
			status: 'invalid',
			field: 'start'
		});
		expect(computeNet(plan({ monthly: 10_000_000_000_001 }))).toEqual({
			status: 'invalid',
			field: 'monthly'
		});
		expect(computeNet(plan({ otherRealizedByYear: [10_000_000_000_001] }))).toEqual({
			status: 'invalid',
			field: 'otherRealizedByYear'
		});
		expect(computeNet(plan({ otherRealizedByYear: [-10_000_000_000_001] }))).toEqual({
			status: 'invalid',
			field: 'otherRealizedByYear'
		});
		expect(computeNet(plan({ otherFinancialIncomeAnnual: 10_000_000_000_001 }))).toEqual({
			status: 'invalid',
			field: 'otherFinancialIncomeAnnual'
		});
	});
	it('상한 정확히는 통과', () => {
		expect(computeNet(plan({ start: 10_000_000_000_000 })).status).toBe('ok');
	});
});
