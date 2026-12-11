import type { SupabaseClient, User, UserResponse } from '@supabase/supabase-js';
import type { Cookies } from '@sveltejs/kit';
import type { Database } from '$lib/types/database.types';

export type PublicUser = { id: string; email: string | null };

export type PendingSetCookie = {
	name: string;
	value: string;
	options: {
		path?: string;
		maxAge?: number;
		domain?: string;
		secure?: boolean;
		httpOnly?: boolean;
		sameSite?: boolean | 'lax' | 'strict' | 'none';
		expires?: Date;
	};
};

export type AuthUserResolution =
	| { kind: 'authenticated'; user: User }
	| { kind: 'anonymous'; user: null; clearCookies: boolean }
	| { kind: 'unavailable'; user: null; reason: string };

/**
 * Request-scoped memoization (BE-02 / L-3).
 * Caches the Promise from `supabase.auth.getUser()` so layout + page share one Auth round-trip.
 * After sign-in/sign-out in the same request, call `supabase.auth.getUser()` directly instead of locals.getUser().
 */
export function cache<T>(fn: () => T): () => T {
	let stored: T | undefined;
	let called = false;
	return () => {
		if (!called) {
			stored = fn();
			called = true;
		}
		return stored as T;
	};
}

/**
 * Outage / unavailable (do not call clearSupabaseAuthCookies).
 * Includes unreachable Auth (0/5xx/retryable), rate limits (429), AuthUnknownError,
 * and non-numeric status.
 *
 * Auth may emit setAll clears (value '' / maxAge 0) via _removeSession. On 503,
 * delete-only clears are dropped so the browser keeps its session; if Auth also
 * wrote valued rotation cookies, deletes are kept alongside them (Low-1).
 */
export function isAuthUnavailable(error: { status?: number; name?: string }): boolean {
	if (error.name === 'AuthRetryableFetchError' || error.name === 'AuthUnknownError') {
		return true;
	}

	const status = error.status;
	if (typeof status !== 'number' || Number.isNaN(status)) {
		return true;
	}

	return status === 0 || status === 429 || status >= 500;
}

/**
 * Map getUser() results for authorization (H-1 + M-2).
 * Unavailable → 503 without clearSupabaseAuthCookies.
 * Confirmed invalid-session 4xx (e.g. refresh_token_not_found, 401/403) → anonymous + clear.
 */
export function resolveAuthenticatedUser(result: UserResponse): AuthUserResolution {
	if (!result.error) {
		if (result.data.user) return { kind: 'authenticated', user: result.data.user };
		return { kind: 'anonymous', user: null, clearCookies: false };
	}

	if (isAuthUnavailable(result.error)) {
		return { kind: 'unavailable', user: null, reason: 'auth_upstream' };
	}

	// AuthSessionMissingError (400), refresh_token_not_found (400), 401/403, other confirmed 4xx.
	return { kind: 'anonymous', user: null, clearCookies: true };
}

/** Cookie settings that still have a value (not an Auth clear / fragment delete). */
export function isPersistableSetCookie(cookie: PendingSetCookie): boolean {
	if (cookie.value === '') return false;
	if (cookie.options.maxAge === 0) return false;
	return true;
}

/**
 * Low-1: if Auth wrote any valued rotation cookie, also keep delete cookies
 * (value==='' / maxAge===0) so stale fragments are removed. If the pending set is
 * delete-only (e.g. refresh 429 / HTML 500 _removeSession), drop everything so a
 * 503 does not wipe the browser session.
 */
export function cookiesForAuthUnavailableResponse(
	pendingCookies: PendingSetCookie[]
): PendingSetCookie[] {
	const hasValued = pendingCookies.some(isPersistableSetCookie);
	if (!hasValued) return [];
	return pendingCookies;
}

/** Serialize one Set-Cookie header line (option B; no reliance on error(503)). */
export function serializeSetCookieHeader(cookie: PendingSetCookie): string {
	const { name, value, options } = cookie;
	const parts = [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`];

	if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
	if (options.domain) parts.push(`Domain=${options.domain}`);
	if (options.path) parts.push(`Path=${options.path}`);
	if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`);
	if (options.httpOnly) parts.push('HttpOnly');
	if (options.secure) parts.push('Secure');
	if (options.sameSite === true) parts.push('SameSite=Strict');
	else if (typeof options.sameSite === 'string') {
		const labeled = options.sameSite.charAt(0).toUpperCase() + options.sameSite.slice(1);
		parts.push(`SameSite=${labeled}`);
	}

	return parts.join('; ');
}

export type AuthUnavailableResponseOptions = {
	/** When options.secure is unset, use this (typically request is https). */
	secure?: boolean;
};

/**
 * Build a 503 and attach Auth cookies from this request (criterion 3 option B).
 * Valued rotation cookies are always attached; delete cookies are attached only
 * alongside them (Low-1). Delete-only outages attach nothing.
 * SvelteKit does not guarantee Set-Cookie when hooks return a Response without resolve().
 */
export function authUnavailableResponse(
	pendingCookies: PendingSetCookie[],
	opts: AuthUnavailableResponseOptions = {}
): Response {
	const headers = new Headers({
		'content-type': 'text/plain; charset=utf-8',
		'cache-control': 'private, no-store'
	});

	for (const cookie of cookiesForAuthUnavailableResponse(pendingCookies)) {
		const withSecure: PendingSetCookie = {
			...cookie,
			options: {
				...cookie.options,
				secure: cookie.options.secure ?? opts.secure ?? false
			}
		};
		headers.append('set-cookie', serializeSetCookieHeader(withSecure));
	}

	return new Response('Service Unavailable', { status: 503, headers });
}

/** Clear Supabase SSR auth cookie chunks so stale/invalid sessions cannot stick. */
export function clearSupabaseAuthCookies(cookies: Cookies) {
	for (const { name } of cookies.getAll()) {
		if (name.startsWith('sb-') && name.includes('-auth-token')) {
			cookies.delete(name, { path: '/' });
		}
	}
}

/** Narrow MCP path match so `/api/mcpfoo` keeps cookie auth (M-3). */
export function isMcpApiPath(pathname: string): boolean {
	return pathname === '/api/mcp' || pathname.startsWith('/api/mcp/');
}

/** t516u 위젯 읽기 API는 키(?k=)로만 인증한다 — 쿠키 로그인 왕복을 건너뛴다. */
export function isWidgetApiPath(pathname: string): boolean {
	return pathname === '/api/widget' || pathname.startsWith('/api/widget/');
}

/** 로그인 뒤 기본 도착지 = 하단 내비 '홈'(t497). */
export const HOME_PATH = '/';

/**
 * `?next=`로 받은 값이 이 사이트 안의 보호 페이지 경로일 때만 돌려준다(오픈 리다이렉트 방지).
 * `/`로 시작하고 `//`·`/\\`·제어 문자가 없어야 하며, 홈·로그인·로그아웃·API는 받지 않는다(null → 홈).
 */
export function safeNextPath(raw: string | null | undefined): string | null {
	if (!raw || raw.length > 512 || !raw.startsWith('/')) return null;
	if (raw.startsWith('//') || raw.includes('\\')) return null;
	for (let i = 0; i < raw.length; i++) {
		const c = raw.charCodeAt(i);
		if (c < 0x20 || c === 0x7f) return null; // URL 파서가 몰래 지우는 탭·줄바꿈 포함
	}
	let u: URL;
	try {
		u = new URL(raw, 'http://mo-wa.invalid');
	} catch {
		return null;
	}
	if (u.origin !== 'http://mo-wa.invalid') return null;
	const p = u.pathname;
	if (p === HOME_PATH || p === '/login' || p === '/logout' || p.startsWith('/api/')) return null;
	return `${p}${u.search}${u.hash}`;
}

/**
 * Protected-route redirect decisions based on verified `user` (not session).
 * 비로그인: 홈(`/`)은 그냥 `/login`, 그 밖의 보호 페이지(딥링크·공유 링크)는 `/login?next=<경로+쿼리>`로 보내 로그인 뒤 돌아온다.
 * 로그인 상태로 `/login`에 오면 안전한 `?next=`면 거기, 아니면 홈으로(루트 레이아웃이 페이지 load보다 먼저 돈다).
 */
export function authGuardRedirect(
	user: { id: string } | null,
	pathname: string,
	search = ''
): string | null {
	if (!user && pathname !== '/login') {
		const next = safeNextPath(`${pathname}${search}`);
		return next ? `/login?next=${encodeURIComponent(next)}` : '/login';
	}
	if (user && pathname === '/login') {
		return safeNextPath(new URLSearchParams(search).get('next')) ?? HOME_PATH;
	}
	return null;
}

export function toPublicUser(user: User | null): PublicUser | null {
	if (!user) return null;
	return { id: user.id, email: user.email ?? null };
}

export async function ensureUserProfile(supabase: SupabaseClient<Database>, user: User) {
	await supabase.from('profiles').upsert(
		{
			id: user.id,
			email: user.email ?? null,
			updated_at: new Date().toISOString()
		},
		{ onConflict: 'id' }
	);
}

/**
 * B16-3 M1: 로그인 세대 표시 쿠키(`mowa-sid`, HttpOnly 아님 — 값은 무작위, 사용자 정보 없음).
 * 브라우저의 화면 보관(pageCache)이 '같은 로그인 세션인가'를 확인하는 데만 쓴다(인증 쿠키는 HttpOnly라 못 읽음).
 * 로그인 상태인데 없으면 새로 걸고(로그인 직후·브라우저 재시작), 비로그인이면 지운다(로그아웃·세션 만료).
 * 세션 쿠키(만료 없음)라 브라우저를 닫으면 사라진다. 요청당 쿠키 1개 읽기라 CPU 영향 없음.
 */
export const SESSION_MARKER_COOKIE = 'mowa-sid';

export function syncSessionMarker(cookies: Cookies, signedIn: boolean, secure: boolean): void {
	const has = !!cookies.get(SESSION_MARKER_COOKIE);
	if (signedIn && !has) {
		const b = crypto.getRandomValues(new Uint8Array(9));
		const v = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
		cookies.set(SESSION_MARKER_COOKIE, v, { path: '/', httpOnly: false, sameSite: 'lax', secure });
	} else if (!signedIn && has) {
		clearSessionMarker(cookies, secure);
	}
}

export function clearSessionMarker(cookies: Cookies, secure: boolean): void {
	cookies.delete(SESSION_MARKER_COOKIE, { path: '/', httpOnly: false, sameSite: 'lax', secure });
}
