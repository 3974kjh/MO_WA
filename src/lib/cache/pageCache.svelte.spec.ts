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
	CHANNEL,
	PING_KEY,
	handle,
	io,
	keyOf,
	loginTarget,
	notifyAll,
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
const setSid = (v: string | null) => {
	document.cookie = v ? `mowa-sid=${v}; path=/` : 'mowa-sid=; path=/; max-age=0';
};
beforeEach(() => {
	setSid('gen1');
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
		expect(keyOf(dataUrl('/stocks'))).toContain(scopeOf(scopeOf(EMAIL) + '|gen1') as string);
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

/** M1(pcrb): 다른 탭 로그아웃·사용자 바뀜·세션 만료 — 탭 사이 알림, 세대 표시 확인, 로그인으로 이동. */
describe('B16-3 M1 — 다른 탭·세션 만료에서 이전 사용자 화면을 다시 보이지 않는다', () => {
	const seed = async (path = '/assets', v = 'A') => {
		goingTo(path);
		await handle((async () => res(body(v))) as never, dataUrl(path).href);
		await whenIdle();
	};
	const otherTab = () => new BroadcastChannel(CHANNEL); // 같은 페이지의 다른 채널 객체 = 다른 탭처럼 메시지를 주고받는다

	it('탭2 로그아웃(세대 표시 쿠키 사라짐) 뒤 탭1 이동은 보관분을 쓰지 않고 네트워크로 간다(서버가 /login으로 보낸다)', async () => {
		start();
		await seed();
		setSid(null); // 탭2가 로그아웃: 같은 출처 쿠키가 지워졌다
		const native = vi.fn(async () =>
			res(JSON.stringify({ type: 'redirect', location: '/login?next=%2Fassets' }))
		);
		goingTo('/assets');
		const r = await text(handle(native as never, dataUrl('/assets').href));
		expect(native).toHaveBeenCalledTimes(1);
		expect(r).not.toContain('"A"');
		await whenIdle();
		expect(pcKeys()).toEqual([]);
	});

	it('사용자 바뀜(탭2 로그아웃 후 B 로그인 → 세대 값이 바뀜): 탭1은 A 보관분을 버리고 네트워크로 간다', async () => {
		await seed();
		setSid('gen2');
		const native = vi.fn(async () => res(body('B')));
		goingTo('/assets');
		expect(await text(handle(native as never, dataUrl('/assets').href))).toBe(body('B'));
		expect(native).toHaveBeenCalledTimes(1);
		await whenIdle();
		expect(pcKeys().length).toBe(1); // 지금은 B 세션 것 하나만
	});

	it('세대 표시 쿠키가 없으면(확인 불가) 보관을 쓰지도 쌓지도 않는다', async () => {
		setSid(null);
		const native = vi.fn(async () => res(body('x')));
		goingTo('/stocks');
		await handle(native as never, dataUrl('/stocks').href);
		await whenIdle();
		goingTo('/stocks');
		await handle(native as never, dataUrl('/stocks').href);
		expect(native).toHaveBeenCalledTimes(2);
		expect(pcKeys()).toEqual([]);
	});

	it('BroadcastChannel 알림을 받은 탭은 메모리·sessionStorage를 비우고 bindUser 전까지 replay를 멈춘다', async () => {
		start();
		await seed();
		const tab2 = otherTab();
		tab2.postMessage('clear');
		tab2.close();
		await vi.waitFor(() => expect(pcKeys()).toEqual([]), { timeout: 2000 });
		const native = vi.fn(async () => res(body('net')));
		goingTo('/assets');
		expect(await text(handle(native as never, dataUrl('/assets').href))).toBe(body('net'));
		await whenIdle();
		goingTo('/assets');
		await handle(native as never, dataUrl('/assets').href);
		expect(native).toHaveBeenCalledTimes(2); // 멈춘 동안은 쌓지도 않는다
		bindUser(EMAIL); // 이 탭이 로그인 사용자를 다시 확인하면 다시 쓴다
		await seed('/assets', 'again');
		goingTo('/assets');
		expect(await text(handle(vi.fn() as never, dataUrl('/assets').href))).toBe(body('again'));
	});

	it("BroadcastChannel이 없을 때의 대체 경로: localStorage 'storage' 이벤트로도 비우고 멈춘다", async () => {
		start();
		await seed();
		window.dispatchEvent(new StorageEvent('storage', { key: PING_KEY, newValue: '1' }));
		expect(pcKeys()).toEqual([]);
		const native = vi.fn(async () => res(body('net')));
		goingTo('/assets');
		await handle(native as never, dataUrl('/assets').href);
		expect(native).toHaveBeenCalledTimes(1);
		bindUser(EMAIL);
	});

	it('이 탭의 로그아웃 제출·사용자 바뀜·세션 만료 응답은 다른 탭에 알린다', async () => {
		start();
		const got: unknown[] = [];
		const tab2 = otherTab();
		tab2.onmessage = (e) => got.push(e.data);
		const form = document.createElement('form');
		form.method = 'post';
		form.action = '/logout';
		form.addEventListener('submit', (e) => e.preventDefault());
		document.body.append(form);
		form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		form.remove();
		await vi.waitFor(() => expect(got.length).toBe(1), { timeout: 2000 });
		bindUser('other@example.org');
		await vi.waitFor(() => expect(got.length).toBe(2), { timeout: 2000 });
		bindUser(EMAIL);
		await vi.waitFor(() => expect(got.length).toBe(3), { timeout: 2000 });
		goingTo('/portfolio');
		await handle(
			(async () => res(JSON.stringify({ type: 'redirect', location: '/login' }))) as never,
			dataUrl('/portfolio').href
		);
		await whenIdle();
		await vi.waitFor(() => expect(got.length).toBe(4), { timeout: 2000 });
		tab2.close();
	});

	it('세션 만료 뒤 뒤 갱신(revalidate)이 로그인 redirect를 받으면 서버가 준 /login?next=…로 이동한다(이전 화면을 남기지 않음)', async () => {
		history.replaceState(null, '', '/portfolio?view=a');
		const assign = vi.spyOn(io, 'assign').mockImplementation(() => {});
		goingTo('/portfolio', '?view=a');
		await handle((async () => res(body('A'))) as never, dataUrl('/portfolio', '?view=a').href);
		await whenIdle();
		await vi.advanceTimersByTimeAsync(6_000);
		const native = vi.fn(async () =>
			res(JSON.stringify({ type: 'redirect', location: '/login?next=%2Fportfolio%3Fview%3Da' }))
		);
		goingTo('/portfolio', '?view=a');
		await handle(native as never, dataUrl('/portfolio', '?view=a').href);
		await whenIdle();
		await vi.waitFor(() =>
			expect(assign).toHaveBeenCalledWith('/login?next=%2Fportfolio%3Fview%3Da')
		);
		expect(pcKeys()).toEqual([]);
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('revalidate가 401을 받으면 /login?next=지금경로로 이동한다', async () => {
		history.replaceState(null, '', '/stocks?q=1');
		const assign = vi.spyOn(io, 'assign').mockImplementation(() => {});
		goingTo('/stocks', '?q=1');
		await handle((async () => res(body('A'))) as never, dataUrl('/stocks', '?q=1').href);
		await whenIdle();
		await vi.advanceTimersByTimeAsync(6_000);
		goingTo('/stocks', '?q=1');
		await handle(
			(async () => res('"Unauthorized"', 401)) as never,
			dataUrl('/stocks', '?q=1').href
		);
		await whenIdle();
		await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/login?next=%2Fstocks%3Fq%3D1'));
	});

	it('이동 응답이 401이면(SvelteKit이 스스로 못 따라가는 경우) 로그인으로 보낸다', async () => {
		history.replaceState(null, '', '/stocks');
		const assign = vi.spyOn(io, 'assign').mockImplementation(() => {});
		goingTo('/journal');
		await handle((async () => res('"Unauthorized"', 401)) as never, dataUrl('/journal').href);
		await whenIdle();
		expect(assign).toHaveBeenCalledWith('/login?next=%2Fstocks');
	});

	it('로그인 주소는 기존 next 규칙을 따른다(서버 /login만 신뢰, 위험한 경로는 next 없이)', () => {
		history.replaceState(null, '', '/assets?tab=flow');
		expect(loginTarget(null)).toBe('/login?next=%2Fassets%3Ftab%3Dflow');
		expect(loginTarget('/login?next=%2Fx')).toBe('/login?next=%2Fx');
		expect(loginTarget('https://evil.example/login')).toBe('/login?next=%2Fassets%3Ftab%3Dflow');
		expect(loginTarget('//evil.example')).toBe('/login?next=%2Fassets%3Ftab%3Dflow');
		history.replaceState(null, '', '/');
		expect(loginTarget(null)).toBe('/login');
	});

	it('요청 중에 세션이 바뀌면(응답 도착 전 다른 탭 로그아웃) 그 응답은 보관하지 않는다', async () => {
		let release!: (r: Response) => void;
		const native = vi.fn(() => new Promise<Response>((r) => (release = r)));
		goingTo('/stocks');
		const p = handle(native as never, dataUrl('/stocks').href);
		setSid('gen9');
		release(res(body('A')));
		await p;
		await whenIdle();
		expect(pcKeys()).toEqual([]);
	});

	it('L-d2: 지금 경로가 // · 역슬래시 · 이중 인코딩 · 정규화 우회 모양이면 next 없이 /login(서버와 같은 safeNextPath)', () => {
		for (const bad of [
			'/%2F%2Fevil.com',
			'/%5Cevil.com',
			'/%252F%252Fevil.com',
			'/%2e%2e//evil.com'
		]) {
			history.replaceState(null, '', bad);
			expect(loginTarget(null), bad).toBe('/login');
		}
		for (const loc of ['//evil.com/login', '/\\evil.com', 'javascript:alert(1)', '/loginx']) {
			history.replaceState(null, '', '/assets');
			expect(loginTarget(loc), loc).toBe('/login?next=%2Fassets');
		}
		history.replaceState(null, '', '/portfolio?tab=x');
		expect(loginTarget(null)).toBe('/login?next=%2Fportfolio%3Ftab%3Dx');
	});

	it('N-d1: BroadcastChannel 보내기가 실패하면 localStorage ping으로 알리고 값은 바로 지운다', async () => {
		start();
		vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(() => {
			throw new Error('closed');
		});
		const set = vi.spyOn(Storage.prototype, 'setItem');
		const del = vi.spyOn(Storage.prototype, 'removeItem');
		notifyAll();
		const pingSet = set.mock.calls.filter(([k]) => k === PING_KEY);
		expect(pingSet.length).toBe(1);
		expect(pingSet[0][1]).toMatch(/^\d+$/);
		expect(del).toHaveBeenCalledWith(PING_KEY);
		expect(localStorage.getItem(PING_KEY)).toBeNull();
	});

	it('N-d1: BroadcastChannel로 보낼 수 있으면 localStorage는 건드리지 않는다', () => {
		start();
		const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
		const set = vi.spyOn(Storage.prototype, 'setItem');
		notifyAll();
		expect(post).toHaveBeenCalledWith('clear');
		expect(set.mock.calls.filter(([k]) => k === PING_KEY)).toEqual([]);
	});

	it('B16 L1: 저장(쓰기) 전에 시작해 저장 뒤에 끝난 데이터 요청은 보관하지 않는다(세대 카운터)', async () => {
		let release!: (r: Response) => void;
		const slow = vi.fn(() => new Promise<Response>((r) => (release = r)));
		goingTo('/portfolio');
		const p = handle(slow as never, dataUrl('/portfolio').href); // 쓰기 전 값을 가지고 오는 중
		await handle(
			(async () => res('{}')) as never,
			new URL('/portfolio?/save', location.href).href,
			{
				method: 'POST'
			}
		);
		release(res(body('before-write')));
		await p;
		await whenIdle();
		expect(pcKeys()).toEqual([]);
		const native = vi.fn(async () => res(body('after-write')));
		goingTo('/portfolio');
		expect(await text(handle(native as never, dataUrl('/portfolio').href))).toBe(
			body('after-write')
		);
		expect(native).toHaveBeenCalledTimes(1);
	});

	it('B16 L1: 쓰기가 진행 중일 때 시작한 데이터 요청도 보관하지 않는다', async () => {
		let releasePost!: (r: Response) => void;
		const post = handle(
			(() => new Promise<Response>((r) => (releasePost = r))) as never,
			new URL('/portfolio?/save', location.href).href,
			{ method: 'POST' }
		);
		goingTo('/portfolio');
		await handle((async () => res(body('mid-write'))) as never, dataUrl('/portfolio').href);
		await whenIdle();
		expect(pcKeys()).toEqual([]);
		releasePost(res('{}'));
		await post;
	});

	it('B16 L1: 뒤 갱신 중에 지워지면(쓰기) 그 응답도 보관하지 않는다', async () => {
		history.replaceState(null, '', '/stocks');
		goingTo('/stocks');
		await handle((async () => res(body('old'))) as never, dataUrl('/stocks').href);
		await whenIdle();
		await vi.advanceTimersByTimeAsync(6_000);
		let release!: (r: Response) => void;
		goingTo('/stocks');
		await handle(
			(() => new Promise<Response>((r) => (release = r))) as never,
			dataUrl('/stocks').href
		);
		await handle((async () => res('{}')) as never, new URL('/stocks?/x', location.href).href, {
			method: 'POST'
		});
		release(res(body('pre-write')));
		await whenIdle();
		await vi.advanceTimersByTimeAsync(0);
		expect(pcKeys()).toEqual([]);
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('세대가 그대로면(지운 적 없음) 평소처럼 보관한다', async () => {
		goingTo('/portfolio');
		await handle((async () => res(body('ok'))) as never, dataUrl('/portfolio').href);
		await whenIdle();
		expect(pcKeys().length).toBe(1);
	});

	it('L2: 쓰기 요청이 네트워크 실패해도 보관을 비운다(오류는 그대로 던진다)', async () => {
		await seed('/portfolio');
		expect(pcKeys().length).toBe(1);
		const boom = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		await expect(
			handle(boom as never, new URL('/portfolio?/x', location.href).href, { method: 'POST' })
		).rejects.toThrow('Failed to fetch');
		expect(pcKeys()).toEqual([]);
	});
});
