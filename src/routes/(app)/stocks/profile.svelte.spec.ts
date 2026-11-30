/**
 * 묶음5b B-5 /stocks 보드: 리포트 요약 열(의견 · 12M 지수 대비 · 오래됨). 요약이 없으면 열 자체가 없다.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { kstToday } from '$lib/stocks/view';
import Page from './+page.svelte';

const row = (o: Record<string, unknown> = {}) => ({
	ticker: '035420',
	name: 'NAVER',
	market: 'KRX',
	kind: 'hold',
	currency: 'KRW',
	price: 200,
	change_pct: -1.2,
	as_of: kstToday(),
	qty: 10,
	avg_price: 100,
	value_krw: 2000,
	trigger_price: null,
	trigger_direction: 'below',
	watch_only: false,
	planned: false,
	memo: null,
	report: null,
	...o
});
const data = (o: Record<string, unknown> = {}) =>
	({
		title: '종목',
		query: { q: '', f: 'all', sort: 'default' },
		loadedAt: '2026-11-28T00:00:00Z',
		error: null,
		reportsError: null,
		rows: [],
		drafts: [],
		...o
	}) as never;
const q = (sel: string) => document.querySelector(sel);

describe('묶음5b /stocks 리포트 열', () => {
	it('요약이 없으면(테이블 적용 전 포함) 열 없음', () => {
		const r = render(Page, { data: data({ rows: [row()] }) });
		const th = [...document.querySelectorAll('th')].map((t) => t.textContent);
		expect(th).not.toContain('의견');
		expect(th).not.toContain('12M 지수 대비');
		r.unmount();
	});
	it('의견·12M 지수 대비·오래됨 표기, 요약 없는 종목은 —', () => {
		const r = render(Page, {
			data: data({
				rows: [row(), row({ ticker: '005930', name: '삼성전자' })],
				profiles: {
					'035420': { stance: '보유 유지', rel12m_pp: -3.25, bench: '코스피', stale: true }
				}
			})
		});
		const th = [...document.querySelectorAll('th')].map((t) => t.textContent);
		expect(th).toEqual(expect.arrayContaining(['의견', '12M 지수 대비']));
		const cells = [...document.querySelectorAll('td[data-label="의견"]')].map((t) => t.textContent);
		expect(cells[0]).toContain('보유 유지');
		expect(cells[0]).toContain('오래됨');
		expect(cells[1]).toContain('—');
		expect(q('td[data-label="12M 지수 대비"]')?.textContent).toContain('−3.3%p');
		expect(document.querySelector('svg.spark, .sparkline')).toBeNull();
		r.unmount();
	});
});
