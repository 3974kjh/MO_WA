/**
 * 리뷰 L-A·Nit-C(08730af4): 하드로드(hydration) 순서에서 주소 정리.
 * SvelteKit은 첫 렌더(onMount·$effect 포함)를 마친 뒤 afterNavigate를 부르고, 그다음에야 라우터가 준비된다.
 * 그 전에 replaceState를 부르면 운영에서는 `reading '$set'`, 개발에서는 'before router is initialized' 예외가 나고 주소가 안 바뀐다.
 * 이 흉내는 그 순서를 그대로 재현한다: 준비 전 replaceState는 기록만 하고(early) 버린다.
 */
import { DEFAULT_CRITERIA } from '$lib/realestate/criteria';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync } from 'svelte';
import { buildComplexMapModel, type ComplexRow } from '$lib/maps/points';
import { hist } from './history.mock.svelte';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({
	started: false,
	early: [] as string[],
	after: new Set<() => void>(),
	replaceState: vi.fn<(url: string, state: App.PageState) => void>(),
	invalidateAll: vi.fn(async () => {}),
	goto: vi.fn(async () => {})
}));
vi.mock('$app/navigation', async () => {
	const { onMount } = await import('svelte');
	return {
		replaceState: (u: string, s: App.PageState) => nav.replaceState(u, s),
		invalidateAll: nav.invalidateAll,
		goto: nav.goto,
		pushState: vi.fn(),
		// SvelteKit처럼 마운트 때 등록만 하고, 부르는 것은 하드로드 흉내(hydrate)가 한다
		afterNavigate: (fn: () => void) =>
			onMount(() => {
				nav.after.add(fn);
				return () => nav.after.delete(fn);
			})
	};
});
vi.mock('$app/state', async () => ({ page: (await import('./history.mock.svelte')).page }));

const ID1 = '00000000-0000-4000-8000-000000000001';
const ID2 = '00000000-0000-4000-8000-000000000002';
const NOGEO = '00000000-0000-4000-8000-000000000004';
const UNKNOWN = '00000000-0000-4000-8000-0000000000ff';
const row = (o: Partial<ComplexRow>): ComplexRow => ({
	id: ID1,
	name: '가단지',
	sido: '경기도',
	sigungu: '파주시',
	address: '경기도 파주시 샘플로 1',
	lat: 37.7,
	lng: 126.73,
	households: 3042,
	built_year: 2020,
	main_type: '59㎡대',
	total_score: 78.6,
	rating: 4,
	is_target: true,
	roles: ['target'],
	...o
});
const ROWS = [
	row({}),
	row({ id: ID2, name: '나단지', lat: 37.71, total_score: 60, rating: 3 }),
	row({ id: NOGEO, name: '라단지', lat: null, lng: null })
];
const dataFor = (href: string) => {
	const q = new URL(href, 'http://localhost').searchParams;
	return {
		title: '부동산',
		query: { tab: q.get('tab') ?? 'brief', c: q.get('c') },
		loadedAt: '2026-11-28T12:00:00Z',
		todayKst: '2026-12-04',
		briefs: [],
		trend: null,
		trendQuery: { src: 'reb', cad: 'weekly', metric: 'sale' },
		criteria: {
			value: DEFAULT_CRITERIA,
			isDefault: true,
			updatedAt: null,
			updatedBy: null,
			error: false
		},
		error: null,
		priceError: null,
		mapKeyId: null,
		...buildComplexMapModel(ROWS, [])
	} as never;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 하드로드: 렌더(onMount·$effect) → 마이크로태스크 → afterNavigate 콜백 → 라우터 준비 */
async function hydrate(path: string) {
	hist.reset(path);
	nav.started = false;
	const r = render(Page, { data: dataFor(path) });
	flushSync();
	await Promise.resolve();
	// B6: 지도 탭은 지연 청크 — 라우터가 준비되기 *전에* 지도 탭이 마운트된 경우(가장 위험한 순서)를 그대로 시험한다
	if (/[?&]tab=map\b/.test(path))
		await vi.waitFor(() => expect(document.querySelector('.rm')).not.toBeNull(), { timeout: 5000 });
	for (const fn of [...nav.after]) fn();
	nav.started = true;
	await sleep(60);
	flushSync();
	return r;
}
const addr = () => new URL(hist.address, 'http://localhost').searchParams;
const subnavSel = (tab: string) =>
	new URL(
		(
			[...document.querySelectorAll('.subnav a')].find(
				(a) => new URL((a as HTMLAnchorElement).href).searchParams.get('tab') === tab
			) as HTMLAnchorElement
		).href
	).searchParams.get('sel');
const pressed = () =>
	[...document.querySelectorAll('[data-testid="complex-list"] [aria-pressed="true"]')].map(
		(b) => (b as HTMLElement).dataset.id
	);

beforeEach(() => {
	nav.early = [];
	nav.after.clear();
	nav.replaceState.mockReset();
	nav.replaceState.mockImplementation((u, s) => {
		if (!nav.started) {
			nav.early.push(u);
			return; // 운영에서는 여기서 예외 — 주소·page.state가 기록되지 않는다
		}
		hist.replaceState(u, s);
	});
});

describe('L-A: 하드로드에서 라우터 준비 전 replaceState 없음', () => {
	for (const [w, h] of [
		[390, 844],
		[1280, 900]
	] as const) {
		it(`${w}: 지도 탭 ?sel=<없는 단지>&go=1 → 준비 뒤 sel·go를 지우고 하위 탭 링크도 sel 없음`, async () => {
			await page.viewport(w, h);
			const r = await hydrate(`/realestate?tab=map&sel=${UNKNOWN}&go=1`);
			expect(nav.early).toEqual([]);
			expect(addr().get('sel')).toBeNull();
			expect(addr().get('go')).toBeNull();
			expect(subnavSel('watch')).toBeNull();
			expect(subnavSel('map')).toBeNull();
			r.unmount();
		});
	}

	it('관심 단지 탭 ?sel=<없는 단지>&go=1도 같다', async () => {
		await page.viewport(1280, 900);
		const r = await hydrate(`/realestate?tab=watch&sel=${UNKNOWN}&go=1`);
		expect(nav.early).toEqual([]);
		expect(addr().get('sel')).toBeNull();
		expect(addr().get('go')).toBeNull();
		r.unmount();
	});

	it('지도를 못 쓰는(키 없음) 지도 탭의 아는 단지 도착 ?sel=&go=1: 선택은 남고 go만 지운다(마운트 때 쓰기도 준비 뒤로)', async () => {
		await page.viewport(1280, 900);
		const r = await hydrate(`/realestate?tab=map&sel=${ID2}&go=1`);
		expect(nav.early).toEqual([]);
		expect(pressed()).toEqual([ID2]);
		expect(addr().get('sel')).toBe(ID2);
		expect(addr().get('go')).toBeNull();
		r.unmount();
	});
});

describe('Nit-C: 쓸 수 없는 sel은 주소에서 지운다', () => {
	beforeEach(async () => {
		await page.viewport(1280, 900);
	});
	it('형식 밖 sel(+go)', async () => {
		const r = await hydrate('/realestate?tab=map&sel=%3Cscript%3E&go=1');
		expect(nav.early).toEqual([]);
		expect(addr().get('sel')).toBeNull();
		expect(addr().get('go')).toBeNull();
		r.unmount();
	});
	for (const tab of ['map', 'watch']) {
		it(`${tab} 탭: go 없는 없는 단지 sel`, async () => {
			const r = await hydrate(`/realestate?tab=${tab}&sel=${UNKNOWN}`);
			expect(addr().get('sel')).toBeNull();
			expect(subnavSel('map')).toBeNull();
			r.unmount();
		});
	}
	it('아는 단지 sel(go 없음)은 그대로 — 주소를 다시 쓰지 않는다', async () => {
		const r = await hydrate(`/realestate?tab=map&sel=${ID1}`);
		expect(nav.replaceState).not.toHaveBeenCalled();
		expect(addr().get('sel')).toBe(ID1);
		expect(pressed()).toEqual([ID1]);
		r.unmount();
	});
	it('단지 탭이 아니면(브리핑) 건드리지 않는다', async () => {
		const r = await hydrate(`/realestate?tab=brief&sel=${UNKNOWN}`);
		expect(nav.replaceState).not.toHaveBeenCalled();
		r.unmount();
	});
});
