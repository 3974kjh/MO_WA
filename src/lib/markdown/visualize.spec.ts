import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** t478: 시각화는 HTML 문자열을 다시 해석하지 않는다(sanitize 결과 노드만 옮기고 글자는 textContent로). */
const FILES = ['./visualize.ts', '../diagram/svg.ts', '../diagram/layout.ts'];
describe('visualize.ts·diagram: HTML 문자열 해석 금지', () => {
	it.each(FILES)(
		'%s: innerHTML·outerHTML·insertAdjacentHTML·DOMParser·createContextualFragment·document.write를 쓰지 않는다',
		(f) => {
			const src = readFileSync(new URL(f, import.meta.url), 'utf8')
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
				'setAttribute("on',
				'href'
			])
				expect(src).not.toContain(bad);
		}
	);
	it('diagram/svg.ts: 요소는 SVG 이름공간 고정 태그, 속성 이름은 코드 상수(on*·href·style 없음)', () => {
		const src = readFileSync(new URL('../diagram/svg.ts', import.meta.url), 'utf8');
		const tags = [...src.matchAll(/el\(doc, '([a-z]+)'/g)].map((m) => m[1]);
		for (const t of tags)
			expect([
				'svg',
				'title',
				'desc',
				'defs',
				'marker',
				'polygon',
				'path',
				'rect',
				'text',
				'circle',
				'g',
				'line',
				'tspan'
			]).toContain(t);
		// 동적 속성 이름 금지: setAttribute(k, …)는 el()의 Object.entries(고정 키 객체) 한 곳만
		expect([...src.matchAll(/\.setAttribute\(/g)]).toHaveLength(2);
		expect(src).toContain("p.setAttribute('marker-end'");
		expect(src).not.toMatch(/['"]on[a-z]+['"]\s*:/);
		expect(src).not.toMatch(/['"]style['"]\s*:/);
	});
	it('setAttribute는 고정 이름(data-vz·aria-hidden·tabindex 없음)만', () => {
		const src = readFileSync(new URL('./visualize.ts', import.meta.url), 'utf8');
		const names = [...src.matchAll(/setAttribute\('([^']+)'/g)].map((m) => m[1]);
		expect(new Set(names)).toEqual(new Set(['data-vz', 'aria-hidden', 'data-vz-done']));
	});
});
