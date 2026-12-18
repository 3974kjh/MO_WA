/**
 * 리뷰 M1: 하위 탭 캐시 키에 거래유형(deal)이 들어가야 한다.
 * 관심 단지(매매) → 지도(매매) → 관심 단지(매매) → 전세 → 지도 를 누르면
 * 먼저 받아 둔 매매 지도 캐시로 얕게 옮겨 가며 ?deal=jeonse 가 빠지면 안 된다.
 */
import { DEFAULT_CRITERIA } from '$lib/realestate/criteria';
import { DEFAULT_JEONSE_CRITERIA } from '$lib/realestate/jeonseCriteria';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { buildComplexMapModel, type ComplexRow } from '$lib/maps/points';
import { pushState, goto } from '$app/navigation';
import Page from './+page.svelte';

const pageMock = vi.hoisted(() => ({
	url: new URL('http://localhost/realestate?tab=watch'),
	state: {} as Record<string, unknown>
}));
vi.mock('$app/navigation', async () => {
	const { onMount } = await import('svelte');
	return {
		replaceState: vi.fn(),
		invalidateAll: vi.fn(async () => {}),
		goto: vi.fn(async () => {}),
		pushState: vi.fn(),
		afterNavigate: (fn: () => void) => onMount(() => fn())
	};
});
vi.mock('$app/state', () => ({ page: pageMock }));

const row = (id: string, name: string): ComplexRow => ({
	id,
	name,
	sido: '서울특별시',
	sigungu: '강서구',
	address: null,
	lat: 37.55,
	lng: 126.85,
	households: 800,
	built_year: 2015,
	main_type: '59㎡대',
	total_score: 70,
	rating: 3,
	is_target: true,
	roles: ['target']
});
const SALE = '00000000-0000-4000-8000-000000000001';
const JEON = '00000000-0000-4000-8000-0000000000f1';
const data = (tab: string, deal: 'sale' | 'jeonse') =>
	({
		title: '부동산',
		query: { tab, c: null, deal },
		loadedAt: '2026-12-18T12:00:00Z',
		todayKst: '2026-12-18',
		error: null,
		priceError: null,
		mapKeyId: null,
		briefs: [],
		trend: null,
		subs: null,
		weekly: null,
		budget: null,
		trendQuery: { src: 'reb', cad: 'weekly', metric: 'sale' },
		criteria: {
			value: DEFAULT_CRITERIA,
			isDefault: true,
			updatedAt: null,
			updatedBy: null,
			error: false
		},
		deal,
		jeonseCriteria: deal === 'jeonse' ? { value: DEFAULT_JEONSE_CRITERIA, isDefault: true } : null,
		...buildComplexMapModel(
			[deal === 'jeonse' ? row(JEON, '전세샘플') : row(SALE, '매매샘플')],
			[
				{
					complex_id: deal === 'jeonse' ? JEON : SALE,
					as_of: '2026-12-18',
					med_price: 38000
				}
			]
		)
	}) as never;

const tabLink = (label: string) =>
	[...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="부동산 하위 탭"] a')].find(
		(a) => a.textContent?.trim() === label
	)!;

async function arrive(
	rerender: (p: { data: never }) => Promise<void>,
	tab: string,
	deal: 'sale' | 'jeonse'
) {
	const search = `?tab=${tab}${deal === 'jeonse' ? '&deal=jeonse' : ''}`;
	pageMock.url = new URL('http://localhost/realestate' + search);
	pageMock.state = {};
	history.replaceState(null, '', '/realestate' + search);
	await rerender({ data: data(tab, deal) });
}

beforeEach(() => {
	vi.mocked(pushState).mockClear();
	vi.mocked(goto).mockClear();
	pageMock.state = {};
});

describe('리뷰 M1: 하위 탭 캐시와 거래유형', () => {
	it('매매 지도를 먼저 봤어도 전세 관심 단지 → 지도는 매매 지도 캐시를 쓰지 않고 전세 지도 주소로 간다', async () => {
		pageMock.url = new URL('http://localhost/realestate?tab=watch');
		history.replaceState(null, '', '/realestate?tab=watch');
		const { rerender } = render(Page, { data: data('watch', 'sale') });
		// 관심 단지(매매) → 지도(매매): 캐시 없음 → goto
		tabLink('지도').click();
		expect(goto).toHaveBeenLastCalledWith('/realestate?tab=map', expect.anything());
		await arrive(rerender, 'map', 'sale');
		// 지도(매매) → 관심 단지(매매)
		tabLink('관심 단지').click();
		await arrive(rerender, 'watch', 'sale');
		// 전세(링크 이동) → 관심 단지(전세)
		await arrive(rerender, 'watch', 'jeonse');
		vi.mocked(pushState).mockClear();
		vi.mocked(goto).mockClear();
		// 전세 → 지도
		const href = tabLink('지도').getAttribute('href')!;
		expect(href).toBe('/realestate?tab=map&deal=jeonse');
		tabLink('지도').click();
		const shallowUrls = vi.mocked(pushState).mock.calls.map((c) => String(c[0]));
		expect(shallowUrls).not.toContain('/realestate?tab=map');
		expect(goto).toHaveBeenCalledWith('/realestate?tab=map&deal=jeonse', expect.anything());
	});

	it('같은 거래유형 안에서는 먼저 본 탭 캐시로 얕게 돌아간다(기존 동작 유지)', async () => {
		pageMock.url = new URL('http://localhost/realestate?tab=watch&deal=jeonse');
		history.replaceState(null, '', '/realestate?tab=watch&deal=jeonse');
		const { rerender } = render(Page, { data: data('watch', 'jeonse') });
		tabLink('지도').click();
		await arrive(rerender, 'map', 'jeonse');
		tabLink('관심 단지').click();
		const shallowUrls = vi.mocked(pushState).mock.calls.map((c) => String(c[0]));
		expect(shallowUrls).toContain('/realestate?tab=watch&deal=jeonse');
	});
});
