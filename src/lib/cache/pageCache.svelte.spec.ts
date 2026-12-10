import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigating: { to: null as null | { url: URL } } }));
const invalidateAll = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('$app/state', () => nav);
vi.mock('$app/navigation', () => ({ invalidateAll }));

import {
	MAX_ENTRIES,
	MAX_ENTRY_BYTES,
	bindUser,
	clearAll,
	freshnessFor,
	handle,
	keyOf,
	normPage,
	scopeOf,
	start,
	whenIdle
} from './pageCache';
import { cachedHistory, fetchHistory } from '$lib/realestate/historyClient';

const EMAIL = 'someone@example.com';
const dataUrl = (path: string, qs = '') =>
	new URL(`${path.replace(/\/$/, '')}/__data.json${qs}`, location.href);
const body = (s: string) => JSON.stringify({ type: 'data', nodes: [{ type: 'data', data: s }] });
const res = (s: string, status = 200) =>
	new Response(s, { status, headers: { 'content-type': 'application/json' } });
const goingTo = (path: string, search = '') => {
	nav.navigating.to = { url: new URL(path + search, location.href) };
};
const pcKeys = () => Object.keys(sessionStorage).filter((k) => k.startsWith('mowa-pc:'));
const text = async (p: Promise<Response>) => (await p).text();

const startHref = location.href;
beforeEach(() => {
	sessionStorage.clear();
	nav.navigating.to = null;
	invalidateAll.mockClear();
	bindUser(null);
	bindUser(EMAIL);
	vi.useFakeTimers();
	vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
});
afterEach(async () => {
	await whenIdle();
	history.replaceState(null, '', startHref);
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('B16-3 pageCache — 다시 열면 보관분으로 바로 그린다(SWR)', () => {
	it('첫 방문은 네트워크, 같은 화면으로 다시 이동하면 네트워크를 기다리지 않고 보관분이 온다', async () => {
		const u = dataUrl('/stocks');
		const native1 = vi.fn(async () => res(body('v1')));
		goingTo('/stocks');
		expect(await text(handle(native1 as never, u.href))).toBe(body('v1'));
		await whenIdle();
		expect(native1).toHaveBeenCalledTimes(1);

		// 두 번째: 네트워크는 영영 안 끝나도(대기 중) 보관분이 즉시 돌아온다.
		const never = vi.fn(() => new Promise<Response>(() => {}));
		goingTo('/stocks');
		const r = await handle(never as never, u.href);
		expect(await r.text()).toBe(body('v1'));
		expect(r.headers.get('content-type')).toContain('json');
		expect(never).not.toHaveBeenCalled(); // 5초 안이라 뒤 갱신도 아직 안 부른다
	});

	it('이동이 아닌 재요청(invalidateAll·새로고침)은 보관분을 쓰지 않고 새로 받는다', async () => {
		const u = dataUrl('/stocks');
		goingTo('/stocks');
		await handle((async () => res(body('v1'))) as never, u.href);
		await whenIdle();
		nav.navigating.to = null;
		const native = vi.fn(async () => res(body('v2')));
		expect(await text(handle(native as never, u.href))).toBe(body('v2'));
		expect(native).toHaveBeenCalledTimes(1);
	});

	it('오래된 보관분은 먼저 보여 주고 뒤에서 새로 받아, 바뀐 때만 화면을 갱신한다', async () => {
		history.replaceState(null, '', '/stocks'); // 지금 보고 있는 화면 = 갱신 대상
		const path = '/stocks';
		const u = dataUrl(path);
		goingTo(path);
		await handle((async () => res(body('old'))) as never, u.href);
		await whenIdle();
		await vi.advanceTimersByTimeAsync(6_000); // LIVE(홈) 5초 지남

		const native = vi.fn(async () => res(body('new')));
		goingTo(path);
		expect(await text(handle(native as never, u.href))).toBe(body('old')); // 먼저는 보관분
		await whenIdle();
		expect(native).toHaveBeenCalledTimes(1); // 뒤에서 1번
		expect(invalidateAll).toHaveBeenCalledTimes(1); // 값이 달랐으니 갈아 끼움

		// 다음 이동: 새 값이 보관돼 있다.
		goingTo(path);
		expect(await text(handle(vi.fn() as never, u.href))).toBe(body('new'));
	});

	it('뒤에서 받은 값이 같으면 화면을 건드리지 않는다(깜빡임·밀림 없음)', async () => {
		history.replaceState(null, '', '/stocks');
		const here = '/stocks';
		const u = dataUrl(here);
		goingTo(here);
		await handle((async () => res(body('same'))) as never, u.href);
		await vi.advanceTimersByTimeAsync(6_000);
		const native = vi.fn(async () => res(body('same')));
		goingTo(here);
		await handle(native as never, u.href);
		await whenIdle();
		expect(native).toHaveBeenCalledTimes(1);
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('보관 한도(maxAge)를 넘긴 것은 쓰지 않고 새로 받는다', async () => {
		const u = dataUrl('/stocks');
		goingTo('/stocks');
		await handle((async () => res(body('v1'))) as never, u.href);
		await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
		const native = vi.fn(async () => res(body('v2')));
		goingTo('/stocks');
		expect(await text(handle(native as never, u.href))).toBe(body('v2'));
	});

	it('정적 화면은 2분까지 뒤 갱신 없이 보관분만 쓴다(시세 화면보다 길다)', () => {
		expect(freshnessFor('/stocks').revalidateAfter).toBeLessThan(
			freshnessFor('/principles').revalidateAfter
		);
		expect(freshnessFor('/principles').maxAge).toBeGreaterThan(freshnessFor('/assets').maxAge);
		expect(freshnessFor('/').maxAge).toBe(freshnessFor('/realestate').maxAge);
	});
});

describe('B16-3 pageCache — 키(필터·사용자)', () => {
	it('쿼리(탭·필터·정렬)가 다르면 다른 항목이다 — 섞이지 않는다', async () => {
		goingTo('/realestate', '?tab=budget');
		await handle(
			(async () => res(body('budget'))) as never,
			dataUrl('/realestate', '?tab=budget').href
		);
		goingTo('/realestate', '?tab=map');
		await handle((async () => res(body('map'))) as never, dataUrl('/realestate', '?tab=map').href);
		await whenIdle();

		goingTo('/realestate', '?tab=budget');
		expect(await text(handle(vi.fn() as never, dataUrl('/realestate', '?tab=budget').href))).toBe(
			body('budget')
		);
		goingTo('/realestate', '?tab=map');
		expect(await text(handle(vi.fn() as never, dataUrl('/realestate', '?tab=map').href))).toBe(
			body('map')
		);
		// 한 번도 안 본 필터는 보관분이 없어 네트워크로 간다
		goingTo('/realestate', '?tab=trend');
		const native = vi.fn(async () => res(body('trend')));
		await handle(native as never, dataUrl('/realestate', '?tab=trend').href);
		expect(native).toHaveBeenCalledTimes(1);
	});

	it("'내 기준만 보기'는 화면 안(브라우저)에서 걸러 그리므로 보관분은 원본 그대로 — 필터 값이 바뀌어도 키·보관분은 그대로 재사용된다", async () => {
		const u = dataUrl('/realestate', '?tab=budget');
		goingTo('/realestate', '?tab=budget');
		await handle((async () => res(body('raw'))) as never, u.href);
		await whenIdle();
		localStorage.setItem('mowa-test-budget', JSON.stringify({ onlyMatch: true }));
		goingTo('/realestate', '?tab=budget');
		expect(await text(handle(vi.fn() as never, u.href))).toBe(body('raw'));
		localStorage.removeItem('mowa-test-budget');
	});

	it('키와 저장 값에 이메일이 그대로 들어가지 않는다(범위 해시만)', async () => {
		goingTo('/stocks');
		await handle((async () => res(body('x'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		const ks = pcKeys();
		expect(ks.length).toBe(1);
		for (const k of [...ks, 'mowa-pc-scope']) {
			expect(k).not.toContain('example.com');
			expect(sessionStorage.getItem(k) ?? '').not.toContain('example.com');
		}
		expect(keyOf(dataUrl('/stocks'))).toContain(scopeOf(EMAIL) as string);
		expect(scopeOf(EMAIL)).not.toContain('@');
	});

	it('사용자가 바뀌면 이전 사용자의 보관은 전부 사라지고 새 사용자는 읽지 못한다', async () => {
		goingTo('/stocks');
		await handle((async () => res(body('A'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		expect(pcKeys().length).toBe(1);
		bindUser('other@example.org');
		expect(pcKeys().length).toBe(0);
		const native = vi.fn(async () => res(body('B')));
		goingTo('/stocks');
		expect(await text(handle(native as never, dataUrl('/stocks').href))).toBe(body('B'));
	});

	it('normPage: 끝 슬래시·SvelteKit 내부 표시를 지운다', () => {
		expect(normPage('/a/b/', '?x=1&x-sveltekit-invalidated=01')).toBe('/a/b?x=1');
		expect(normPage('/', '')).toBe('/');
	});
});

describe('B16-3 pageCache — 지우는 때', () => {
	it('로그아웃(POST 폼 제출)·로그아웃 상태 알림·clearAll이면 메모리·sessionStorage·단지 시세가 모두 비워진다', async () => {
		start();
		goingTo('/stocks');
		await handle((async () => res(body('A'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			res(JSON.stringify({ points: [], capped: false }))
		);
		await fetchHistory('hist-1');
		expect(cachedHistory('hist-1')).not.toBeNull();
		expect(pcKeys().length).toBe(1);

		const form = document.createElement('form');
		form.method = 'post';
		form.action = '/logout';
		form.addEventListener('submit', (e) => e.preventDefault());
		document.body.append(form);
		form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		form.remove();

		expect(pcKeys().length).toBe(0);
		expect(cachedHistory('hist-1')).toBeNull();
		const native = vi.fn(async () => res(body('B')));
		goingTo('/stocks');
		expect(await text(handle(native as never, dataUrl('/stocks').href))).toBe(body('B'));
	});

	it('세션 만료(로그인으로 보내는 응답 401 경로)를 받으면 즉시 전부 지운다', async () => {
		goingTo('/stocks');
		await handle((async () => res(body('A'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		goingTo('/portfolio');
		await handle(
			(async () =>
				res(JSON.stringify({ type: 'redirect', status: 303, location: '/login' }))) as never,
			dataUrl('/portfolio').href
		);
		await whenIdle();
		expect(pcKeys().length).toBe(0);
	});

	it('쓰기(POST/PUT 등) 요청이 끝나면 보관을 전부 비우고, 다음 이동은 새로 받는다', async () => {
		goingTo('/portfolio');
		await handle((async () => res(body('before'))) as never, dataUrl('/portfolio').href);
		await whenIdle();
		expect(pcKeys().length).toBe(1);
		const post = vi.fn(async () => res('{}'));
		await handle(post as never, new URL('/portfolio?/addProposal', location.href).href, {
			method: 'POST'
		});
		expect(pcKeys().length).toBe(0);
		const native = vi.fn(async () => res(body('after')));
		goingTo('/portfolio');
		expect(await text(handle(native as never, dataUrl('/portfolio').href))).toBe(body('after'));
	});

	it('같은 출처가 아닌 요청·데이터가 아닌 GET은 건드리지 않는다', async () => {
		const native = vi.fn(async () => res('ok'));
		await handle(native as never, 'https://example.org/x/__data.json');
		await handle(native as never, '/realestate/complex/1/history');
		expect(native).toHaveBeenCalledTimes(2);
		expect(pcKeys().length).toBe(0);
	});
});

describe('B16-3 pageCache — window.fetch 연결', () => {
	it('start() 뒤에는 SvelteKit이 부르는 window.fetch가 보관을 거친다(이동 중 재방문은 네트워크 없이)', async () => {
		const orig = window.fetch;
		const calls: string[] = [];
		window.fetch = (async (i: RequestInfo | URL) => {
			calls.push(String(i));
			return res(body('net'));
		}) as typeof fetch;
		try {
			start();
			goingTo('/stocks');
			await window.fetch(dataUrl('/stocks').href, {});
			await whenIdle();
			goingTo('/stocks');
			expect(await text(window.fetch(dataUrl('/stocks').href, {}))).toBe(body('net'));
			expect(calls.length).toBe(1);
		} finally {
			window.fetch = orig;
		}
	});
});

describe('B16-3 pageCache — 저장소 한계', () => {
	it('sessionStorage 저장이 실패(용량 초과·막힘)해도 조용히 메모리 보관으로 동작한다', async () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('quota', 'QuotaExceededError');
		});
		goingTo('/stocks');
		await handle((async () => res(body('mem'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		expect(pcKeys().length).toBe(0);
		goingTo('/stocks');
		const never = vi.fn(() => new Promise<Response>(() => {}));
		expect(await text(handle(never as never, dataUrl('/stocks').href))).toBe(body('mem'));
	});

	it('탭을 새로 불러온 것처럼 메모리가 비어도 sessionStorage에서 되살린다', async () => {
		goingTo('/stocks');
		await handle((async () => res(body('disk'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		// 메모리만 비우고(sessionStorage는 유지) 같은 사용자로 다시 묶는다 = 새로고침 직후
		const keep = Object.fromEntries(pcKeys().map((k) => [k, sessionStorage.getItem(k) as string]));
		clearAll();
		for (const [k, v] of Object.entries(keep)) sessionStorage.setItem(k, v);
		goingTo('/stocks');
		expect(await text(handle(vi.fn() as never, dataUrl('/stocks').href))).toBe(body('disk'));
	});

	it(`항목 수(${MAX_ENTRIES})·항목 크기(${MAX_ENTRY_BYTES}B) 상한을 지킨다`, async () => {
		for (let i = 0; i < MAX_ENTRIES + 5; i++) {
			goingTo(`/p${i}`);
			await handle((async () => res(body(String(i)))) as never, dataUrl(`/p${i}`).href);
			await whenIdle();
		}
		expect(pcKeys().length).toBe(MAX_ENTRIES);
		const huge = 'x'.repeat(MAX_ENTRY_BYTES + 10);
		goingTo('/huge');
		await handle((async () => res(body(huge))) as never, dataUrl('/huge').href);
		await whenIdle();
		const native = vi.fn(async () => res(body('n')));
		goingTo('/huge');
		await handle(native as never, dataUrl('/huge').href);
		expect(native).toHaveBeenCalledTimes(1); // 너무 큰 응답은 보관하지 않는다
	});

	it('오류·실패 응답은 보관하지 않는다', async () => {
		goingTo('/stocks');
		await handle((async () => res('boom', 500)) as never, dataUrl('/stocks').href);
		await handle(
			(async () => res(JSON.stringify({ type: 'error', status: 500 }))) as never,
			dataUrl('/principles').href
		);
		await whenIdle();
		expect(pcKeys()).toEqual([]);
	});
});
