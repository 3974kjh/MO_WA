/**
 * R-2(§28-R1): 카드 폭 480 미만이면 쌓인 목록, 이상이면 표. mine이 전부 null이면 '내 시장관' 열·줄 없음.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { StockProfilePayload } from '$lib/stocks/profile';
import ProfileViews from './ProfileViews.svelte';

type V = StockProfilePayload['views'][number];
const v = (o: Partial<V> = {}): V => ({
	lens: 'social',
	label: '사회',
	mine: null,
	text: 'AI 지속 관점에서 검색 광고 회복',
	status: '일치',
	source: '리포트 11/28',
	...o
});
function mount(width: number, views: V[]) {
	const host = document.createElement('div');
	host.style.width = `${width}px`;
	document.body.appendChild(host);
	const r = render(ProfileViews, { target: host, props: { views } });
	const shown = (sel: string) => {
		const el = host.querySelector(sel);
		return !!el && getComputedStyle(el).display !== 'none';
	};
	return { host, r, shown, done: () => (r.unmount(), host.remove()) };
}

describe('ProfileViews R-2', () => {
	it('폭 390: 쌓인 목록(렌즈명 → 문장+칩 → 출처), 표 숨김', () => {
		const m = mount(390, [v(), v({ lens: 'policy', label: '정책', status: '상충' })]);
		expect(m.shown('[data-testid="views-stack"]')).toBe(true);
		expect(m.shown('[data-testid="views-table"]')).toBe(false);
		const li = m.host.querySelector('[data-testid="views-stack"] li')!;
		const ps = [...li.querySelectorAll('p')].map((p) => p.className.split(' ')[0]);
		expect(ps).toEqual(['lens', 'txt', 'src2']);
		expect(li.textContent).not.toContain('내 시장관');
		m.done();
	});
	it('폭 700: 표, mine 전부 null이면 내 시장관 열 없음', () => {
		const m = mount(700, [v(), v({ label: '정책' })]);
		expect(m.shown('[data-testid="views-table"]')).toBe(true);
		expect(m.shown('[data-testid="views-stack"]')).toBe(false);
		const th = [...m.host.querySelectorAll('thead th')].map((t) => t.textContent);
		expect(th).toEqual(['항목', '이 종목']);
		m.done();
	});
	it('mine 일부만 있으면 표는 열 유지(—), 목록은 그 행에만 내 시장관 줄', () => {
		const m = mount(390, [v({ mine: '금리 인하 기대' }), v({ label: '정책' })]);
		const lis = m.host.querySelectorAll('[data-testid="views-stack"] li');
		expect(lis[0].textContent).toContain('내 시장관');
		expect(lis[1].textContent).not.toContain('내 시장관');
		const th = [...m.host.querySelectorAll('thead th')].map((t) => t.textContent);
		expect(th).toContain('내 시장관');
		m.done();
	});
});
