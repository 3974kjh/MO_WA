import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** t478: 시각화는 HTML 문자열을 다시 해석하지 않는다(sanitize 결과 노드만 옮기고 글자는 textContent로). */
describe('visualize.ts: HTML 문자열 해석 금지', () => {
	it('innerHTML·outerHTML·insertAdjacentHTML·DOMParser·createContextualFragment·document.write를 쓰지 않는다', () => {
		const src = readFileSync(new URL('./visualize.ts', import.meta.url), 'utf8')
			.split('\n')
			.filter((l) => !/^\s*(\*|\/\/|\/\*\*)/.test(l))
			.join('\n');
		for (const bad of [
			'innerHTML',
			'outerHTML',
			'insertAdjacentHTML',
			'DOMParser',
			'createContextualFragment',
			'document.write',
			"setAttribute('style",
			'setAttribute("on'
		])
			expect(src).not.toContain(bad);
	});
	it('setAttribute는 고정 이름(data-vz·aria-hidden·tabindex 없음)만', () => {
		const src = readFileSync(new URL('./visualize.ts', import.meta.url), 'utf8');
		const names = [...src.matchAll(/setAttribute\('([^']+)'/g)].map((m) => m[1]);
		expect(new Set(names)).toEqual(new Set(['data-vz', 'aria-hidden', 'data-vz-done']));
	});
});
