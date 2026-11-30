/**
 * 렌더 성능 회귀 경보(Workers CPU 한도). 시간 측정이라 CPU 부하에 민감해 기본 vitest 스위트에서 뺐다(리뷰 I-10).
 * 필요할 때 `pnpm test:perf`로 돌린다(vite.config.ts의 perf 프로젝트, MOWA_PERF=1일 때만 생김, 재시도 2회).
 */
import { describe, expect, it } from 'vitest';
import { GLOSSARY } from '$lib/content/glossary';
import { largeBriefing } from '$lib/fixtures/report';
import { renderReport } from './render';

describe('성능 (Workers CPU 한도)', () => {
	it('40KB 브리핑 렌더 회귀 경보: 가장 빠른 회차 50ms·중앙값 100ms 미만', () => {
		const src = largeBriefing();
		expect(new TextEncoder().encode(src).length).toBeGreaterThanOrEqual(40 * 1024);
		for (let i = 0; i < 3; i++) renderReport(src, { glossary: GLOSSARY }); // 워밍업(JIT)
		const times: number[] = [];
		for (let i = 0; i < 9; i++) {
			const t0 = performance.now();
			const r = renderReport(src, { glossary: GLOSSARY });
			times.push(performance.now() - t0);
			expect(r.hasSplit).toBe(true);
		}
		times.sort((a, b) => a - b);
		const [min, median, max] = [times[0], times[4], times[8]];
		process.stdout.write(
			`[FE-15] 40KB render min ${min.toFixed(1)}ms · median ${median.toFixed(1)}ms · max ${max.toFixed(1)}ms\n`
		);
		// 병렬 테스트 워커 간섭이 있어 '가장 빠른 회차'로 한도(50ms)를 보고, 중앙값은 넉넉한 회귀 경보로만 쓴다.
		expect(min).toBeLessThan(50);
		expect(median).toBeLessThan(100);
	});
});
