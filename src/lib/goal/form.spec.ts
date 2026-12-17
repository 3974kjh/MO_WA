import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, parseGoalForm, type GoalFormRaw } from './form';

const f = (o: Partial<GoalFormRaw>): GoalFormRaw => ({ ...EMPTY_FORM, ...o });

describe('parseGoalForm', () => {
	it('빈 폼: 모르는 값은 null, 오류 없음, 중립 기본 3개만 채움(배당 0·판매 1년·기타 금융소득 0)', () => {
		const { parsed, errors } = parseGoalForm(EMPTY_FORM);
		expect(errors).toEqual({});
		expect(parsed.start).toBeNull();
		expect(parsed.monthly).toBeNull();
		expect(parsed.target).toBeNull();
		expect(parsed.targetDate).toBeNull();
		expect(parsed.lossLimit).toBeNull();
		expect(parsed.expectedRate).toBeNull();
		expect(parsed.costs).toEqual({
			buyFeeRate: null,
			sellFeeRate: null,
			fxSpreadRate: null,
			fxPreferentialRate: null,
			sellExchangeFeeRate: null,
			domesticTxTaxRate: null
		});
		expect(parsed.dividendYield).toBe(0);
		expect(parsed.sellYears).toBe(1);
		expect(parsed.otherRealizedByYear).toEqual([]);
		expect(parsed.otherFinancialIncome).toBe(0);
	});
	it('금액: 쉼표·공백·원 허용, 0은 입력한 값', () => {
		const { parsed } = parseGoalForm(f({ start: ' 10,000,000원 ', monthly: '0' }));
		expect(parsed.start).toBe(10_000_000);
		expect(parsed.monthly).toBe(0);
	});
	it('% 칸은 소수로 바꾼다(7 → 0.07, 0.015% → 0.00015)', () => {
		const { parsed } = parseGoalForm(
			f({ expectedRatePct: '7', buyFeePct: '0.015', lossLimitPct: '30%' })
		);
		expect(parsed.expectedRate).toBeCloseTo(0.07, 12);
		expect(parsed.costs.buyFeeRate).toBeCloseTo(0.00015, 12);
		expect(parsed.lossLimit).toBeCloseTo(0.3, 12);
	});
	it('음수 수익률은 가능, 마이너스 기호 변형도 읽는다', () => {
		expect(parseGoalForm(f({ expectedRatePct: '-5' })).parsed.expectedRate).toBeCloseTo(-0.05, 12);
		expect(parseGoalForm(f({ expectedRatePct: '−5' })).parsed.expectedRate).toBeCloseTo(-0.05, 12);
		expect(parseGoalForm(f({ otherRealized: '-1,000,000' })).parsed.otherRealizedByYear).toEqual([
			-1_000_000
		]);
	});
	it.each([
		['start', { start: 'abc' }],
		['start', { start: '-5' }],
		['monthly', { monthly: '1e3' }],
		['lossLimitPct', { lossLimitPct: '0' }],
		['lossLimitPct', { lossLimitPct: '100' }],
		['expectedRatePct', { expectedRatePct: '101' }],
		['volatilityPct', { volatilityPct: '-1' }],
		['buyFeePct', { buyFeePct: '11' }],
		['fxPrefPct', { fxPrefPct: '101' }],
		['sellYears', { sellYears: '1.5' }],
		['sellYears', { sellYears: '0' }],
		['satelliteWeightPct', { satelliteWeightPct: '100' }],
		['targetDate', { targetDate: '2030-02-30' }],
		['targetValue', { targetValue: 'x' }],
		['targetValue', { targetValue: '0' }]
	])('오류 칸 %s', (key, o) => {
		const { errors } = parseGoalForm(f(o as Partial<GoalFormRaw>));
		expect(Object.keys(errors)).toContain(key);
	});
	it('경계값은 통과: 손실 한도 1·99, 변동성 0·200, 판매 30년', () => {
		for (const o of [
			{ lossLimitPct: '1' },
			{ lossLimitPct: '99' },
			{ volatilityPct: '0' },
			{ volatilityPct: '200' },
			{ sellYears: '30' }
		]) {
			expect(parseGoalForm(f(o)).errors).toEqual({});
		}
	});
	it('목표 종류별 변환: 금액 / 연 수익률 % / 총 수익률 % + 실질 표시', () => {
		expect(
			parseGoalForm(f({ targetKind: 'amount', targetValue: '300,000,000', targetReal: true }))
				.parsed.target
		).toEqual({
			kind: 'amount',
			amount: 300_000_000,
			real: true
		});
		const a = parseGoalForm(f({ targetKind: 'annualReturn', targetValue: '8' })).parsed.target;
		expect(a).toMatchObject({ kind: 'annualReturn', real: false });
		expect((a as { rate: number }).rate).toBeCloseTo(0.08, 12);
		const t = parseGoalForm(f({ targetKind: 'totalReturn', targetValue: '-20' })).parsed.target;
		expect((t as { rate: number }).rate).toBeCloseTo(-0.2, 12);
	});
});

describe('parseGoalForm — 새 칸(배당 나라·세율·비상금 기준)과 금액 상한', () => {
	it('배당 나라: us/other만 인정, 비우면 null, 그 밖의 나라 세율은 % → 소수', () => {
		expect(parseGoalForm(f({ dividendOrigin: 'us' })).parsed.dividendOrigin).toBe('us');
		expect(parseGoalForm(f({ dividendOrigin: '' })).parsed.dividendOrigin).toBeNull();
		const { parsed } = parseGoalForm(f({ dividendOrigin: 'other', otherDividendRatePct: '25' }));
		expect(parsed.otherDividendRate).toBeCloseTo(0.25, 12);
		expect(
			parseGoalForm(f({ otherDividendRatePct: '101' })).errors.otherDividendRatePct
		).toBeDefined();
	});
	it('비상금 기준 개월 수: 비우면 null(기본 3), 유효값은 그대로', () => {
		expect(parseGoalForm(f({})).parsed.emergencyMinMonths).toBeNull();
		expect(parseGoalForm(f({ emergencyMinMonths: '6' })).parsed.emergencyMinMonths).toBe(6);
		expect(parseGoalForm(f({ emergencyMinMonths: '0.5' })).parsed.emergencyMinMonths).toBe(0.5);
	});
	it.each(['0', '-1', 'NaN', 'Infinity', '121', 'abc', '1e3'])(
		'비상금 기준 "%s" 거부 + 안내문',
		(bad) => {
			const { parsed, errors } = parseGoalForm(f({ emergencyMinMonths: bad }));
			expect(parsed.emergencyMinMonths).toBeNull();
			expect(errors.emergencyMinMonths).toContain('개월 수');
			expect(errors.emergencyMinMonths).not.toContain('임시');
		}
	);
	it('금액 상한: 10조원까지, 넘으면 "너무 큰 금액" 오류 / 목표는 100조원', () => {
		expect(parseGoalForm(f({ start: '10000000000000' })).parsed.start).toBe(10_000_000_000_000);
		const big = parseGoalForm(f({ start: '10000000000001', monthly: '99999999999999999' }));
		expect(big.parsed.start).toBeNull();
		expect(big.errors.start).toContain('너무 큰');
		expect(big.errors.monthly).toContain('너무 큰');
		expect(parseGoalForm(f({ targetValue: '100000000000000' })).parsed.target).toMatchObject({
			kind: 'amount'
		});
		expect(parseGoalForm(f({ targetValue: '100000000000001' })).errors.targetValue).toContain(
			'최대 100조'
		);
		expect(parseGoalForm(f({ otherRealized: '-10000000000001' })).errors.otherRealized).toContain(
			'너무 큰'
		);
	});
});
