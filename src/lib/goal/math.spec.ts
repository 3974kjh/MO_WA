import { describe, expect, it } from 'vitest';
import {
	annualToMonthly,
	annuityFactor,
	bisectIncreasing,
	cagrFromTotal,
	fxAnnualChangeFromLevel,
	fxScenarioTable,
	futureValue,
	horizonMonths,
	kstDateOf,
	krwRateFromUsd,
	maxDrawdown,
	monthlyToAnnual,
	parseYmd,
	percentile,
	principalOf,
	requiredCagr,
	requiredMonthly,
	requiredUsdRate,
	resolveTargetAmount,
	toNominal,
	toReal,
	totalFromCagr,
	usdToKrw
} from './math';

describe('날짜: 기준일은 항상 오늘(KST), 보유 기간은 꽉 찬 달', () => {
	it('kstDateOf: UTC 15:00 이후는 KST 다음 날', () => {
		expect(kstDateOf(new Date('2026-12-17T14:59:59Z'))).toBe('2026-12-17');
		expect(kstDateOf(new Date('2026-12-17T15:00:00Z'))).toBe('2026-12-18');
	});
	it('parseYmd: 형식·달력 검사(윤년 2/29)', () => {
		expect(parseYmd('2028-02-29')).toEqual({ y: 2028, m: 2, d: 29 });
		expect(parseYmd('2027-02-29')).toBeNull();
		expect(parseYmd('2026-13-01')).toBeNull();
		expect(parseYmd('2026-1-1')).toBeNull();
	});
	it('horizonMonths: 정확히 N년·월 경계', () => {
		expect(horizonMonths('2026-12-18', '2036-12-18')).toEqual({ ok: true, months: 120, years: 10 });
		expect(horizonMonths('2026-12-18', '2027-01-17')).toMatchObject({
			ok: false,
			reason: 'UNDER_ONE_MONTH'
		});
		expect(horizonMonths('2026-12-18', '2027-01-18')).toMatchObject({ ok: true, months: 1 });
		expect(horizonMonths('2026-12-18', '2027-12-17')).toMatchObject({ ok: true, months: 11 });
	});
	it('horizonMonths: 달 끝 처리(1/31→2/28 = 1개월), 과거·같은 날·잘못된 날짜 거부', () => {
		expect(horizonMonths('2027-01-31', '2027-02-28')).toMatchObject({ ok: true, months: 1 });
		expect(horizonMonths('2027-01-30', '2027-02-28')).toMatchObject({ ok: true, months: 1 });
		expect(horizonMonths('2027-01-29', '2027-02-27')).toMatchObject({ ok: false });
		expect(horizonMonths('2026-12-18', '2026-12-18')).toEqual({ ok: false, reason: 'NOT_FUTURE' });
		expect(horizonMonths('2026-12-18', '2025-01-01')).toEqual({ ok: false, reason: 'NOT_FUTURE' });
		expect(horizonMonths('2026-12-18', '2027-02-30')).toEqual({
			ok: false,
			reason: 'INVALID_DATE'
		});
	});
});

describe('수익률 변환', () => {
	it('월 ↔ 연 왕복', () => {
		expect(monthlyToAnnual(annualToMonthly(0.07))).toBeCloseTo(0.07, 12);
		expect(annualToMonthly(0)).toBe(0);
		expect(() => annualToMonthly(-1)).toThrow(RangeError);
	});
	it('총 수익률 ↔ CAGR: 손으로 푼 값', () => {
		expect(cagrFromTotal(0.1, 1)).toBeCloseTo(0.1, 12);
		expect(cagrFromTotal(0.21, 2)).toBeCloseTo(0.1, 12); // 1.1^2 = 1.21
		expect(cagrFromTotal(0.5, 3)).toBeCloseTo(0.14471424255333187, 12);
		expect(totalFromCagr(0.1, 2)).toBeCloseTo(0.21, 12);
		expect(cagrFromTotal(-1, 3)).toBeNull();
		expect(cagrFromTotal(0.1, 0)).toBeNull();
		expect(totalFromCagr(NaN, 3)).toBeNull();
	});
	it('음수 수익률도 변환된다', () => {
		expect(cagrFromTotal(-0.19, 2)).toBeCloseTo(-0.1, 12); // 0.9^2 = 0.81
	});
});

describe('futureValue (매월 말 적립)', () => {
	it('적립 0·1년·10% → 정확히 10%', () => {
		expect(futureValue({ start: 1_000_000, monthly: 0, annualRate: 0.1, months: 12 })).toBeCloseTo(
			1_100_000,
			6
		);
	});
	it('수익률 0%: 시작 + 적립 × 개월', () => {
		expect(futureValue({ start: 500_000, monthly: 100_000, annualRate: 0, months: 12 })).toBe(
			1_700_000
		);
		expect(annuityFactor(0, 36)).toBe(36);
	});
	it('손으로 계산한 값(파이썬 독립 계산과 대조)', () => {
		expect(futureValue({ start: 0, monthly: 100_000, annualRate: 0.12, months: 12 })).toBeCloseTo(
			1_264_649.7908353189,
			4
		);
		expect(
			futureValue({ start: 1_000_000, monthly: 100_000, annualRate: 0.07, months: 60 })
		).toBeCloseTo(8_522_137.505708404, 4);
		expect(
			futureValue({ start: 5_000_000, monthly: 0, annualRate: 0.05, months: 120 })
		).toBeCloseTo(8_144_473.133887257, 4);
	});
	it('아주 작은 수익률에서도 0% 값에 연속(수치 안정)', () => {
		const z = futureValue({ start: 1e6, monthly: 1e5, annualRate: 0, months: 120 });
		const t = futureValue({ start: 1e6, monthly: 1e5, annualRate: 1e-9, months: 120 });
		expect(Math.abs(t - z) / z).toBeLessThan(1e-6);
	});
	it('수익률이 오르면 값이 단조 증가, 적립이 늘면 증가', () => {
		let prev = -Infinity;
		for (let r = -0.5; r <= 1; r += 0.05) {
			const v = futureValue({ start: 1e6, monthly: 1e5, annualRate: r, months: 60 });
			expect(v).toBeGreaterThan(prev);
			prev = v;
		}
	});
	it('principalOf', () => {
		expect(principalOf(1_000_000, 100_000, 60)).toBe(7_000_000);
	});
});

describe('bisectIncreasing', () => {
	it('범위 밖이면 below/above', () => {
		const f = (x: number) => x * 2;
		expect(bisectIncreasing(f, 10, 0, 100)).toMatchObject({ status: 'ok' });
		expect(bisectIncreasing(f, -1, 0, 100)).toEqual({ status: 'below' });
		expect(bisectIncreasing(f, 1000, 0, 100)).toEqual({ status: 'above' });
	});
	it('x = target/2', () => {
		const r = bisectIncreasing((x) => x * 2, 10, 0, 100);
		expect(r.status === 'ok' && r.x).toBeCloseTo(5, 12);
	});
});

describe('requiredCagr', () => {
	it('0원 적립·1년·목표가 +10% → 필요 수익률 10%', () => {
		const r = requiredCagr({ start: 1_000_000, monthly: 0, months: 12, target: 1_100_000 });
		expect(r).toMatchObject({ ok: true, alreadyMet: false });
		expect(r.ok && r.rate).toBeCloseTo(0.1, 10);
	});
	it('손으로 푼 값(파이썬 이분법과 대조)', () => {
		const a = requiredCagr({
			start: 10_000_000,
			monthly: 1_000_000,
			months: 120,
			target: 200_000_000
		});
		expect(a.ok && a.rate).toBeCloseTo(0.07848032769780444, 9);
		const b = requiredCagr({ start: 0, monthly: 500_000, months: 60, target: 50_000_000 });
		expect(b.ok && b.rate).toBeCloseTo(0.2119793552675634, 9);
	});
	it('왕복: 구한 수익률로 다시 굴리면 목표와 1원 안', () => {
		for (const [s, m, n, t] of [
			[1e7, 1e6, 120, 2e8],
			[0, 3e5, 36, 2e7],
			[5e7, 0, 240, 5e8],
			[2e7, 5e5, 12, 3e7]
		]) {
			const r = requiredCagr({ start: s, monthly: m, months: n, target: t });
			expect(r.ok).toBe(true);
			if (r.ok) {
				expect(
					Math.abs(futureValue({ start: s, monthly: m, annualRate: r.rate, months: n }) - t)
				).toBeLessThan(1);
			}
		}
	});
	it('이미 달성: 0%로도 닿으면 필요 수익률 ≤ 0, alreadyMet', () => {
		const r = requiredCagr({ start: 10_000_000, monthly: 100_000, months: 12, target: 5_000_000 });
		expect(r.ok && r.alreadyMet).toBe(true);
		expect(r.ok && r.rate).toBeLessThanOrEqual(0);
		const eq = requiredCagr({ start: 1_000_000, monthly: 100_000, months: 12, target: 2_200_000 });
		expect(eq.ok && Math.abs(eq.rate)).toBeLessThan(1e-9);
		expect(eq.ok && eq.alreadyMet).toBe(true);
	});
	it('필요 수익률은 월 적립이 늘수록 단조 감소(속성)', () => {
		let prev = Infinity;
		for (const m of [0, 1e5, 2e5, 5e5, 1e6, 2e6]) {
			const r = requiredCagr({ start: 1e7, monthly: m, months: 120, target: 3e8 });
			expect(r.ok).toBe(true);
			if (r.ok) {
				expect(r.rate).toBeLessThan(prev);
				prev = r.rate;
			}
		}
	});
	it('필요 수익률은 기간이 길수록 감소, 목표가 클수록 증가', () => {
		const a = requiredCagr({ start: 1e7, monthly: 1e5, months: 60, target: 1e8 });
		const b = requiredCagr({ start: 1e7, monthly: 1e5, months: 120, target: 1e8 });
		const c = requiredCagr({ start: 1e7, monthly: 1e5, months: 120, target: 2e8 });
		expect(a.ok && b.ok && c.ok).toBe(true);
		if (a.ok && b.ok && c.ok) {
			expect(b.rate).toBeLessThan(a.rate);
			expect(c.rate).toBeGreaterThan(b.rate);
		}
	});
	it('경계·오류: 기간 0, 자본 없음, 음수, 닿을 수 없음', () => {
		expect(requiredCagr({ start: 1e6, monthly: 0, months: 0, target: 2e6 })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
		expect(requiredCagr({ start: 0, monthly: 0, months: 12, target: 2e6 })).toEqual({
			ok: false,
			reason: 'NO_CAPITAL'
		});
		expect(requiredCagr({ start: -1, monthly: 0, months: 12, target: 2e6 })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
		expect(requiredCagr({ start: 1e6, monthly: 0, months: 12, target: 0 })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
		expect(requiredCagr({ start: 1e6, monthly: 0, months: 12, target: NaN })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
		expect(requiredCagr({ start: 1e6, monthly: 0, months: 12, target: 1e9 })).toEqual({
			ok: false,
			reason: 'UNREACHABLE'
		});
		expect(requiredCagr({ start: 1e9, monthly: 0, months: 1, target: 1 })).toEqual({
			ok: false,
			reason: 'TARGET_BELOW_RANGE'
		});
	});
});

describe('requiredMonthly (닫힌 식)', () => {
	it('손으로 푼 값', () => {
		const r = requiredMonthly({
			start: 10_000_000,
			annualRate: 0.07,
			months: 120,
			target: 200_000_000
		});
		expect(r).toMatchObject({ ok: true, alreadyMet: false });
		expect(r.ok && r.monthly).toBeCloseTo(1_054_233.623377231, 3);
	});
	it('역산 왕복 오차 < 1원', () => {
		for (const [s, r, n, t] of [
			[1e7, 0.07, 120, 2e8],
			[0, 0.0, 60, 6e7],
			[3e6, -0.02, 36, 5e7],
			[0, 0.15, 12, 1e7]
		]) {
			const m = requiredMonthly({ start: s, annualRate: r, months: n, target: t });
			expect(m.ok && !m.alreadyMet).toBe(true);
			if (m.ok)
				expect(
					Math.abs(futureValue({ start: s, monthly: m.monthly, annualRate: r, months: n }) - t)
				).toBeLessThan(1);
		}
	});
	it('이미 달성이면 0, 입력 오류 거부', () => {
		expect(requiredMonthly({ start: 1e8, annualRate: 0.05, months: 12, target: 5e7 })).toEqual({
			ok: true,
			monthly: 0,
			alreadyMet: true
		});
		expect(requiredMonthly({ start: 1e6, annualRate: -1, months: 12, target: 5e7 })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
		expect(requiredMonthly({ start: 1e6, annualRate: 0.05, months: 0, target: 5e7 })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
	});
	it('수익률이 오를수록 필요 월 적립액은 줄어든다', () => {
		let prev = Infinity;
		for (const r of [-0.05, 0, 0.03, 0.07, 0.12]) {
			const m = requiredMonthly({ start: 1e7, annualRate: r, months: 120, target: 3e8 });
			expect(m.ok).toBe(true);
			if (m.ok) {
				expect(m.monthly).toBeLessThan(prev);
				prev = m.monthly;
			}
		}
	});
});

describe('목표 → 명목 금액, 물가', () => {
	const base = { start: 10_000_000, monthly: 500_000, months: 120 };
	it('금액 목표: 명목은 그대로, 실질이면 물가만큼 키운다', () => {
		expect(
			resolveTargetAmount({ ...base, target: { kind: 'amount', amount: 3e8 }, inflation: null })
		).toEqual({ ok: true, nominalAmount: 3e8 });
		const r = resolveTargetAmount({
			...base,
			target: { kind: 'amount', amount: 1e8, real: true },
			inflation: 0.03
		});
		expect(r.ok && r.nominalAmount).toBeCloseTo(1e8 * 1.03 ** 10, 4);
	});
	it('실질 목표인데 물가가 없으면 숫자를 만들지 않는다', () => {
		expect(
			resolveTargetAmount({
				...base,
				target: { kind: 'amount', amount: 1e8, real: true },
				inflation: null
			})
		).toEqual({ ok: false, reason: 'INFLATION_MISSING' });
	});
	it('연 수익률 목표: 그 수익률로 굴린 만기 금액. 실질이면 (1+실질)(1+물가)−1', () => {
		const nom = resolveTargetAmount({
			...base,
			target: { kind: 'annualReturn', rate: 0.07 },
			inflation: null
		});
		expect(nom.ok && nom.nominalAmount).toBeCloseTo(futureValue({ ...base, annualRate: 0.07 }), 4);
		const real = resolveTargetAmount({
			...base,
			target: { kind: 'annualReturn', rate: 0.04, real: true },
			inflation: 0.03
		});
		expect(real.ok && real.nominalAmount).toBeCloseTo(
			futureValue({ ...base, annualRate: 1.04 * 1.03 - 1 }),
			4
		);
	});
	it('총 수익률 목표: 원금 × (1+총수익률)', () => {
		const t = resolveTargetAmount({
			...base,
			target: { kind: 'totalReturn', rate: 0.5 },
			inflation: null
		});
		expect(t.ok && t.nominalAmount).toBeCloseTo(70_000_000 * 1.5, 6); // 1천만 + 50만 × 120 = 7천만
		const loss = resolveTargetAmount({
			...base,
			target: { kind: 'totalReturn', rate: -0.2 },
			inflation: null
		});
		expect(loss.ok && loss.nominalAmount).toBeCloseTo(56_000_000, 6);
	});
	it('잘못된 입력 거부', () => {
		expect(
			resolveTargetAmount({ ...base, target: { kind: 'amount', amount: -1 }, inflation: null })
		).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(
			resolveTargetAmount({ ...base, target: { kind: 'totalReturn', rate: -1 }, inflation: null })
		).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(
			resolveTargetAmount({
				...base,
				months: 0,
				target: { kind: 'amount', amount: 1 },
				inflation: null
			})
		).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(
			resolveTargetAmount({ ...base, target: { kind: 'amount', amount: 1 }, inflation: 5 })
		).toEqual({ ok: false, reason: 'INVALID_INPUT' });
	});
	it('toNominal ↔ toReal 왕복', () => {
		expect(toReal(toNominal(1e8, 0.025, 7), 0.025, 7)).toBeCloseTo(1e8, 4);
	});
});

describe('달러 자산·환율 시나리오', () => {
	it('usdToKrw: 환율이 없으면 숫자를 만들지 않는다', () => {
		expect(usdToKrw(1000, 1400)).toEqual({ ok: true, value: 1_400_000 });
		expect(usdToKrw(1000, null)).toEqual({ ok: false, reason: 'FX_MISSING' });
		expect(usdToKrw(1000, 0)).toEqual({ ok: false, reason: 'FX_MISSING' });
		expect(usdToKrw(1000, NaN)).toEqual({ ok: false, reason: 'FX_MISSING' });
	});
	it('원화 수익률 = (1+달러)(1+환율)−1, 필요 달러 수익률은 그 역', () => {
		expect(krwRateFromUsd(0.1, 0.05)).toBeCloseTo(0.155, 12);
		expect(requiredUsdRate(0.155, 0.05)).toBeCloseTo(0.1, 12);
		expect(requiredUsdRate(0.07, 0)).toBeCloseTo(0.07, 12);
		expect(requiredUsdRate(0.07, -1)).toBeNull();
	});
	it('환율이 내리면(원화 강세) 달러 자산이 더 벌어야 한다', () => {
		const rows = fxScenarioTable(0.07, [-0.03, 0, 0.03]);
		expect(rows.map((r) => r.fxAnnualChange)).toEqual([-0.03, 0, 0.03]);
		expect(rows[0].requiredUsdRate).toBeGreaterThan(rows[1].requiredUsdRate);
		expect(rows[1].requiredUsdRate).toBeGreaterThan(rows[2].requiredUsdRate);
	});
	it('목표일 환율 수준 → 연 환율 변화', () => {
		expect(fxAnnualChangeFromLevel(1000, 1210, 2)).toBeCloseTo(0.1, 12);
		expect(fxAnnualChangeFromLevel(0, 1200, 2)).toBeNull();
		expect(fxAnnualChangeFromLevel(1400, 1400, 0)).toBeNull();
	});
});

describe('분포 도우미', () => {
	it('percentile: 선형 보간·경계', () => {
		const v = [1, 2, 3, 4, 5];
		expect(percentile(v, 0)).toBe(1);
		expect(percentile(v, 0.5)).toBe(3);
		expect(percentile(v, 1)).toBe(5);
		expect(percentile(v, 0.75)).toBe(4);
		expect(percentile([1, 2], 0.5)).toBe(1.5);
		expect(percentile([7], 0.9)).toBe(7);
		expect(percentile([], 0.5)).toBeNull();
		expect(percentile(v, 1.1)).toBeNull();
	});
	it('maxDrawdown: 고점 대비 최대 하락', () => {
		expect(maxDrawdown([1, 1.2, 0.9, 1.5, 1.05])).toBeCloseTo(0.3, 12); // 1.5 → 1.05
		expect(maxDrawdown([1, 2, 3])).toBe(0);
		expect(maxDrawdown([1])).toBe(0);
		expect(maxDrawdown([])).toBeNull();
		expect(maxDrawdown([1, 0, 2])).toBeNull();
	});
});
