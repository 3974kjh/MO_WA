/**
 * 리뷰 M-1(5174e1a5) 회귀: 선택(sel)과 주소·history가 어긋나지 않는다.
 * 모든 테스트는 ?sel= 없는 주소에서 시작하고, 반응형 history 흉내(history.mock.svelte.ts)로
 * 얕은 replaceState(주소창·page.state만 바뀜)와 링크 이동·뒤로를 SvelteKit처럼 재현한다.
 * 지도 탭은 키가 없는 폴백(목록 행 = 핀 선택)으로 본다. 지도 핀 경로는 MapTab.link.svelte.spec.ts.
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
	replaceState: vi.fn<(url: string, state: App.PageState) => void>(),
	invalidateAll: vi.fn(async () => {}),
	goto: vi.fn(async () => {})
}));
vi.mock('$app/navigation', async () => {
	const { onMount } = await import('svelte');
	return {
		...nav,
		pushState: vi.fn(),
		afterNavigate: (fn: () => void) => onMount(() => fn())
	};
});
vi.mock('$app/state', async () => ({ page: (await import('./history.mock.svelte')).page }));

const ID1 = '00000000-0000-4000-8000-000000000001';
const ID2 = '00000000-0000-4000-8000-000000000002';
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
	row({ id: '00000000-0000-4000-8000-000000000003', name: '다단지', lat: 37.72, rating: 3 })
];
/** 주소(href)로 서버 load가 줄 data: query는 tab·c만 읽는다(sel·go는 화면 몫) */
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
const settle = async () => {
	flushSync();
	// B6: 지도 탭은 지연 청크라 처음 열 때 도착을 기다린다
	if (/[?&]tab=map\b/.test(String(hist.url)))
		await vi.waitFor(() => expect(document.querySelector('.rm')).not.toBeNull(), { timeout: 5000 });
	await sleep(60);
	flushSync();
};
type R = { rerender: (props: { data: never }) => unknown };
const start = async (path: string) => {
	hist.reset(path);
	const r = render(Page, { data: dataFor(path) });
	await settle();
	return r;
};
/** 링크 이동: 새 history 항목 + 새 load data */
const follow = async (r: R, href: string) => {
	hist.navigate(href);
	r.rerender({ data: dataFor(href) });
	await settle();
};
const back = async (r: R) => {
	hist.back();
	// 뒤로 간 항목의 load는 그 항목의 원래 주소(pageurl)로 돈다
	r.rerender({ data: dataFor(hist.url) });
	await settle();
};
const subnav = (tab: string) =>
	(
		[...document.querySelectorAll('.subnav a')].find(
			(a) => new URL((a as HTMLAnchorElement).href).searchParams.get('tab') === tab
		) as HTMLAnchorElement
	).href;
const listRow = (id: string) =>
	document.querySelector(`[data-testid="complex-list"] [data-id="${id}"]`) as HTMLButtonElement;
const pressed = () =>
	[...document.querySelectorAll('[data-testid="complex-list"] [aria-pressed="true"]')].map(
		(b) => (b as HTMLElement).dataset.id
	);
const card = (id: string) =>
	document.querySelector(`#w-${id} [data-testid="watch-card"]`) as HTMLElement;
const addr = () => new URL(hist.address, 'http://localhost').searchParams;

beforeEach(async () => {
	nav.replaceState.mockReset();
	nav.replaceState.mockImplementation((u, s) => hist.replaceState(u, s));
	await page.viewport(1280, 900);
});

describe('리뷰 M-1: 선택 ↔ 주소·history (처음 주소에 sel 없음)', () => {
	it('① 지도에서 핀(행)을 고른 뒤 하위 탭 [관심 단지]로 가도 그 단지가 선택돼 있다', async () => {
		const r = await start('/realestate?tab=map');
		listRow(ID2).click();
		await settle();
		expect(addr().get('sel')).toBe(ID2);
		const href = subnav('watch');
		expect(new URL(href).searchParams.get('sel')).toBe(ID2);
		await follow(r, href);
		expect(card(ID2).getAttribute('aria-current')).toBe('true');
		expect(addr().get('sel')).toBe(ID2);
		r.unmount();
	});

	it('② Esc 두 번으로 해제한 선택이 하위 탭 [지도]에서 되살아나지 않는다', async () => {
		await page.viewport(768, 900);
		const r = await start('/realestate?tab=watch');
		// 카드 → 지도 도착(실제 이동이라 page.url에 sel이 생긴다) → 하위 탭으로 관심 단지
		const go = card(ID2).querySelector('a.map') as HTMLAnchorElement;
		await follow(r, go.href);
		await follow(r, subnav('watch'));
		expect(card(ID2).getAttribute('aria-current')).toBe('true');
		// 선택 카드 재탭 → 시트, 시트 Esc, 한 번 더 Esc → 해제
		(card(ID2).querySelector('button.opener') as HTMLElement).click();
		flushSync();
		const dlg = document.querySelector('.sheet-root .sheet.open[role="dialog"]') as HTMLElement;
		dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await sleep(400);
		flushSync();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await settle();
		expect(card(ID2).getAttribute('aria-current')).toBeNull();
		expect(addr().get('sel')).toBeNull();
		const href = subnav('map');
		expect(new URL(href).searchParams.get('sel')).toBeNull();
		await follow(r, href);
		expect(pressed()).toEqual([]);
		r.unmount();
	});

	it('③ 핀(행) 선택 → [점수 근거 보기] → 뒤로: 주소창과 선택이 같다', async () => {
		await page.viewport(414, 896);
		const r = await start('/realestate?tab=map');
		listRow(ID2).click();
		await settle();
		const link = [...document.querySelectorAll('[role="dialog"] a')].find(
			(a) => a.textContent === '점수 근거 보기'
		) as HTMLAnchorElement;
		await follow(r, link.href);
		expect(card(ID2).getAttribute('aria-current')).toBe('true');
		await back(r);
		expect(addr().get('sel')).toBe(ID2);
		expect(pressed()).toEqual([ID2]);
		r.unmount();
	});

	it('④ 카드→지도 도착 뒤 다른 행을 고르고 떠났다 돌아오면 새 선택이 남고 도착은 다시 재생되지 않는다', async () => {
		const r = await start('/realestate?tab=watch');
		const go = card(ID1).querySelector('a.map') as HTMLAnchorElement;
		await follow(r, go.href);
		expect(pressed()).toEqual([ID1]);
		expect(addr().get('go')).toBeNull();
		listRow(ID2).click();
		await settle();
		expect(addr().get('sel')).toBe(ID2);
		await follow(r, subnav('brief'));
		nav.replaceState.mockClear();
		await back(r);
		expect(pressed()).toEqual([ID2]);
		expect(addr().get('sel')).toBe(ID2);
		expect(addr().get('go')).toBeNull();
		// 도착 처리(주소 정리)가 다시 돌지 않는다
		expect(nav.replaceState).not.toHaveBeenCalled();
		r.unmount();
	});

	it('Nit: 옛 딥링크 ?c=로 연 점수 시트를 닫으면 주소의 c가 지워지고 뒤로 와도 다시 열리지 않는다', async () => {
		await page.viewport(768, 900);
		const r = await start(`/realestate?tab=watch&c=${ID2}`);
		expect(document.querySelector('[data-testid="score-sheet"]')).not.toBeNull();
		const dlg = document.querySelector('.sheet-root .sheet.open[role="dialog"]') as HTMLElement;
		dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await sleep(400);
		flushSync();
		expect(addr().get('c')).toBeNull();
		await follow(r, subnav('brief'));
		await back(r);
		expect(document.querySelector('.sheet-root .sheet.open')).toBeNull();
		expect(addr().get('c')).toBeNull();
		r.unmount();
	});

	it('Nit-D: 지도 탭 옛 딥링크 ?c=에서 선택을 해제하고 떠났다 뒤로 오면 다시 선택되지 않는다', async () => {
		const r = await start(`/realestate?tab=map&c=${ID2}`);
		expect(pressed()).toEqual([ID2]);
		// 해제: 선택 단지의 등급을 끄면 선택이 풀린다 → 등급을 다시 켠다
		const chips = () => [...document.querySelectorAll('.rm-lc')] as HTMLButtonElement[];
		for (const c of chips()) {
			if (pressed().length === 0) break;
			c.click();
			await settle();
		}
		expect(pressed()).toEqual([]);
		for (const c of chips()) if (c.getAttribute('aria-pressed') === 'false') c.click();
		await settle();
		expect(pressed()).toEqual([]);
		expect(addr().get('sel')).toBeNull();
		await follow(r, subnav('brief'));
		await back(r);
		expect(pressed()).toEqual([]);
		r.unmount();
	});

	it('Nit-F: 지도 탭 ?c=에서 선택을 해제하면 주소의 c가 지워져 새로고침해도 다시 선택되지 않는다', async () => {
		let r = await start(`/realestate?tab=map&c=${ID2}`);
		expect(pressed()).toEqual([ID2]);
		const chips = () => [...document.querySelectorAll('.rm-lc')] as HTMLButtonElement[];
		for (const c of chips()) {
			if (pressed().length === 0) break;
			c.click();
			await settle();
		}
		for (const c of chips()) if (c.getAttribute('aria-pressed') === 'false') c.click();
		await settle();
		expect(pressed()).toEqual([]);
		expect(addr().get('c')).toBeNull();
		expect(addr().get('sel')).toBeNull();
		// 새로고침 = 지금 주소창으로 새 문서(page.state 없음)
		const reload = hist.address;
		r.unmount();
		r = await start(reload);
		expect(pressed()).toEqual([]);
		r.unmount();
	});

	it('Nit-F: 지도 탭 ?c=에서 다른 단지를 고르면 c 대신 sel만 남고 새로고침해도 그 단지', async () => {
		let r = await start(`/realestate?tab=map&c=${ID2}`);
		listRow(ID1).click();
		await settle();
		expect(addr().get('c')).toBeNull();
		expect(addr().get('sel')).toBe(ID1);
		const reload = hist.address;
		r.unmount();
		r = await start(reload);
		expect(pressed()).toEqual([ID1]);
		r.unmount();
	});
});
