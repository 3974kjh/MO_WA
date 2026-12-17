/**
 * $state.snapshot을 쓰면 Svelte의 깊은 복사 코드가 모든 화면이 나눠 쓰는 런타임 묶음(홈 첫 로드 포함)에 들어간다
 * (G4에서 홈 gzip +225B). 폼 값처럼 원시값만 있는 객체는 { ...obj }로 얕게 복사한다.
 */
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('/src/**/*.{svelte,svelte.ts}', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

describe('공유 런타임 크기 가드', () => {
	it('소스 파일을 읽었다', () => {
		expect(Object.keys(sources).length).toBeGreaterThan(50);
	});
	it('$state.snapshot( 호출이 없다', () => {
		const hits = Object.entries(sources)
			.filter(([, src]) => /\$state\.snapshot\s*\(/.test(src))
			.map(([f]) => f);
		expect(hits).toEqual([]);
	});
});
