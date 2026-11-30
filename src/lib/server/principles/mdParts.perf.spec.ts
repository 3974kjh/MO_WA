/**
 * bHeadOf(/principles A/B 분리 판정) 시간 경보 — 후속 4 L-4. 시간 측정이라 기본 스위트에서 빼고 `pnpm test:perf`로만.
 * 예전(전체 파싱)은 링크·강조·표 199KB에서 16~47ms(코드 리뷰 cpu-l4). 블록 파서 + 제목만 인라인이면 인라인이 많은 문서도
 * 블록 파싱 비용만 든다.
 */
import { describe, expect, it } from 'vitest';
import { bHeadOf } from './mdParts';

const AB = (s: string) => `# A. 요약\n\n${s}\n\n# B. 상세 근거\n\n${s}`;
const best = (f: () => unknown) => {
	let b = Infinity;
	for (let k = 0; k < 5; k++) {
		const t0 = performance.now();
		f();
		b = Math.min(b, performance.now() - t0);
	}
	return b;
};

describe('bHeadOf: 시간', () => {
	it('인라인이 많은 199KB(링크·강조·괄호)도 8ms 안(예전 전체 파싱 17~47ms)', () => {
		for (const d of [
			AB('[x](http://e.x) '.repeat(6000)),
			AB('*a **b _c `d'.repeat(8000)),
			AB('[[[[(((('.repeat(12000))
		]) {
			expect(bHeadOf(d)).not.toBeNull();
			expect(best(() => bHeadOf(d))).toBeLessThan(8);
		}
	});
});
