/**
 * G8 확률 엔진 시간 경보. 시간 측정이라 기본 스위트에서 빼고 `pnpm test:perf`로만.
 * 실제 최장급 입력: S&P 500 TR 466개월(1988-02~2026-11), 목표 10년(120개월), 부트스트랩 10,000경로 + 구간 347개,
 * 코어·위성까지 두 벌. 웹 워커에서 돌지만 대체 경로(메인 스레드)도 1초 안이어야 한다(G8 계획).
 */
import { describe, expect, it } from 'vitest';
import { runHistory } from './engine';
import { noisy } from './testSeries';

describe('runHistory: 시간', () => {
	it('466개월·120개월 목표·10,000경로 + 코어·위성 두 벌이 1초 안', () => {
		const f = noisy(1, 0.008, 0.05);
		const g = noisy(2, 0.01, 0.09);
		const target = { first: '1988-02', r: Float64Array.from({ length: 466 }, (_, i) => f(i)) };
		const coresat = {
			first: '1988-02',
			r: Float64Array.from({ length: 466 }, (_, i) => 0.8 * f(i) + 0.2 * g(i))
		};
		const req = { key: 'perf', months: 120, start: 1e7, monthly: 1e6, target, coresat };
		runHistory(req); // JIT 예열
		let best = Infinity;
		for (let k = 0; k < 3; k++) {
			const t0 = performance.now();
			const r = runHistory(req);
			best = Math.min(best, performance.now() - t0);
			expect(r.boot!.n).toBe(10_000);
			expect(r.windows!.n).toBe(347);
		}
		expect(best).toBeLessThan(1000);
	});
});
