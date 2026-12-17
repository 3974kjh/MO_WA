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
	it.each(['0,5', '1,5', '０,５'])(
		'% 칸의 쉼표 "%s"는 10배로 읽지 않고 오류를 낸다(L-1)',
		(bad) => {
			const { parsed, errors } = parseGoalForm(
				f({
					buyFeePct: bad,
					expectedRatePct: bad,
					volatilityPct: bad,
					targetKind: 'annualReturn',
					targetValue: bad
				})
			);
			expect(parsed.costs.buyFeeRate).toBeNull();
			expect(parsed.expectedRate).toBeNull();
			expect(parsed.volatility).toBeNull();
			expect(parsed.target).toBeNull();
			for (const k of ['buyFeePct', 'expectedRatePct', 'volatilityPct', 'targetValue'] as const)
				expect(errors[k]).toContain('점(.)');
		}
	);
	it('개월·년 칸도 쉼표를 지우지 않는다(비상금 "0,5" → 5개월이 되지 않음, 판매 "1,5" → 15년이 되지 않음)', () => {
		const { parsed, errors } = parseGoalForm(f({ emergencyMinMonths: '0,5', sellYears: '1,5' }));
		expect(parsed.emergencyMinMonths).toBeNull();
		expect(parsed.sellYears).toBe(1);
		expect(errors.emergencyMinMonths).toBeDefined();
		expect(errors.sellYears).toBeDefined();
	});
	it('% 칸의 점(0.5)·퍼센트 기호(0.5%)는 그대로 읽고, 금액 칸의 천 단위 쉼표는 계속 허용한다', () => {
		const { parsed, errors } = parseGoalForm(
			f({ buyFeePct: '0.5', sellFeePct: '0.5%', start: '1,000,000' })
		);
		expect(errors).toEqual({});
		expect(parsed.costs.buyFeeRate).toBeCloseTo(0.005, 12);
		expect(parsed.costs.sellFeeRate).toBeCloseTo(0.005, 12);
		expect(parsed.start).toBe(1_000_000);
	});
	it.each(['1억', '5천만', '2억 5천만원', '3만'])(
		'한글 단위 "%s"는 거절하고, 오류가 단위를 못 쓴다고 알려 준다(L-2)',
		(bad) => {
			const { parsed, errors } = parseGoalForm(f({ start: bad, monthly: bad, targetValue: bad }));
			expect(parsed.start).toBeNull();
			expect(parsed.monthly).toBeNull();
			expect(parsed.target).toBeNull();
			for (const k of ['start', 'monthly', 'targetValue'] as const) {
				expect(errors[k]).toContain('한글 단위');
				expect(errors[k]).toContain('숫자만');
			}
			expect(parseGoalForm(f({ expectedRatePct: bad })).errors.expectedRatePct).toContain(
				'한글 단위'
			);
		}
	);
	it.each(['1,000만', '2,500만원', '1,000억'])(
		'쉼표가 있어도 한글 단위 "%s"는 단위 안내로 거절한다(G8 N-1)',
		(bad) => {
			const { parsed, errors } = parseGoalForm(f({ start: bad }));
			expect(parsed.start).toBeNull();
			expect(errors.start).toContain('한글 단위');
		}
	);
	it('단위 글자가 없는 잘못된 값은 기존 안내를 그대로 쓴다', () => {
		const { errors } = parseGoalForm(f({ start: 'abc' }));
		expect(errors.start).toBe('0 이상의 숫자로 넣어 주세요.');
	});
	it.each(['1,2,3', '1,,000', ',100', '1,5', '1,000,00', '10,000,', '1,000.5,0'])(
		'금액 칸의 잘못된 쉼표 묶음 "%s"는 오류(조용히 다른 금액이 되지 않음, G4 L-D2)',
		(bad) => {
			const { parsed, errors } = parseGoalForm(f({ start: bad, monthly: bad, targetValue: bad }));
			expect(parsed.start).toBeNull();
			expect(parsed.monthly).toBeNull();
			expect(parsed.target).toBeNull();
			for (const k of ['start', 'monthly', 'targetValue'] as const)
				expect(errors[k]).toContain('세 자리마다');
		}
	);
	it.each([
		['1,000,000', 1_000_000],
		['12,345', 12_345],
		['1,000.5', 1000.5],
		[' 10,000,000원 ', 10_000_000]
	] as const)('금액 칸의 올바른 천 단위 쉼표 "%s"는 그대로 읽는다', (ok, v) => {
		const { parsed } = parseGoalForm(f({ start: ok }));
		expect(parsed.start).toBe(v);
	});
	it('기타 실현 손익(음수 허용)도 묶음 규칙: "-1,000,000" 허용, "-1,00" 거절', () => {
		expect(parseGoalForm(f({ otherRealized: '-1,000,000' })).parsed.otherRealizedByYear).toEqual([
			-1_000_000
		]);
		expect(parseGoalForm(f({ otherRealized: '-1,00' })).errors.otherRealized).toContain(
			'세 자리마다'
		);
	});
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
