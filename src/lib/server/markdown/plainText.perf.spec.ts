/**
 * plainText(I-6 읽기 경로 평문 대체) 최악 입력 시간 경보 — plainText.spec.ts에서 옮김.
 * 시간 측정이라 CPU 부하에 민감해 기본 vitest 스위트에서 뺐다(리뷰 Info-2, I-10과 같은 방식).
 * `pnpm test:perf`로 돌린다(vite.config.ts의 perf 프로젝트, MOWA_PERF=1일 때만 생김, 재시도 2회). 게이트 스크립트도 돌린다.
 */
import { describe, expect, it } from 'vitest';
import { PLAIN_MAX_BYTES, renderPlainText } from './plainText';

describe('renderPlainText: 시간', () => {
	it('64KB 최악 입력(꺾쇠·빈 줄·혼합·1MB 입력)도 선형: 20ms 안', () => {
		const worst = [
			'<'.repeat(PLAIN_MAX_BYTES),
			'\n'.repeat(PLAIN_MAX_BYTES),
			'&"\'<>\n'.repeat(11_000),
			'<'.repeat(1024 * 1024)
		];
		for (const w of worst) {
			let best = Infinity;
			for (let k = 0; k < 3; k++) {
				const t0 = performance.now();
				renderPlainText(w);
				best = Math.min(best, performance.now() - t0);
			}
			expect(best).toBeLessThan(20);
		}
	});
});
