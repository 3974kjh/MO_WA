import type { Handle } from '@sveltejs/kit';
import { createSupabaseServerClient } from '$lib/supabase/server';
import { getSupabasePublicConfig } from '$lib/supabase/config';
import {
	authUnavailableResponse,
	cache,
	clearSupabaseAuthCookies,
	isMcpApiPath,
	isWidgetApiPath,
	resolveAuthenticatedUser,
	syncSessionMarker,
	type PendingSetCookie
} from '$lib/server/auth';

export const handle: Handle = async ({ event, resolve }) => {
	// MCP uses Bearer keys; skip cookie Auth round-trips (BE-02 / M-3).
	if (isMcpApiPath(event.url.pathname)) {
		event.locals.user = null;
		// OPTIONS: unauthenticated preflight. Non-POST (GET/DELETE): reach route → 405.
		// POST without Authorization: early 401; +server.ts still authenticates when a Bearer is present.
		if (event.request.method === 'OPTIONS' || event.request.method !== 'POST') {
			return resolve(event);
		}
		if (!event.request.headers.get('authorization')) {
			return new Response(JSON.stringify({ error: 'Unauthorized' }), {
				status: 401,
				headers: {
					'content-type': 'application/json',
					'WWW-Authenticate': 'Bearer realm="mo-wa-mcp"'
				}
			});
		}
		return resolve(event);
	}

	// 위젯 요약(t516u)도 쿠키가 아닌 위젯 키로 인증한다. 다른 /api 경로는 그대로 쿠키 인증.
	if (isWidgetApiPath(event.url.pathname)) {
		event.locals.user = null;
		return resolve(event);
	}

	const { configured } = getSupabasePublicConfig();
	if (!configured) {
		console.error(
			'[auth] PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY missing or placeholder; refusing request'
		);
		return new Response('Internal Server Error', { status: 500 });
	}

	// Collect Set-Cookie mutations from Auth (refresh etc.) so 503 can still send them (option B).
	const pendingCookies: PendingSetCookie[] = [];
	event.locals.supabase = createSupabaseServerClient(event.cookies, pendingCookies);

	event.locals.getUser = cache(() => event.locals.supabase.auth.getUser());
	const resolution = resolveAuthenticatedUser(await event.locals.getUser());

	if (resolution.kind === 'unavailable') {
		console.error(`[auth] Auth unavailable (${resolution.reason}); returning 503`);
		// Do not use error(503): SvelteKit does not guarantee Set-Cookie on thrown HttpErrors from hooks.
		// Option B + Low-1: attach valued rotation cookies; keep deletes only when valued ones exist.
		return authUnavailableResponse(pendingCookies, {
			secure: event.url.protocol === 'https:'
		});
	}

	if (resolution.kind === 'anonymous' && resolution.clearCookies) {
		clearSupabaseAuthCookies(event.cookies);
	}

	event.locals.user = resolution.user;
	// B16-3 M1: 브라우저 화면 보관이 같은 세션인지 확인하는 세대 표시(로그인=있음, 비로그인=없음).
	syncSessionMarker(event.cookies, !!resolution.user, event.url.protocol === 'https:');

	return resolve(event, {
		filterSerializedResponseHeaders(name) {
			return name === 'content-range' || name === 'x-supabase-api-version';
		}
	});
};
