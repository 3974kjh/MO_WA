/** B10: Skeleton의 `.sub`(첨자 유틸: line-height 0)가 보조 줄을 0 높이로 접던 문제 — 전역 app.css가 줄 높이를 되돌린다 */
import '../../app.css';
import { afterEach, describe, expect, it } from 'vitest';

const made: HTMLElement[] = [];
function add(html: string): HTMLElement {
	const host = document.createElement('div');
	host.innerHTML = html;
	document.body.append(host);
	made.push(host);
	return host;
}
afterEach(() => {
	while (made.length) made.pop()!.remove();
});

describe('전역 .sub 줄 높이', () => {
	it('line-height를 따로 정하지 않은 블록 .sub는 접히지 않는다(예전: 높이 0, 글자가 다음 줄과 겹침)', () => {
		const h = add(
			'<p style="font-size:13px"><span class="sub" style="display:block">보조 줄</span></p>'
		);
		const el = h.querySelector<HTMLElement>('.sub')!;
		expect(getComputedStyle(el).lineHeight).not.toBe('0px');
		expect(el.getBoundingClientRect().height).toBeGreaterThan(12);
	});

	it('줄 높이는 글자 크기에 비례한다(unitless 1.4)', () => {
		const h = add('<span class="sub" style="display:block;font-size:20px">큰 보조 줄</span>');
		expect(getComputedStyle(h.firstElementChild!).lineHeight).toBe('28px');
	});

	it('컴포넌트가 line-height를 직접 정하면 그 값이 이긴다(범위 지정 클래스가 더 구체적)', () => {
		const h = add(
			'<style>.sub.own{line-height:1.2rem}</style><span class="sub own" style="display:block">직접 지정</span>'
		);
		expect(getComputedStyle(h.querySelector('.own')!).lineHeight).toBe('19.2px');
	});

	it('font-size·vertical-align은 그대로 둔다(컴포넌트 디자인이 그 값에 맞춰져 있음)', () => {
		const h = add('<span class="sub">첨자</span>');
		const c = getComputedStyle(h.firstElementChild!);
		expect(c.verticalAlign).toBe('sub');
		expect(c.fontSize).toBe('12px');
	});
});
