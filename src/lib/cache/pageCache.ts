/**
 * B16-3(t573) 화면 데이터 보관 — 이전에 본 화면을 다시 열면 보관해 둔 값으로 바로 그리고, 뒤에서 새 값을 받아 바뀐 것만 갈아 끼운다
 * (stale-while-revalidate).
 *
 * 흐름: SvelteKit은 서버 로드(+page.server.ts)가 있는 화면으로 이동할 때마다 `<경로>/__data.json`을 받고, 그 응답이 올 때까지 이동을
 * 붙잡아 둔다(클라이언트에 보관 계층이 없다). SvelteKit은 그 요청을 부를 때마다 `window.fetch`를 그때그때 읽으므로
 * (3rd-party 패치 허용, client.js `load_data`), (app) 레이아웃이 마운트된 뒤 이 모듈을 지연 로드해 `window.fetch`를 감싸면 된다.
 * 모듈이 올라오기 전의 이동은 그대로 통과한다 → 첫 화면 번들에는 이 코드가 들어가지 않는다.
 *
 * 보관 위치: 이 탭 메모리 + sessionStorage만(탭/브라우저를 닫으면 사라진다). localStorage·IndexedDB·Cache API는 쓰지 않는다.
 * 서버(워커 10ms)에는 아무 일도 시키지 않는다 — 전부 브라우저 안에서 일어난다.
 */
import { navigating } from '$app/state';
import { invalidateAll } from '$app/navigation';
import { clearHistoryCache } from '$lib/realestate/historyClient';
import { clearRationaleCache } from '$lib/realestate/rationaleClient';
import { safeNextPath } from '$lib/nav/safeNext';

/** 값이 자주 변하는 화면(시세·지표·보유): 5초 안은 그대로, 지나면 뒤에서 새로 받는다. 5분이 넘으면 쓰지 않는다. */
const LIVE = { revalidateAfter: 5_000, maxAge: 5 * 60_000 };
/** 거의 안 변하는 화면: 2분 안은 그대로, 지나면 뒤에서 새로 받는다. 30분이 넘으면 쓰지 않는다. */
const STATIC = { revalidateAfter: 120_000, maxAge: 30 * 60_000 };
const LIVE_PREFIXES = ['/stocks', '/portfolio', '/realestate', '/assets'];

export type Freshness = typeof LIVE;
export function freshnessFor(path: string): Freshness {
	if (path === '/' || path === '') return LIVE;
	return LIVE_PREFIXES.some((p) => path === p || path.startsWith(p + '/')) ? LIVE : STATIC;
}

/** 상한: 항목 40개, 항목당 400KB, 합계 3MB. 넘으면 가장 오래 안 쓴 것부터 버린다. */
export const MAX_ENTRIES = 40;
export const MAX_ENTRY_BYTES = 400_000;
export const MAX_TOTAL_BYTES = 3_000_000;

const PREFIX = 'mowa-pc:';
const SCOPE_KEY = 'mowa-pc-scope';
/**
 * B16-3 M1: 로그인 세대 표시 쿠키(서버 hooks가 로그인 상태면 무작위 값을 걸고, 비로그인·로그아웃이면 지운다. HttpOnly 아님).
 * 인증 쿠키는 HttpOnly라 브라우저에서 못 읽으므로, '같은 세션인가'를 이 값으로 가볍게 확인한다. 값이 없으면 보관을 쓰지 않는다.
 */
export const SID_COOKIE = 'mowa-sid';
/** 탭 사이 알림(로그아웃·사용자 바뀜·세션 만료). BroadcastChannel이 없으면 localStorage 'storage' 이벤트(값은 바로 지움). */
export const CHANNEL = 'mowa-pc';
export const PING_KEY = 'mowa-pc-ping';

type Entry = { at: number; ct: string; body: string };
/** Map 삽입 순서 = 최근 사용 순서. */
const mem = new Map<string, Entry>();
let scope: string | null = null;
/** 마지막으로 본 세대 표시 값(undefined = 아직 안 봄). 바뀌면 이 탭 보관을 비운다. */
let lastSid: string | null | undefined;
/** 다른 탭이 로그아웃·사용자 바뀜·세션 만료를 알렸다: 이 탭은 다시 로그인 사용자를 확인(bindUser)할 때까지 보관을 쓰지도 쌓지도 않는다. */
let halted = false;
/** 이동 수단(테스트에서 바꿔 끼운다). */
export const io = { assign: (href: string) => location.assign(href) };
/** 이번 렌더 주기에 이미 뒤에서 새로 받는 중인 키(같은 화면을 두 번 받지 않는다). */
const revalidating = new Set<string>();
/** 저장 중인 작업(응답 본문 읽기는 비동기다) — 테스트가 끝나길 기다릴 수 있게 둔다. */
const pending = new Set<Promise<unknown>>();
export async function whenIdle(): Promise<void> {
	while (pending.size) await Promise.allSettled([...pending]);
}
function track<T>(p: Promise<T>): Promise<T> {
	pending.add(p);
	void p.finally(() => pending.delete(p)).catch(() => {});
	return p;
}

/** 이메일 같은 사용자 식별자를 키에 그대로 쓰지 않으려는 32비트 해시(FNV-1a). 보안 해시가 아니라 '다른 사용자' 구분용이다. */
export function scopeOf(userEmail: string | null | undefined): string | null {
	if (!userEmail) return null;
	let h = 0x811c9dc5;
	for (let i = 0; i < userEmail.length; i++) {
		h ^= userEmail.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(36);
}

function ss(): Storage | null {
	try {
		return typeof sessionStorage === 'undefined' ? null : sessionStorage;
	} catch {
		return null;
	}
}

/**
 * 보관 세대(B18, B16 L1): 지울 때마다·쓰기를 시작할 때마다 올린다. 요청을 시작한 때의 세대와 응답을 저장하려는 때의 세대가 다르면
 * (그 사이 저장·로그아웃 등으로 지워졌으면) 그 응답은 쓰기 전 값일 수 있어 보관하지 않는다.
 */
let gen = 0;
/** 진행 중인 쓰기 요청 수. 0이 아니면 데이터 응답을 보관하지 않는다(쓰기 중에 읽은 값은 쓰기 전 값일 수 있다). */
let writing = 0;

/** 모두 지운다(메모리 + sessionStorage + 단지 시세 보관). 로그아웃·401·사용자 바뀜·쓰기 뒤에 부른다. */
export function clearAll(): void {
	gen++;
	mem.clear();
	revalidating.clear();
	clearHistoryCache();
	clearRationaleCache();
	const s = ss();
	if (!s) return;
	try {
		for (let i = s.length - 1; i >= 0; i--) {
			const k = s.key(i);
			if (k && k.startsWith(PREFIX)) s.removeItem(k);
		}
	} catch {
		/* 저장소가 막혀 있어도 메모리는 이미 비웠다 */
	}
}

/** 세대 표시 쿠키 값(없으면 null). */
export function readSid(): string | null {
	if (typeof document === 'undefined') return null;
	for (const part of document.cookie.split(';')) {
		const i = part.indexOf('=');
		if (i > 0 && part.slice(0, i).trim() === SID_COOKIE) return part.slice(i + 1).trim() || null;
	}
	return null;
}

/** 지금 세션 확인: 세대 표시가 지난번과 다르면(다른 탭 로그아웃·재로그인·사용자 바뀜) 이 탭 보관을 비운다. */
function currentSid(): string | null {
	const sid = readSid();
	if (lastSid !== undefined && sid !== lastSid) clearAll();
	lastSid = sid;
	return sid;
}

let channel: BroadcastChannel | null = null;
/** 다른 모든 탭에 '보관 비우고 멈춰'를 알린다(보낸 탭 자신은 받지 않는다). */
export function notifyAll(): void {
	if (channel) {
		try {
			channel.postMessage('clear');
			return;
		} catch {
			/* 아래 대체 경로 */
		}
	}
	try {
		localStorage.setItem(PING_KEY, String(Date.now()));
		localStorage.removeItem(PING_KEY);
	} catch {
		/* 알릴 길이 없으면 각 탭의 세대 표시 확인(currentSid)에 맡긴다 */
	}
}

/** 다른 탭의 알림을 받았다. */
export function onRemoteClear(): void {
	clearAll();
	halted = true;
}

/** 서버가 로그인으로 보냈다(세션 만료·로그아웃): 전부 지우고 다른 탭에도 알린 뒤 로그인 화면으로. */
function toLogin(location_?: string | null): void {
	clearAll();
	notifyAll();
	io.assign(loginTarget(location_));
}

/**
 * 로그인 주소. 서버가 준 `/login…`(서버 authGuardRedirect가 safeNextPath로 만든 값)이면 그대로, 아니면
 * `/login?next=<지금 경로+쿼리>` — 서버와 같은 함수(`$lib/nav/safeNext`)로 걸러 안전하지 않으면 `?next` 없이. 로그인 뒤 서버가 다시 검증한다.
 */
export function loginTarget(serverLocation?: string | null): string {
	if (serverLocation && /^\/login(\?|$)/.test(serverLocation)) return serverLocation;
	const here = location.pathname + location.search;
	return safeNextPath(here) ? `/login?next=${encodeURIComponent(here)}` : '/login';
}

/** 로그인한 사용자를 알린다. 사용자가 바뀌었거나(또는 로그아웃 상태면) 이전 보관을 전부 버린다. */
export function bindUser(userEmail: string | null | undefined): void {
	const next = scopeOf(userEmail);
	let prev: string | null = scope;
	try {
		prev = prev ?? ss()?.getItem(SCOPE_KEY) ?? null;
	} catch {
		/* 무시 */
	}
	if (prev !== next) {
		clearAll();
		if (prev) notifyAll(); // 사용자 바뀜·로그아웃 상태: 다른 탭도 이전 사용자 보관을 버린다
	}
	scope = next;
	halted = false;
	currentSid();
	try {
		if (next) ss()?.setItem(SCOPE_KEY, next);
		else ss()?.removeItem(SCOPE_KEY);
	} catch {
		/* 무시 */
	}
}

function totalBytes(): number {
	let n = 0;
	for (const e of mem.values()) n += e.body.length;
	return n;
}

function put(key: string, e: Entry): void {
	if (e.body.length > MAX_ENTRY_BYTES) return;
	mem.delete(key);
	mem.set(key, e);
	while (mem.size > MAX_ENTRIES || totalBytes() > MAX_TOTAL_BYTES) {
		const oldest = mem.keys().next().value;
		if (oldest === undefined) break;
		mem.delete(oldest);
		try {
			ss()?.removeItem(PREFIX + oldest);
		} catch {
			/* 무시 */
		}
	}
	try {
		ss()?.setItem(PREFIX + key, JSON.stringify(e));
	} catch {
		// 용량 초과·사생활 보호 모드: 조용히 메모리만 쓴다.
	}
}

function get(key: string): Entry | null {
	const hit = mem.get(key);
	if (hit) {
		mem.delete(key);
		mem.set(key, hit);
		return hit;
	}
	try {
		const raw = ss()?.getItem(PREFIX + key);
		if (!raw) return null;
		const e = JSON.parse(raw) as Entry;
		if (typeof e?.body !== 'string' || typeof e.at !== 'number') return null;
		mem.set(key, e);
		return e;
	} catch {
		return null;
	}
}

function drop(key: string): void {
	mem.delete(key);
	try {
		ss()?.removeItem(PREFIX + key);
	} catch {
		/* 무시 */
	}
}

/** 화면 주소 정규화: 끝 `/` 제거, SvelteKit 내부 표시(`x-sveltekit-…`) 제거. */
export function normPage(pathname: string, search: string): string {
	const path = pathname.replace(/\/+$/, '') || '/';
	const sp = new URLSearchParams(search);
	for (const k of [...sp.keys()]) if (k.startsWith('x-sveltekit-')) sp.delete(k);
	const q = sp.toString();
	return path + (q ? '?' + q : '');
}

/** 데이터 요청 주소 → 화면 주소(`/a/b/__data.json?x=1&x-sveltekit-…` → `/a/b?x=1`). */
export function pageUrlOf(u: URL): string {
	return normPage(u.pathname.replace(/\/?__data\.json$/, ''), u.search);
}

/** 키 = 사용자 범위 + 요청 주소 전체(쿼리의 필터·탭·정렬, SvelteKit의 갱신 표시 포함). 다른 필터는 다른 항목이다. */
export function keyOf(u: URL): string | null {
	if (!scope || halted) return null;
	const sid = currentSid();
	return sid ? scopeOf(scope + '|' + sid) + '|' + u.pathname + u.search : null;
}

/** 지금 '이동 중'인 목적지가 이 요청의 화면일 때만 보관분을 쓴다(invalidateAll·새로고침 재요청은 항상 새로 받는다). */
function isNavigationTo(u: URL): boolean {
	const to = navigating.to?.url;
	if (!to) return false;
	return normPage(to.pathname, to.search) === pageUrlOf(u);
}

function cacheable(res: Response, text: string): boolean {
	if (!res.ok) return false;
	if (!(res.headers.get('content-type') ?? '').includes('json')) return false;
	return !/"type":"(redirect|error|failure)"/.test(text);
}

function replay(e: Entry): Response {
	return new Response(e.body, { status: 200, headers: { 'content-type': e.ct } });
}

type NativeFetch = typeof fetch;

/** 응답이 '로그인으로'(세션 만료·로그아웃)인가: 401 또는 SvelteKit 데이터 응답의 /login redirect. 그 위치를 돌려준다. */
function loginRedirectOf(res: Response, text: string): { location: string | null } | null {
	if (res.status === 401) return { location: null };
	if (!/"type":"redirect"/.test(text)) return null;
	try {
		const loc = (JSON.parse(text) as { location?: unknown }).location;
		return typeof loc === 'string' && /^\/login(\?|$)/.test(loc) ? { location: loc } : null;
	} catch {
		return null;
	}
}

async function store(
	key: string,
	url: URL,
	res: Response,
	startedGen: number,
	at = Date.now()
): Promise<{ text: string | null; login: { location: string | null } | null }> {
	const text = await res.clone().text();
	const login = loginRedirectOf(res, text);
	if (login) {
		clearAll(); // 세션 만료(로그인으로 보내는 응답): 이 탭과 다른 탭 모두
		notifyAll();
		return { text: null, login };
	}
	// 요청 뒤 세션이 바뀌었으면(다른 탭 로그아웃·재로그인) 그 응답은 보관하지 않는다.
	if (keyOf(url) !== key) return { text: null, login: null };
	// 요청이 진행되는 동안 지워졌으면(쓰기·로그아웃 등) 쓰기 전 값일 수 있다 → 보관하지 않는다.
	if (gen !== startedGen || writing > 0) return { text: null, login: null };
	if (!cacheable(res, text)) {
		drop(key);
		return { text: null, login: null };
	}
	put(key, { at, ct: res.headers.get('content-type') ?? 'application/json', body: text });
	return { text, login: null };
}

/** 뒤에서 새로 받아 값이 달라졌을 때만 화면을 갱신한다(같으면 아무것도 안 바뀐다 → 깜빡임·밀림 없음). */
async function revalidate(
	native: NativeFetch,
	url: URL,
	key: string,
	before: string
): Promise<void> {
	if (revalidating.has(key)) return;
	revalidating.add(key);
	const g = gen;
	try {
		const res = await native(url.href, { headers: { accept: 'application/json' } });
		if (revalidating.has(key) === false) {
			// 그 사이 전체 삭제(로그아웃·다른 탭 알림 등): 보관하지 않되, 로그인으로 보내는 응답이면 따른다.
			const l = loginRedirectOf(res, await res.clone().text());
			if (l && normPage(location.pathname, location.search) === pageUrlOf(url)) toLogin(l.location);
			return;
		}
		const { text, login } = await track(store(key, url, res, g));
		if (login) {
			// 보관분으로 그린 화면을 서버가 '로그인으로' 거절했다: 이전 사용자 화면을 남기지 않고 로그인으로(next 유지).
			if (normPage(location.pathname, location.search) === pageUrlOf(url)) toLogin(login.location);
			return;
		}
		if (text === null || text === before) return;
		if (normPage(location.pathname, location.search) === pageUrlOf(url)) await invalidateAll();
	} catch {
		/* 네트워크 실패: 보관분을 그대로 둔다 */
	} finally {
		revalidating.delete(key);
	}
}

/** window.fetch 가로채기 본체(`start()`가 감싸 건다). */
export async function handle(
	native: NativeFetch,
	input: RequestInfo | URL,
	init?: RequestInit
): Promise<Response> {
	let url: URL;
	let method: string;
	try {
		const req = typeof Request !== 'undefined' && input instanceof Request ? input : null;
		url = new URL(req ? req.url : String(input), location.href);
		method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
	} catch {
		return native(input, init);
	}
	if (url.origin !== location.origin) return native(input, init);
	if (method !== 'GET' && method !== 'HEAD') {
		gen++; // 쓰기 시작: 지금 진행 중인 데이터 요청의 응답은 보관하지 않는다
		writing++;
		try {
			return await native(input, init);
		} finally {
			writing--;
			// 쓰기(폼 저장·MCP 연동 설정 등) 뒤: 관련 화면을 따로 고르지 않고 전부 버린다. 네트워크 실패여도 서버에 닿았을 수 있어 지운다(L2).
			clearAll();
		}
	}
	if (method !== 'GET' || !url.pathname.endsWith('/__data.json')) return native(input, init);
	const key = keyOf(url);
	if (!key) return native(input, init);
	const hit = isNavigationTo(url) ? get(key) : null;
	if (hit) {
		const fr = freshnessFor(pageUrlOf(url).split('?')[0]);
		const age = Date.now() - hit.at;
		if (age < fr.maxAge) {
			if (age >= fr.revalidateAfter) void revalidate(native, url, key, hit.body);
			return replay(hit);
		}
		drop(key);
	}
	const g = gen;
	const res = await native(input, init);
	// 이동 응답의 로그인 redirect는 SvelteKit이 스스로 따라간다(여기서는 보관만 비우고 다른 탭에 알린다). 401만 직접 로그인으로.
	void track(store(key, url, res, g))
		.then((r) => {
			if (r.login && res.status === 401) toLogin(null);
		})
		.catch(() => {});
	return res;
}

/** 지연 로드된 뒤 한 번 부른다: fetch 가로채기를 켜고, 제출(로그아웃·로그인 등 폼 전송)·로그인 사용자 변화를 감시한다. */
const WRAPPED = Symbol.for('mowa.pageCache');
let listening = false;
export function start(): void {
	if (typeof window === 'undefined') return;
	if (!(window.fetch as unknown as Record<symbol, boolean>)[WRAPPED]) {
		const native = window.fetch.bind(window);
		const wrapped = ((input: RequestInfo | URL, init?: RequestInit) =>
			handle(native, input, init)) as typeof fetch;
		(wrapped as unknown as Record<symbol, boolean>)[WRAPPED] = true;
		window.fetch = wrapped;
	}
	if (listening) return;
	listening = true;
	try {
		channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
		if (channel) channel.onmessage = () => onRemoteClear();
	} catch {
		channel = null;
	}
	// 대체 경로(그리고 BroadcastChannel이 없는 다른 탭이 보낸 신호): localStorage 'storage' 이벤트.
	window.addEventListener('storage', (e) => {
		if (e.key === PING_KEY && e.newValue) onRemoteClear();
	});
	// 브라우저가 직접 보내는 폼(로그아웃·로그인 포함)은 fetch를 거치지 않으므로 전송 시점에 지운다.
	document.addEventListener(
		'submit',
		(e) => {
			const f = e.target as HTMLFormElement | null;
			if (!f || (f.method ?? '').toLowerCase() !== 'post') return;
			clearAll();
			// 로그아웃·로그인(사용자 바뀜) 제출은 다른 탭에도 알린다.
			let path = '';
			try {
				path = new URL(f.action, location.href).pathname;
			} catch {
				/* 무시 */
			}
			if (path === '/logout' || path === '/login') notifyAll();
		},
		true
	);
}
