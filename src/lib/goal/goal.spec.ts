import { describe, expect, it } from 'vitest';
import { analyzeGoal } from './goal';
import { futureValue } from './math';

const base = {
	asOf: '2026-12-18',
	targetDate: '2036-12-18',
	start: 10_000_000,
	monthly: 1_000_000,
	inflation: null
};

describe('analyzeGoal', () => {
	it('금액 목표: 기간·원금·필요 수익률(세전)', () => {
		const a = analyzeGoal({ ...base, target: { kind: 'amount', amount: 200_000_000 } });
		expect(a.ok).toBe(true);
		if (!a.ok) return;
		expect(a.months).toBe(120);
		expect(a.years).toBe(10);
		expect(a.principal).toBe(130_000_000);
		expect(a.requiredNominalCagr).toBeCloseTo(0.07848032769780444, 9);
		expect(a.requiredRealCagr).toBeNull(); // 물가를 모르면 실질 수익률을 만들지 않는다
		expect(a.targetReal).toBeNull();
		expect(a.alreadyMet).toBe(false);
		expect(a.unreachable).toBe(false);
	});
	it('물가 입력이 있으면 실질 필요 수익률 = (1+명목)/(1+물가) − 1', () => {
		const a = analyzeGoal({
			...base,
			inflation: 0.03,
			target: { kind: 'amount', amount: 200_000_000 }
		});
		expect(a.ok && a.requiredRealCagr).toBeCloseTo(1.0784803276978 / 1.03 - 1, 9);
		expect(a.ok && a.targetReal).toBeCloseTo(200_000_000 / 1.03 ** 10, 3);
	});
	it('실질 목표: 목표 금액이 물가만큼 커져 필요 수익률이 오른다', () => {
		const nom = analyzeGoal({
			...base,
			inflation: 0.03,
			target: { kind: 'amount', amount: 200_000_000 }
		});
		const real = analyzeGoal({
			...base,
			inflation: 0.03,
			target: { kind: 'amount', amount: 200_000_000, real: true }
		});
		expect(nom.ok && real.ok).toBe(true);
		if (nom.ok && real.ok)
			expect(real.requiredNominalCagr!).toBeGreaterThan(nom.requiredNominalCagr!);
	});
	it('연 수익률 목표: 필요 수익률이 목표 수익률과 같다(왕복)', () => {
		const a = analyzeGoal({ ...base, target: { kind: 'annualReturn', rate: 0.06 } });
		expect(a.ok && a.requiredNominalCagr).toBeCloseTo(0.06, 9);
	});
	it('총 수익률 목표 + 가정 수익률로 월 적립 역산', () => {
		const a = analyzeGoal({
			...base,
			target: { kind: 'totalReturn', rate: 0.5 },
			assumedAnnualRate: 0.05
		});
		expect(a.ok).toBe(true);
		if (!a.ok) return;
		expect(a.targetNominal).toBeCloseTo(130_000_000 * 1.5, 4);
		const m = a.requiredMonthlyAtAssumed!;
		expect(
			Math.abs(
				futureValue({ start: base.start, monthly: m, annualRate: 0.05, months: 120 }) -
					a.targetNominal
			)
		).toBeLessThan(1);
	});
	it('가정 수익률이 없으면 월 적립 역산을 만들지 않는다', () => {
		const a = analyzeGoal({ ...base, target: { kind: 'amount', amount: 2e8 } });
		expect(a.ok && a.requiredMonthlyAtAssumed).toBeNull();
	});
	it('이미 달성·도달 불가 플래그', () => {
		const met = analyzeGoal({ ...base, target: { kind: 'amount', amount: 50_000_000 } });
		expect(met.ok && met.alreadyMet).toBe(true);
		const un = analyzeGoal({ ...base, target: { kind: 'amount', amount: 1e20 } });
		expect(un.ok && un.unreachable).toBe(true);
		expect(un.ok && un.requiredNominalCagr).toBeNull();
	});
	it('실패 이유를 그대로 돌려준다', () => {
		expect(
			analyzeGoal({ ...base, targetDate: '2026-12-18', target: { kind: 'amount', amount: 1 } })
		).toEqual({ ok: false, reason: 'NOT_FUTURE' });
		expect(
			analyzeGoal({ ...base, targetDate: '2026-12-30', target: { kind: 'amount', amount: 1 } })
		).toEqual({ ok: false, reason: 'UNDER_ONE_MONTH' });
		expect(
			analyzeGoal({ ...base, targetDate: 'abc', target: { kind: 'amount', amount: 1 } })
		).toEqual({ ok: false, reason: 'INVALID_DATE' });
		expect(analyzeGoal({ ...base, target: { kind: 'amount', amount: 1e8, real: true } })).toEqual({
			ok: false,
			reason: 'INFLATION_MISSING'
		});
		expect(
			analyzeGoal({ ...base, start: 0, monthly: 0, target: { kind: 'amount', amount: 1e8 } })
		).toEqual({ ok: false, reason: 'NO_CAPITAL' });
		expect(analyzeGoal({ ...base, start: -5, target: { kind: 'amount', amount: 1e8 } })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
	});
});
