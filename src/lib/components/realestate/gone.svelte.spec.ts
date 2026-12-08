/**
 * t520u 없어진 매물 화면: 관심 단지·청약 카드, 지도 목록·범례·핀이 '회색·취소선·맨 아래'로 그려지는지.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComplexItem, LocatedItem } from '$lib/maps/points';
import { createPinEl } from '$lib/maps/pinDom';
import { buildSubsModel } from '$lib/realestate/subs';
import ComplexList from './ComplexList.svelte';
import MapLegend from './MapLegend.svelte';
import SubsTab from './SubsTab.svelte';
import WatchTab from './WatchTab.svelte';

const mk = (id: string, name: string, o: Partial<ComplexItem> = {}): ComplexItem => ({
	id,
	rank: 1,
	name,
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
	naverUrl: 'https://map.naver.com/p/search/x',
	...o
});
const LIVE = mk('l1', '살아있는단지');
const GONE = mk('g1', '없어진단지', {
	gone: true,
	goneNote: '12월 5일까지 확인',
	tier: 'top',
	score: 99
});

describe('t520u 관심 단지 탭', () => {
	it('맨 위에 n월 n일 기준·없어진 수, 없어진 단지는 별도 묶음 맨 아래 · 취소선 카드', async () => {
		const { container } = render(WatchTab, {
			items: [LIVE, GONE],
			syncAsOf: '2026-12-08',
			mapHref: () => '#'
		});
		const top = container.querySelector('[data-testid="watch-asof"]')!;
		expect(top.textContent).toContain('12월 8일 기준');
		expect(top.textContent).toContain('없어진 매물 1곳');
		const heads = [...container.querySelectorAll('section h2')].map((h) =>
			h.textContent!.replace(/\s+/g, ' ').trim()
		);
		expect(heads.at(-1)).toMatch(/^없어진 매물 1곳/);
		expect(heads).toHaveLength(2);
		const cards = [...container.querySelectorAll('[data-testid="watch-card"]')];
		expect(cards.map((c) => c.classList.contains('gone'))).toEqual([false, true]);
		expect(cards[1].textContent).toContain('12월 5일까지 확인');
		const name = cards[1].querySelector('.clamp')!;
		expect(getComputedStyle(name).textDecorationLine).toBe('line-through');
		expect(getComputedStyle(cards[1]).opacity).toBe('0.62');
		expect(getComputedStyle(cards[0].querySelector('.clamp')!).textDecorationLine).toBe('none');
	});

	it('완료 기록이 없으면 기준 줄도 없어진 묶음도 없다', async () => {
		const { container } = render(WatchTab, { items: [LIVE], mapHref: () => '#' });
		expect(container.querySelector('[data-testid="watch-asof"]')).toBeNull();
		expect(container.querySelectorAll('section')).toHaveLength(1);
	});
});

describe('t520u 지도 탭 목록·범례·핀', () => {
	it('목록 행: 없어진 매물은 회색·취소선 · 읽기 이름에 없어진 매물', async () => {
		const { container } = render(ComplexList, {
			items: [LIVE, GONE],
			selectedId: null,
			onselect: () => {}
		});
		const lis = [...container.querySelectorAll('li')];
		expect(lis.map((l) => l.classList.contains('gone'))).toEqual([false, true]);
		expect(getComputedStyle(lis[1].querySelector('.nm')!).textDecorationLine).toBe('line-through');
		expect(lis[1].querySelector('button')!.getAttribute('aria-label')).toContain('없어진 매물');
		expect(lis[1].textContent).toContain('12월 5일까지 확인');
	});

	it('범례: 없어진 매물 줄(개수 포함), 0이면 없음', async () => {
		const counts = { top: 0, target: 1, cand: 0, ref: 0 };
		const a = render(MapLegend, { counts, hidden: [], gone: 3, ontoggle: () => {} });
		const row = a.container.querySelector('[data-testid="legend-gone"]')!;
		expect(row.textContent).toContain('없어진 매물');
		expect(row.textContent).toContain('3');
		a.unmount();
		const b = render(MapLegend, { counts, hidden: [], ontoggle: () => {} });
		expect(b.container.querySelector('[data-testid="legend-gone"]')).toBeNull();
	});

	it('핀: gone 클래스 · 취소선(line) · 읽기 이름', () => {
		const pin = createPinEl({ ...GONE, lat: 37.7, lng: 126.7 } as LocatedItem, false);
		expect(pin.classList.contains('gone')).toBe(true);
		expect(pin.querySelectorAll('line.gx')).toHaveLength(1);
		expect(pin.getAttribute('aria-label')).toContain('없어진 매물');
		const live = createPinEl({ ...LIVE, lat: 37.7, lng: 126.7 } as LocatedItem, false);
		expect(live.classList.contains('gone')).toBe(false);
		expect(live.querySelector('line')).toBeNull();
	});
});

describe('t520u 청약 탭', () => {
	const rows = [
		{
			id: 'a',
			external_id: 'a',
			name: '진행공고',
			sido: '경기도',
			sigungu: '파주시',
			households: 300,
			apply_start: '2026-12-08',
			apply_end: '2026-12-10',
			announce_date: '2026-12-17',
			price_range: '5억~6억',
			link: 'https://www.applyhome.co.kr/x',
			last_seen_date: '2026-12-08'
		},
		{
			id: 'b',
			external_id: 'b',
			name: '사라진공고',
			sido: null,
			sigungu: null,
			households: null,
			apply_start: '2026-12-08',
			apply_end: '2026-12-10',
			announce_date: null,
			price_range: null,
			link: null,
			last_seen_date: '2026-12-06'
		}
	];
	it('기준일 · 접수 중 카드 · 없어진 공고는 맨 아래 묶음에 취소선', async () => {
		const model = buildSubsModel(rows, '2026-12-08', '2026-12-08');
		const { container } = render(SubsTab, { model });
		expect(container.querySelector('[data-testid="subs-asof"]')!.textContent).toContain(
			'12월 8일 기준'
		);
		const cards = [...container.querySelectorAll('[data-testid="sub-card"]')];
		expect(cards.map((c) => c.getAttribute('data-gone'))).toEqual(['false', 'true']);
		expect(cards[0].textContent).toContain('접수 중');
		expect(cards[0].querySelector('a')!.getAttribute('rel')).toContain('noopener');
		expect(cards[1].textContent).toContain('12월 6일까지 확인');
		expect(getComputedStyle(cards[1].querySelector('.nm')!).textDecorationLine).toBe(
			'line-through'
		);
		expect(container.querySelector('[data-testid="subs-gone"]')).not.toBeNull();
	});
});
