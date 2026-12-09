import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import {
	deletePushSubscriptionByEndpoint,
	forUser,
	listPushSubscriptions,
	PUSH_SUBSCRIPTIONS_MAX,
	upsertPushSubscription
} from '$lib/server/repo';
import { parseEndpointBody, parseSubscriptionBody } from '$lib/server/push/subscription';

/**
 * B4 '폰 알림 받기' 구독 저장(POST)·해제(DELETE). 로그인 사용자 세션(RLS, owner 정책)으로만 쓴다.
 * - JSON 본문이라 SvelteKit 폼 CSRF 검사가 안 걸리므로 Origin을 직접 확인한다(같은 사이트만).
 * - 구독 표가 아직 없으면(마이그레이션 전) 503 not_ready — 화면은 '준비 중'.
 * - 응답·로그에 endpoint·키를 싣지 않는다. 캐시 안 함.
 */
const NO_STORE = { 'cache-control': 'private, no-store' };
const MAX_BODY = 4096;

function sameOrigin(request: Request, url: URL): boolean {
	const o = request.headers.get('origin');
	return o !== null && o === url.origin;
}

async function readJson(request: Request): Promise<unknown> {
	if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) error(413, 'Too large');
	const t = await request.text();
	if (t.length > MAX_BODY) error(413, 'Too large');
	try {
		return JSON.parse(t) as unknown;
	} catch {
		error(400, 'Bad request');
	}
}

const reply = (body: Record<string, unknown>, status = 200) =>
	json(body, { status, headers: NO_STORE });

export const POST: RequestHandler = async ({ request, locals, url }) => {
	const user = requireUser(locals.user);
	if (!sameOrigin(request, url)) error(403, 'Forbidden');
	const sub = parseSubscriptionBody(await readJson(request));
	if (!sub) return reply({ ok: false, reason: 'invalid' }, 400);
	const repo = forUser(locals.supabase, user.id);
	const existing = await listPushSubscriptions(repo);
	if (existing.missing) return reply({ ok: false, reason: 'not_ready' }, 503);
	if (existing.error) return reply({ ok: false, reason: 'error' }, 503);
	const known = existing.data.some((r) => r.endpoint === sub.endpoint);
	if (!known && existing.data.length >= PUSH_SUBSCRIPTIONS_MAX)
		return reply({ ok: false, reason: 'too_many' }, 409);
	const w = await upsertPushSubscription(repo, sub);
	if (w.missing) return reply({ ok: false, reason: 'not_ready' }, 503);
	if (w.error) {
		console.warn(
			JSON.stringify({
				evt: 'push_sub_err',
				op: 'upsert',
				code: (w.error as { code?: string }).code ?? null
			})
		);
		return reply({ ok: false, reason: 'error' }, 503);
	}
	return reply({ ok: true, count: existing.data.length + (known ? 0 : 1) });
};

export const DELETE: RequestHandler = async ({ request, locals, url }) => {
	const user = requireUser(locals.user);
	if (!sameOrigin(request, url)) error(403, 'Forbidden');
	const endpoint = parseEndpointBody(await readJson(request));
	if (!endpoint) return reply({ ok: false, reason: 'invalid' }, 400);
	const repo = forUser(locals.supabase, user.id);
	const d = await deletePushSubscriptionByEndpoint(repo, endpoint);
	if (d.missing) return reply({ ok: true });
	if (d.error) {
		console.warn(
			JSON.stringify({
				evt: 'push_sub_err',
				op: 'delete',
				code: (d.error as { code?: string }).code ?? null
			})
		);
		return reply({ ok: false, reason: 'error' }, 503);
	}
	return reply({ ok: true });
};
