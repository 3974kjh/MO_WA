import { error, json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import { deletePushSubscriptionsByIds, forUser, listPushSubscriptions } from '$lib/server/repo';
import { readVapidConfig } from '$lib/server/push/config';
import { isAllowedPushEndpoint, parseEndpointBody } from '$lib/server/push/subscription';
import { sendPush } from '$lib/server/push/webpush';

/**
 * B4 실기기 확인용 '시험 알림 보내기': 지금 이 기기(본문 endpoint, 내 구독일 때만)에 알림 1건.
 * 키·표가 없으면 503 not_ready. 404·410이면 구독을 지우고 gone. 응답에는 상태 코드만.
 */
const NO_STORE = { 'cache-control': 'private, no-store' };
const reply = (body: Record<string, unknown>, status = 200) =>
	json(body, { status, headers: NO_STORE });

export const POST: RequestHandler = async ({ request, locals, url }) => {
	const user = requireUser(locals.user);
	if (request.headers.get('origin') !== url.origin) error(403, 'Forbidden');
	const text = await request.text();
	if (text.length > 2048) error(413, 'Too large');
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		error(400, 'Bad request');
	}
	const endpoint = parseEndpointBody(body);
	if (!endpoint || !isAllowedPushEndpoint(endpoint))
		return reply({ ok: false, reason: 'invalid' }, 400);
	const vapid = readVapidConfig({
		VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
		VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
		VAPID_SUBJECT: env.VAPID_SUBJECT
	});
	if (!vapid) return reply({ ok: false, reason: 'not_ready' }, 503);
	const repo = forUser(locals.supabase, user.id);
	const subs = await listPushSubscriptions(repo);
	if (subs.missing) return reply({ ok: false, reason: 'not_ready' }, 503);
	if (subs.error) return reply({ ok: false, reason: 'error' }, 503);
	const sub = subs.data.find((s) => s.endpoint === endpoint);
	if (!sub) return reply({ ok: false, reason: 'not_found' }, 404);
	const payload = JSON.stringify({
		title: 'MO_WA 시험 알림',
		body: '이 기기로 감시가·목표가 알림이 와요.',
		url: '/settings',
		tag: 'mowa-test'
	});
	const r = await sendPush(sub, payload, vapid, fetch, {
		ttl: 600,
		urgency: 'normal',
		topic: 'mowa-test'
	});
	if (r.gone && sub.id) await deletePushSubscriptionsByIds(repo, [sub.id]);
	console.log(JSON.stringify({ evt: 'push_test', host: r.host, status: r.status }));
	return reply({ ok: r.ok, status: r.status, gone: r.gone }, r.ok ? 200 : 502);
};
