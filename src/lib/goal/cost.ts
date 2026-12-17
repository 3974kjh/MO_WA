/**
 * 정밀 비용·세금 모델(원화 기준 손에 남는 돈). G3. 순수 함수.
 *
 * 세법 근거(국세청 '해외주식과 세금(개인투자자용)' 2025년 신고안내, taxlaw.nts.go.kr, 2026-12-18 확인 · 사용자 확정 값)
 * - 해외주식 양도소득세: 세율 20% + 지방소득세 2% = 22%, 양도소득 기본공제 연 250만원, 같은 해 해외주식 손익은 통산,
 *   손실은 다음 해로 이월되지 않는다. 양도차익 = 양도가액 − 취득가액 − 필요경비(위탁매매수수료·SEC fee 등 양도비).
 *   양도가액·취득가액은 각 거래일 기준환율로 원화 환산하므로 환차익도 양도차익에 들어간다. 환전수수료는 필요경비가 아니다.
 * - 금융소득(이자+배당) 연 2천만원 초과분은 종합과세 — 이 모델은 계산하지 않고 경고만 낸다. 해외주식 양도차익은 금융소득이 아니다.
 * - 배당 원천징수는 자산·나라별로 다르다. 미국 15%(외국납부세액공제로 국내 추가 세금 없음, 소득세법 §129④, 사용자 확정),
 *   국내 상장주식 15.4%(소득세 14% + 지방소득세 1.4%), 그 밖의 나라는 세율을 추정하지 않고 사용자가 직접 넣는다(없으면 missing_inputs).
 * - 종합과세 판정용 배당은 달력 연도(1~12월)별로 묶는다(startMonth가 시작 월). 연말 시작 12개월은 두 해로 나뉜다.
 * - 금액 입력은 상한(10조 원)을 넘으면 invalid — 터무니없는 값으로 계산하지 않는다.
 * - 국내 주식 양도차익은 소액주주 비과세로 보고 증권거래세만(세율은 사용자 입력, 기본값 없음).
 *
 * 모델 가정(리뷰에서 확인할 것)
 * - 수수료·환전 스프레드·거래소 비용은 사용자가 직접 입력한다(프리셋 없음). 입력이 비면 숫자를 만들지 않고 missing_inputs.
 * - 수익률은 '원화 환산 총수익률'(가격 + 배당, 달러 자산이면 환율 변화 포함) 한 개로 받고 배당수익률(연)은 따로 받는다.
 *   월별: 가격 상승 → 배당 지급(원천징수 후 재투자, 취득가액에 더함) → 월말 적립. 세금·비용이 0이면 math.futureValue와 같다.
 * - 환전 스프레드 = 스프레드 × (1 − 우대율), 매수·매도에 편도로 한 번씩.
 * - 취득가액 = 환전 뒤 실제 산 주식 가치(중간 환율 기준) + 재투자 배당. 매수 수수료는 필요경비로 따로 뺀다.
 * - 목표일 평가금액을 sellYears년에 걸쳐 같은 비율로 나눠 판다고 보고(가격 변동 없음), 매년 공제·통산을 따로 적용한다.
 * - 양도세는 판 해에 낸 것으로 본다(실제 납부는 다음 해 5월, 시차는 무시).
 * - 양도세는 이 계획이 더하는 증분만 뺀다: tax(차익+다른 손익) − tax(다른 손익). 같은 해 다른 이익이 있는데 이 계획이 손실이면
 *   증분이 음수(통산으로 줄어든 세금)이고, 0으로 막지 않는다(PM 결정 L-D1). 예: 손실 200만 + 다른 이익 1천만 → −44만.
 *   그래서 워터폴의 '해외주식 양도세(통산 효과 포함)' 줄은 + 금액일 수 있다(그 밖의 비용·세금 줄은 0 이하).
 * - 국내 상장 해외 ETF(배당소득세 15.4% 과세)·대주주·ISA/연금 계좌는 지원하지 않는다.
 */
import { annualToMonthly, MAX_AMOUNT_KRW, requiredCagr } from './math';

export interface TaxRules {
	taxYear: number;
	overseasCgtRate: number;
	overseasCgtDeduction: number;
	/** 미국 배당 원천징수 15%(외국 납부세액을 빼면 국내 추가 세금 없음, 소득세법 §129④) */
	dividendWithholdingRate: number;
	/** 국내 상장주식 배당소득세 15.4%(소득세 14% + 지방소득세 1.4%) */
	domesticDividendRate: number;
	financialIncomeThreshold: number;
}

/** 2026년 세법 — 사용자 확정(2026-12-18): 해외 양도세 22%·공제 250만원, 배당 15%, 종합과세 기준 2천만원 */
export const TAX_RULES_2026: TaxRules = {
	taxYear: 2026,
	overseasCgtRate: 0.22,
	overseasCgtDeduction: 2_500_000,
	dividendWithholdingRate: 0.15,
	domesticDividendRate: 0.154,
	financialIncomeThreshold: 20_000_000
};

export type AssetClass = 'overseas_stock' | 'domestic_stock';

export interface CostInputs {
	/** 매수 수수료율(소수). 사용자 입력, 모르면 null */
	buyFeeRate: number | null;
	sellFeeRate: number | null;
	/** 환전 스프레드(편도, 소수) */
	fxSpreadRate: number | null;
	/** 환율 우대율(0~1) */
	fxPreferentialRate: number | null;
	/** 미국 매도 거래소 비용(SEC fee 등)을 매도 금액 비율로 */
	sellExchangeFeeRate: number | null;
	/** 국내 증권거래세율(매도 금액 비율). 사용자 입력 */
	domesticTxTaxRate: number | null;
}

/** 계산에 필요한데 비어 있는 입력. fx_change는 화면(view)이 달러 자산일 때 덧붙인다. */
export type MissingInput = keyof CostInputs | 'fx_change' | 'dividend_origin' | 'dividend_tax_rate';

export type DividendOrigin = 'us' | 'other';

export interface NetPlan {
	/** 계획을 시작하는 달력 월(1~12). 배당을 달력 연도별로 묶어 종합과세를 판정한다. 비우면 1 */
	startMonth?: number;
	/** 해외주식 배당이 나오는 나라: us = 미국(15%), other = 그 밖의 나라(세율을 사용자가 입력). 배당이 있는 해외주식은 꼭 필요 */
	dividendOrigin?: DividendOrigin | null;
	/** 그 밖의 나라 배당에 실제로 떼는 총 세율(0~1). 사용자 입력, 추정하지 않는다 */
	otherDividendRate?: number | null;
	start: number;
	monthly: number;
	months: number;
	/** 원화 환산 연 총수익률(가격+배당, 달러 자산은 환율 변화 포함) */
	grossAnnualRate: number;
	/** 연 배당수익률(소수). 배당이 없으면 0 */
	dividendYield: number;
	assetClass: AssetClass;
	/** 목표일 평가금액을 몇 해에 나눠 팔지(1 = 한 해에 전부) */
	sellYears: number;
	/** 판매 해(1번째 해부터)에 같은 해 다른 해외주식에서 실현한 손익(손실은 음수). 없으면 [] */
	otherRealizedByYear: readonly number[];
	/** 같은 해 다른 금융소득(이자·배당) 연액. 종합과세 경고용 */
	otherFinancialIncomeAnnual: number;
	costs: CostInputs;
	rules: TaxRules;
}

export type WaterfallKey =
	| 'gross_end'
	| 'buy_fee'
	| 'buy_fx'
	| 'dividend_tax'
	| 'sell_fee'
	| 'sell_exchange'
	| 'sell_fx'
	| 'cgt'
	| 'tx_tax'
	| 'net_end';

export interface WaterfallRow {
	key: WaterfallKey;
	label: string;
	/** 세전·세후 합계는 양수, 비용·세금은 0 이하. 단 양도세(cgt) 줄은 같은 해 통산으로 세금이 줄면 양수일 수 있다(L-D1) */
	amount: number;
}

export interface CgtYear {
	year: number;
	gain: number;
	other: number;
	deduction: number;
	taxable: number;
	tax: number;
}

export type NetResult =
	| {
			status: 'ok';
			principal: number;
			grossEnd: number;
			netEnd: number;
			/** 세후·비용 후 순수익(원화) = netEnd − 원금 */
			netProfit: number;
			waterfall: WaterfallRow[];
			cgtByYear: CgtYear[];
			dividendWithholdingTotal: number;
			annualDividendGrossMax: number;
			comprehensiveTaxRisk: boolean;
			/** 낸 돈 대비 세후·비용 후 연 수익률(적립 시점 반영). 계산할 수 없으면 null */
			netMoneyWeightedRate: number | null;
			rulesLabel: string;
	  }
	| { status: 'missing_inputs'; missing: MissingInput[] }
	| { status: 'invalid'; field: string };

const COMMON_REQUIRED: (keyof CostInputs)[] = ['buyFeeRate', 'sellFeeRate'];
const OVERSEAS_REQUIRED: (keyof CostInputs)[] = [
	'fxSpreadRate',
	'fxPreferentialRate',
	'sellExchangeFeeRate'
];
const DOMESTIC_REQUIRED: (keyof CostInputs)[] = ['domesticTxTaxRate'];

/** 이 자산 종류에서 사용자가 꼭 넣어야 하는 비용 칸 */
export function requiredCostFields(assetClass: AssetClass): (keyof CostInputs)[] {
	return [
		...COMMON_REQUIRED,
		...(assetClass === 'overseas_stock' ? OVERSEAS_REQUIRED : DOMESTIC_REQUIRED)
	];
}

export function missingCostInputs(assetClass: AssetClass, costs: CostInputs): (keyof CostInputs)[] {
	return requiredCostFields(assetClass).filter((k) => costs[k] === null);
}

/** 비용 칸 + 해외 배당 나라·세율. 배당이 없으면(수익률 0) 배당 칸은 묻지 않는다. */
export function missingNetInputs(
	plan: Pick<
		NetPlan,
		'assetClass' | 'costs' | 'dividendYield' | 'dividendOrigin' | 'otherDividendRate'
	>
): MissingInput[] {
	const out: MissingInput[] = missingCostInputs(plan.assetClass, plan.costs);
	if (plan.assetClass === 'overseas_stock' && plan.dividendYield > 0) {
		if (!plan.dividendOrigin) out.push('dividend_origin');
		else if (plan.dividendOrigin === 'other' && (plan.otherDividendRate ?? null) === null)
			out.push('dividend_tax_rate');
	}
	return out;
}

/** 이 계획의 배당 원천징수율. 모르면 null(만들지 않는다) */
export function dividendRateOf(
	plan: Pick<NetPlan, 'assetClass' | 'dividendOrigin' | 'otherDividendRate' | 'rules'>
): number | null {
	if (plan.assetClass === 'domestic_stock') return plan.rules.domesticDividendRate;
	if (plan.dividendOrigin === 'us') return plan.rules.dividendWithholdingRate;
	if (plan.dividendOrigin === 'other') return plan.otherDividendRate ?? null;
	return null;
}

const MAX_RATE = 0.5; // 비율 입력이 50%를 넘으면 오입력으로 본다

function bad(n: number, lo: number, hi: number): boolean {
	return !Number.isFinite(n) || n < lo || n > hi;
}

function validate(p: NetPlan): string | null {
	if (bad(p.start, 0, MAX_AMOUNT_KRW)) return 'start';
	if (bad(p.monthly, 0, MAX_AMOUNT_KRW)) return 'monthly';
	if (
		p.startMonth !== undefined &&
		!(Number.isInteger(p.startMonth) && p.startMonth >= 1 && p.startMonth <= 12)
	)
		return 'startMonth';
	if (p.dividendOrigin != null && p.dividendOrigin !== 'us' && p.dividendOrigin !== 'other')
		return 'dividendOrigin';
	if (p.otherDividendRate != null && bad(p.otherDividendRate, 0, 1)) return 'otherDividendRate';
	if (!Number.isInteger(p.months) || p.months < 1 || p.months > 1200) return 'months';
	if (!Number.isFinite(p.grossAnnualRate) || p.grossAnnualRate <= -1) return 'grossAnnualRate';
	if (bad(p.dividendYield, 0, 1)) return 'dividendYield';
	if (!Number.isInteger(p.sellYears) || p.sellYears < 1 || p.sellYears > 30) return 'sellYears';
	if (
		p.otherRealizedByYear.length > 30 ||
		p.otherRealizedByYear.some((v) => bad(v, -MAX_AMOUNT_KRW, MAX_AMOUNT_KRW))
	)
		return 'otherRealizedByYear';
	if (bad(p.otherFinancialIncomeAnnual, 0, MAX_AMOUNT_KRW)) return 'otherFinancialIncomeAnnual';
	for (const k of [
		'buyFeeRate',
		'sellFeeRate',
		'fxSpreadRate',
		'sellExchangeFeeRate',
		'domesticTxTaxRate'
	] as const) {
		const v = p.costs[k];
		if (v !== null && bad(v, 0, MAX_RATE)) return k;
	}
	const pref = p.costs.fxPreferentialRate;
	if (pref !== null && bad(pref, 0, 1)) return 'fxPreferentialRate';
	const r = p.rules;
	if (
		bad(r.overseasCgtRate, 0, 1) ||
		bad(r.dividendWithholdingRate, 0, 1) ||
		bad(r.domesticDividendRate, 0, 1) ||
		bad(r.overseasCgtDeduction, 0, Number.MAX_SAFE_INTEGER) ||
		bad(r.financialIncomeThreshold, 0, Number.MAX_SAFE_INTEGER)
	)
		return 'rules';
	return null;
}

interface Sim {
	value: number;
	basis: number;
	/** 달력 연도별 배당 총액(세전). 첫 칸은 계획을 시작한 해 */
	dividendsGrossByYear: number[];
	withheld: number;
}

/** 월별 경로. 세금·비용이 0이면 futureValue와 같은 값이 나온다(테스트로 고정). */
function simulate(p: {
	start: number;
	monthly: number;
	months: number;
	rate: number;
	dividendYield: number;
	buyCost: number;
	withholding: number;
	startMonth: number;
}): Sim {
	const i = annualToMonthly(p.rate);
	const ym = p.dividendYield > 0 ? Math.expm1(Math.log1p(p.dividendYield) / 12) : 0;
	const priceGrowth = (1 + i) / (1 + ym) - 1;
	const keep = 1 - p.buyCost;
	let value = p.start * keep;
	let basis = value;
	let withheld = 0;
	const divs: number[] = Array.from(
		{ length: Math.ceil((p.startMonth - 1 + p.months) / 12) },
		() => 0
	);
	for (let m = 1; m <= p.months; m++) {
		value *= 1 + priceGrowth;
		const d = value * ym;
		const w = d * p.withholding;
		value += d - w;
		basis += d - w;
		divs[Math.floor((p.startMonth - 1 + m - 1) / 12)] += d;
		withheld += w;
		const add = p.monthly * keep;
		value += add;
		basis += add;
	}
	return { value, basis, dividendsGrossByYear: divs, withheld };
}

export function computeNet(plan: NetPlan): NetResult {
	const badField = validate(plan);
	if (badField) return { status: 'invalid', field: badField };
	const missing = missingNetInputs(plan);
	if (missing.length > 0) return { status: 'missing_inputs', missing };

	const overseas = plan.assetClass === 'overseas_stock';
	const f = plan.costs.buyFeeRate ?? 0;
	const sf = plan.costs.sellFeeRate ?? 0;
	const ef = overseas ? (plan.costs.sellExchangeFeeRate ?? 0) : 0;
	const s = overseas
		? (plan.costs.fxSpreadRate ?? 0) * (1 - (plan.costs.fxPreferentialRate ?? 0))
		: 0;
	const txRate = overseas ? 0 : (plan.costs.domesticTxTaxRate ?? 0);
	const c = 1 - (1 - f) * (1 - s);
	const w = plan.dividendYield > 0 ? (dividendRateOf(plan) ?? 0) : 0;

	const base = {
		start: plan.start,
		monthly: plan.monthly,
		months: plan.months,
		rate: plan.grossAnnualRate,
		dividendYield: plan.dividendYield,
		startMonth: plan.startMonth ?? 1
	};
	const a = simulate({ ...base, buyCost: 0, withholding: 0 });
	const b = simulate({ ...base, buyCost: c, withholding: 0 });
	const d = simulate({ ...base, buyCost: c, withholding: w });

	const principal = plan.start + plan.monthly * plan.months;
	const buyDrop = a.value - b.value;
	const buyFeeDrop = c > 0 ? (buyDrop * f) / c : 0;
	const buyFxDrop = buyDrop - buyFeeDrop;
	const dividendDrop = b.value - d.value;

	const v = d.value;
	const sellFee = v * sf;
	const exchange = v * ef;
	const fxBack = (v - sellFee - exchange) * s;
	const txTax = v * txRate;

	const cgtByYear: CgtYear[] = [];
	let cgt = 0;
	if (overseas) {
		const buyExpense = principal * f;
		const gainTotal = v - d.basis - buyExpense - sellFee - exchange;
		for (let y = 0; y < plan.sellYears; y++) {
			const gain = gainTotal / plan.sellYears;
			const other = plan.otherRealizedByYear[y] ?? 0;
			// 이 계획이 더하는 세금만 뺀다: 같은 해 다른 이익에 붙는 세금은 이 계획의 몫이 아니다(증분 = 전체 − 다른 손익만 있을 때)
			const ded = plan.rules.overseasCgtDeduction;
			const taxableWith = Math.max(0, gain + other - ded);
			const taxableOther = Math.max(0, other - ded);
			const taxable = taxableWith - taxableOther;
			const tax = taxable * plan.rules.overseasCgtRate;
			cgt += tax;
			cgtByYear.push({
				year: y + 1,
				gain,
				other,
				deduction: plan.rules.overseasCgtDeduction,
				taxable,
				tax
			});
		}
	}

	const netEnd = v - sellFee - exchange - fxBack - cgt - txTax;
	const waterfall: WaterfallRow[] = [
		{ key: 'gross_end', label: '세전 평가금액', amount: a.value },
		{ key: 'buy_fee', label: '매수 수수료', amount: -buyFeeDrop },
		{ key: 'buy_fx', label: '환전 수수료(매수)', amount: -buyFxDrop },
		{ key: 'dividend_tax', label: '배당 원천징수', amount: -dividendDrop },
		{ key: 'sell_fee', label: '매도 수수료', amount: -sellFee },
		{ key: 'sell_exchange', label: '매도 거래소 비용', amount: -exchange },
		{ key: 'sell_fx', label: '환전 수수료(매도)', amount: -fxBack },
		// 같은 해 다른 이익이 있는데 이 계획이 손실이면 증분 세금이 음수(통산으로 줄어든 세금) → 이 줄은 + 금액이 된다(PM 결정: 0으로 막지 않음)
		{ key: 'cgt', label: '해외주식 양도세(통산 효과 포함)', amount: -cgt },
		{ key: 'tx_tax', label: '증권거래세', amount: -txTax },
		{ key: 'net_end', label: '세후 손에 남는 돈', amount: netEnd }
	];

	const dividendMax = Math.max(0, ...d.dividendsGrossByYear);
	const req =
		netEnd > 0 && principal > 0
			? requiredCagr({
					start: plan.start,
					monthly: plan.monthly,
					months: plan.months,
					target: netEnd
				})
			: null;
	return {
		status: 'ok',
		principal,
		grossEnd: a.value,
		netEnd,
		netProfit: netEnd - principal,
		waterfall,
		cgtByYear,
		dividendWithholdingTotal: d.withheld,
		annualDividendGrossMax: dividendMax,
		comprehensiveTaxRisk:
			dividendMax + plan.otherFinancialIncomeAnnual > plan.rules.financialIncomeThreshold,
		netMoneyWeightedRate: req && req.ok ? req.rate : null,
		rulesLabel: '기준: ' + plan.rules.taxYear + '년 세법(사용자 확인)'
	};
}
