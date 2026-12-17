/**
 * B3-7 시세 추이는 "단지를 열었을 때만" 불러온다: 목록·지도 본문에는 요청이 없고, 관심 단지 점수 시트가 열릴 때만 그 단지 1건.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComplexItem } from '$lib/maps/points';
import ComplexInfo from './ComplexInfo.svelte';
import WatchTab from './WatchTab.svelte';

const base: ComplexItem = {
	id: '11111111-1111-4111-8111-111111111111',
	rank: 1,
	name: '시험단지',
	region: '경기도 파주시',
	address: null,
	lat: 37.7,
	lng: 126.7,
	households: 1000,
	builtYear: 2020,
	mainType: null,
	score: 70,
	rating: 3.5,
	tier: 'target',
	medPrice: 59600,
	priceAsOf: '2026-11-04',
	naverUrl: 'https://map.naver.com/p/search/x'
};
const item = base;
const empty = () =>
	new Response(JSON.stringify({ points: [], capped: false }), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});

afterEach(() => vi.restoreAllMocks());

describe('시세 추이 지연 조회', () => {
	it('기본(지도 카드·도킹 시트)은 요청도 그래프 자리도 없다', async () => {
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
		for (const part of ['all', 'body', 'sub', 'score'] as const) {
			const { container, unmount } = render(ComplexInfo, { item, part });
			await new Promise((r) => setTimeout(r, 30));
			expect(container.querySelector('[data-testid="history-slot"]')).toBeNull();
			expect(container.querySelector('[data-testid="complex-history"]')).toBeNull();
			unmount();
		}
		expect(spy).not.toHaveBeenCalled();
	});

	it('history를 켠 시트는 그 단지 한 건만 불러온다', async () => {
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
		const { container } = render(ComplexInfo, { item, history: true });
		expect(container.querySelector('[data-testid="history-slot"]')).not.toBeNull();
		await vi.waitFor(() =>
			expect(container.querySelector('[data-testid="history-empty"]')).not.toBeNull()
		);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(String(spy.mock.calls[0]![0])).toBe(`/realestate/complex/${item.id}/history`);
	});

	it('관심 단지 목록만 그리면 요청 없음 — 카드를 눌러 시트를 열 때 그 단지만', async () => {
		const item = { ...base, id: '22222222-2222-4222-8222-222222222222' }; // 앞 시험의 60초 보관을 피한다
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
		const { container } = render(WatchTab, { items: [item], mapHref: () => '#' });
		await new Promise((r) => setTimeout(r, 30));
		expect(spy).not.toHaveBeenCalled();
		(container.querySelector('.opener') as HTMLButtonElement).click();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="history-empty"]')).not.toBeNull()
		);
		// 시트를 열면 이 단지의 시세 기록과 점수 근거를 한 번씩만 부른다(re-rationale)
		await vi.waitFor(() => expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2));
		const urls = spy.mock.calls.map((c) => String(c[0])).sort();
		expect(urls).toEqual([
			`/realestate/complex/${item.id}/history`,
			`/realestate/complex/${item.id}/rationale`
		]);
	});
});
