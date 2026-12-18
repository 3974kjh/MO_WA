/**
 * re-deal-type: 관심 단지·지도 탭의 매매/전세 전환(링크), 전세 기준 줄, 전세 빈 상태, 전세가 라벨.
 */
import { DEFAULT_CRITERIA } from '$lib/realestate/criteria';
import { DEFAULT_JEONSE_CRITERIA } from '$lib/realestate/jeonseCriteria';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { buildComplexMapModel, type ComplexRow } from '$lib/maps/points';
import Page from './+page.svelte';

const pageMock = vi.hoisted(() => ({
	url: new URL('http://localhost/realestate?tab=watch'),
	state: {}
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

const row = (o: Partial<ComplexRow>): ComplexRow => ({
	id: '00000000-0000-4000-8000-000000000001',
	name: '전세샘플',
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
	roles: ['target'],
	...o
});
const data = (tab: string, deal: 'sale' | 'jeonse', rows: ComplexRow[]) =>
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
		...buildComplexMapModel(rows, [
			{ complex_id: '00000000-0000-4000-8000-000000000001', as_of: '2026-12-18', med_price: 38000 }
		])
	}) as never;
const toggle = () => document.querySelector('[data-testid="deal-toggle"]');
const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';

describe('re-deal-type 매매/전세 전환', () => {
	it('관심 단지 탭: 기본 매매, 전환 링크는 deal=jeonse', () => {
		pageMock.url = new URL('http://localhost/realestate?tab=watch');
		render(Page, { data: data('watch', 'sale', [row({})]) });
		const links = [...toggle()!.querySelectorAll('a')];
		expect(links.map((a) => a.textContent?.trim())).toEqual(['매매', '전세']);
		expect(links[0].getAttribute('aria-current')).toBe('true');
		expect(links[1].getAttribute('href')).toContain('deal=jeonse');
		expect(document.querySelector('[data-testid="jeonse-criteria"]')).toBeNull();
		expect(text()).toContain('실거래 중앙값');
	});
	it('관심 단지 탭 전세: 전세 기준(서울 · 4억 이하)·전세가 라벨, 매수 기준 줄 숨김', () => {
		pageMock.url = new URL('http://localhost/realestate?tab=watch&deal=jeonse');
		render(Page, { data: data('watch', 'jeonse', [row({})]) });
		const links = [...toggle()!.querySelectorAll('a')];
		expect(links[1].getAttribute('aria-current')).toBe('true');
		expect(links[0].getAttribute('href')).not.toContain('deal=');
		expect(document.querySelector('[data-testid="jeonse-criteria"]')?.textContent).toContain(
			'서울 · 4억 이하'
		);
		expect(document.querySelector('[data-testid="criteria-summary"]')).toBeNull();
		expect(text()).toContain('전세가');
	});
	it('전세 0건: 전세 빈 상태', () => {
		pageMock.url = new URL('http://localhost/realestate?tab=watch&deal=jeonse');
		render(Page, { data: data('watch', 'jeonse', []) });
		expect(text()).toContain('전세 관심 단지가 아직 없어요');
		expect(toggle()).not.toBeNull();
	});
	it('지도 탭 전세 0건: 전환과 전세 빈 상태', () => {
		pageMock.url = new URL('http://localhost/realestate?tab=map&deal=jeonse');
		render(Page, { data: data('map', 'jeonse', []) });
		expect(text()).toContain('지도에 표시할 전세 단지가 없어요');
		const links = [...toggle()!.querySelectorAll('a')];
		expect(links[1].getAttribute('href')).toContain('tab=map');
	});
	it('브리핑 탭에는 전환이 없다', () => {
		pageMock.url = new URL('http://localhost/realestate?tab=brief');
		render(Page, { data: data('brief', 'sale', []) });
		expect(toggle()).toBeNull();
	});
});
