/**
 * Low-1 입력 길이 상한: 1MB 입력은 파서를 돌리지 않으므로 빠르다 — hardening.spec.ts에서 시간 단언만 옮김.
 * 시간 측정이라 CPU 부하에 민감해 기본 vitest 스위트에서 뺐다(리뷰 Info-2, I-10과 같은 방식).
 * `pnpm test:perf`로 돌린다(vite.config.ts의 perf 프로젝트, MOWA_PERF=1일 때만 생김, 재시도 2회). 게이트 스크립트도 돌린다.
 */
import { describe, expect, it } from 'vitest';
import { renderReport } from './render';

describe('Low-1 입력 길이 상한: 시간', () => {
	it('1MB 입력은 파서를 돌리지 않고 바로 고정 문구: 20ms 안', () => {
		const src = '## 제목\n\n' + '가나다 <script>x</script> '.repeat(40_000);
		renderReport(src); // 워밍업
		const t0 = performance.now();
		const r = renderReport(src);
		expect(performance.now() - t0).toBeLessThan(20);
		expect(r.fallback).toBe('too-large');
	});
});
