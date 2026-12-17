import { describe, expect, it } from 'vitest';
import {
	buildGoalWarnings,
	EMERGENCY_MIN_MONTHS,
	isValidEmergencyMinMonths,
	SHORT_HORIZON_MONTHS,
	wonText,
	type WarningInput
} from './warnings';

const calm: WarningInput = {
	horizonMonths: 120,
	fundsNeededWithin3y: null,
	emergency: { cash: 30_000_000, monthlyExpense: 2_000_000 }
};
const codes = (i: Partial<WarningInput>) => buildGoalWarnings({ ...calm, ...i }).map((w) => w.code);

describe('buildGoalWarnings', () => {
	it('문제가 없으면 경고가 없다', () => {
		expect(codes({})).toEqual([]);
	});
	it('단기: 36개월 미만만(경계)', () => {
		expect(SHORT_HORIZON_MONTHS).toBe(36);
		expect(codes({ horizonMonths: 35 })).toContain('SHORT_HORIZON');
		expect(codes({ horizonMonths: 36 })).not.toContain('SHORT_HORIZON');
		expect(codes({ horizonMonths: null })).not.toContain('SHORT_HORIZON');
	});
	it('3년 안에 쓸 돈', () => {
		const w = buildGoalWarnings({ ...calm, fundsNeededWithin3y: 12_345_678 });
		expect(w.map((x) => x.code)).toContain('NEEDS_WITHIN_3Y');
		expect(w[0].message).toContain('12,345,678원');
		expect(codes({ fundsNeededWithin3y: 0 })).not.toContain('NEEDS_WITHIN_3Y');
	});
	it('비상금: 없음 / 모자람(경계) / 모름', () => {
		expect(EMERGENCY_MIN_MONTHS).toBe(3);
		expect(codes({ emergency: { cash: 0, monthlyExpense: 2e6 } })).toEqual(['EMERGENCY_NONE']);
		expect(codes({ emergency: { cash: 5_999_999, monthlyExpense: 2e6 } })).toEqual([
			'EMERGENCY_LOW'
		]);
		expect(codes({ emergency: { cash: 6_000_000, monthlyExpense: 2e6 } })).toEqual([]);
		expect(codes({ emergency: { cash: null, monthlyExpense: 2e6 } })).toEqual([
			'EMERGENCY_UNKNOWN'
		]);
		expect(codes({ emergency: { cash: 1e7, monthlyExpense: null } })).toEqual([
			'EMERGENCY_UNKNOWN'
		]);
		expect(codes({ emergency: { cash: 1e7, monthlyExpense: 0 } })).toEqual(['EMERGENCY_UNKNOWN']);
	});
	it('기준 개월 수는 바꿀 수 있다', () => {
		expect(codes({ emergency: { cash: 8e6, monthlyExpense: 2e6 }, emergencyMinMonths: 6 })).toEqual(
			['EMERGENCY_LOW']
		);
	});
	it('심각도 순서: block → warn → info', () => {
		const w = buildGoalWarnings({
			...calm,
			horizonMonths: 12,
			unreachable: true,
			alreadyMet: true,
			costsMissing: true,
			comprehensiveTaxRisk: true
		});
		expect(w.map((x) => x.severity)).toEqual(['block', 'warn', 'warn', 'info', 'info']);
		expect(w[0].code).toBe('UNREACHABLE');
	});
	it('환율·물가 없음은 block, 종합과세는 계산하지 않았다고 말한다', () => {
		const w = buildGoalWarnings({
			...calm,
			fxMissing: true,
			inflationMissing: true,
			comprehensiveTaxRisk: true
		});
		expect(
			w
				.filter((x) => x.severity === 'block')
				.map((x) => x.code)
				.sort()
		).toEqual(['FX_MISSING', 'INFLATION_MISSING']);
		expect(w.find((x) => x.code === 'COMPREHENSIVE_TAX')!.message).toContain('넣지 않았어요');
	});
	it('wonText', () => {
		expect(wonText(1234567.4)).toBe('1,234,567원');
	});
});

describe('비상금 기준 개월 수 검증(L-2)', () => {
	const base = {
		horizonMonths: 60,
		fundsNeededWithin3y: null,
		emergency: { cash: 4_000_000, monthlyExpense: 2_000_000 }
	};
	const codes = (m: unknown) =>
		buildGoalWarnings({ ...base, emergencyMinMonths: m as number }).map((w) => w.code);
	it('NaN·0·음수·Infinity·너무 큰 값·숫자 아님은 무시하고 기본 3개월로 판단(경고가 조용히 사라지지 않는다)', () => {
		for (const bad of [NaN, 0, -3, Infinity, -Infinity, 121, '6' as unknown])
			expect(codes(bad)).toContain('EMERGENCY_LOW');
	});
	it('유효한 값은 그대로: 0.5, 2(2개월치면 부족하지 않음), 120', () => {
		expect(codes(2)).not.toContain('EMERGENCY_LOW');
		expect(codes(6)).toContain('EMERGENCY_LOW');
		expect(isValidEmergencyMinMonths(0.5)).toBe(true);
		expect(isValidEmergencyMinMonths(120)).toBe(true);
		expect(isValidEmergencyMinMonths(121)).toBe(false);
	});
	it('기본값은 3이고 안내 문구에 임시 표기가 없다', () => {
		expect(EMERGENCY_MIN_MONTHS).toBe(3);
		const msg = buildGoalWarnings({
			...base,
			emergency: { cash: 1_000_000, monthlyExpense: 2_000_000 }
		}).find((w) => w.code === 'EMERGENCY_LOW')!.message;
		expect(msg).toContain('기준 3개월');
		expect(msg).not.toContain('임시');
	});
	it('환율 변화 미입력 경고(info)', () => {
		const w = buildGoalWarnings({ ...base, fxChangeMissing: true }).find(
			(x) => x.code === 'FX_CHANGE_MISSING'
		)!;
		expect(w.severity).toBe('info');
		expect(w.message).toContain('0%');
	});
});
