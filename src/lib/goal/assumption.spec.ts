import { describe, expect, it } from 'vitest';
import { futureValue } from './math';
import { breachShareOf } from './verdict';
import { ASSUMPTION_SEED, sampleMonths, simulateAssumed, type AssetAssumption } from './assumption';

const one = (annualRate: number, volatility: number): AssetAssumption[] => [
	{ weight: 1, annualRate, volatility }
];

function run(args: Parameters<typeof simulateAssumed>[0]) {
	const r = simulateAssumed(args);
	if (!r.ok) throw new Error('expected ok');
	return r.run;
}

describe('sampleMonths', () => {
	it('짧으면 모든 달, 길면 0과 마지막 달을 포함해 61개 이내', () => {
		expect(sampleMonths(3)).toEqual([0, 1, 2, 3]);
		expect(sampleMonths(60)).toHaveLength(61);
		const long = sampleMonths(361);
		expect(long[0]).toBe(0);
		expect(long.at(-1)).toBe(361);
		expect(long.length).toBeLessThanOrEqual(61);
		expect(long.every((m, i) => i === 0 || m > long[i - 1])).toBe(true);
	});
	it('잘못된 개월 수는 빈 배열', () => {
		expect(sampleMonths(0)).toEqual([]);
		expect(sampleMonths(1.5)).toEqual([]);
	});
});

describe('simulateAssumed', () => {
	it('변동성 0이면 math.futureValue와 정확히 같고 모든 백분위가 같다', () => {
		const r = run({ start: 1_000_000, monthly: 100_000, months: 36, assets: one(0.07, 0) });
		const fv = futureValue({ start: 1_000_000, monthly: 100_000, annualRate: 0.07, months: 36 });
		expect(r.final.p5).toBeCloseTo(fv, 4);
		expect(r.final.p50).toBeCloseTo(fv, 4);
		expect(r.final.p90).toBeCloseTo(fv, 4);
		expect(r.points[0]).toEqual({ month: 0, p10: 1_000_000, p50: 1_000_000, p90: 1_000_000 });
		expect(Math.max(...r.drawdowns)).toBe(0);
	});
	it('같은 입력·같은 시드면 같은 결과, 시드가 다르면 달라진다', () => {
		const a = run({ start: 1e6, monthly: 1e5, months: 24, assets: one(0.07, 0.2) });
		const b = run({ start: 1e6, monthly: 1e5, months: 24, assets: one(0.07, 0.2) });
		const c = run({
			start: 1e6,
			monthly: 1e5,
			months: 24,
			assets: one(0.07, 0.2),
			seed: ASSUMPTION_SEED + 1
		});
		expect(b.final).toEqual(a.final);
		expect(c.final.p50).not.toBe(a.final.p50);
	});
	it('백분위 순서(p5 ≤ p10 ≤ p50 ≤ p90)와 시작점 일치', () => {
		const r = run({ start: 5e6, monthly: 0, months: 120, assets: one(0.08, 0.18) });
		expect(r.final.p5).toBeLessThanOrEqual(r.final.p10);
		expect(r.final.p10).toBeLessThanOrEqual(r.final.p50);
		expect(r.final.p50).toBeLessThanOrEqual(r.final.p90);
		for (const p of r.points) {
			expect(p.p10).toBeLessThanOrEqual(p.p50);
			expect(p.p50).toBeLessThanOrEqual(p.p90);
		}
		expect(r.points[0].p50).toBe(5e6);
		expect(r.points.at(-1)!.month).toBe(120);
	});
	it('기댓값이 기대수익률과 맞는다(1000경로 표본 오차 안): 평균 경로 ≈ futureValue', () => {
		const r = run({ start: 1e7, monthly: 0, months: 12, assets: one(0.1, 0.15), paths: 4000 });
		// 평균은 따로 안 내보내므로 중앙값이 평균보다 약간 낮은 로그정규 성질로 범위를 확인
		const fv = futureValue({ start: 1e7, monthly: 0, annualRate: 0.1, months: 12 });
		expect(r.final.p50).toBeGreaterThan(fv * 0.95);
		expect(r.final.p50).toBeLessThan(fv * 1.02);
	});
	it('변동성이 크면 폭이 넓고, 같은 기대수익률에서 중앙값이 낮아진다', () => {
		const lo = run({ start: 1e7, monthly: 0, months: 120, assets: one(0.07, 0.1) });
		const hi = run({ start: 1e7, monthly: 0, months: 120, assets: one(0.07, 0.3) });
		expect(hi.final.p90 - hi.final.p10).toBeGreaterThan(lo.final.p90 - lo.final.p10);
		expect(hi.final.p50).toBeLessThan(lo.final.p50);
	});
	it('낙폭: 변동성이 크면 한도 초과 비율이 커진다(breachShareOf 연결)', () => {
		const lo = run({ start: 1e6, monthly: 0, months: 120, assets: one(0.07, 0.08) });
		const hi = run({ start: 1e6, monthly: 0, months: 120, assets: one(0.07, 0.35) });
		const a = breachShareOf(Array.from(lo.drawdowns), 0.3)!;
		const b = breachShareOf(Array.from(hi.drawdowns), 0.3)!;
		expect(b).toBeGreaterThan(a);
		expect(a).toBeLessThan(0.05);
		expect(b).toBeGreaterThan(0.5);
	});
	it('낙폭은 적립과 무관하다(수익률 지수 기준)', () => {
		const a = run({ start: 1e6, monthly: 0, months: 60, assets: one(0.07, 0.25) });
		const b = run({ start: 1e6, monthly: 5e5, months: 60, assets: one(0.07, 0.25) });
		expect(Array.from(b.drawdowns)).toEqual(Array.from(a.drawdowns));
	});
	it('코어·위성은 같은 충격을 공유(상관 1): 변동성이 가중 평균에 가깝다', () => {
		const mix: AssetAssumption[] = [
			{ weight: 0.8, annualRate: 0.07, volatility: 0.15 },
			{ weight: 0.2, annualRate: 0.07, volatility: 0.45 }
		];
		const m = run({ start: 1e6, monthly: 0, months: 60, assets: mix });
		const core = run({ start: 1e6, monthly: 0, months: 60, assets: one(0.07, 0.15) });
		const sat = run({ start: 1e6, monthly: 0, months: 60, assets: one(0.07, 0.45) });
		const spread = (x: typeof m) => x.final.p90 - x.final.p10;
		expect(spread(m)).toBeGreaterThan(spread(core));
		expect(spread(m)).toBeLessThan(spread(sat));
	});
	it('입력 거부: 개월 수·비중 합·음수·범위', () => {
		const bad = (a: Partial<Parameters<typeof simulateAssumed>[0]>) =>
			simulateAssumed({ start: 1, monthly: 0, months: 12, assets: one(0.05, 0.1), ...a });
		expect(bad({ months: 0 })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ months: 601 })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ months: 12.5 })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ start: -1 })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ assets: [] })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ assets: [{ weight: 0.9, annualRate: 0.05, volatility: 0.1 }] })).toEqual({
			ok: false,
			reason: 'INVALID_INPUT'
		});
		expect(bad({ assets: one(-1, 0.1) })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ assets: one(0.05, -0.1) })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ assets: one(0.05, 6) })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(bad({ paths: 5 })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
	});
});
