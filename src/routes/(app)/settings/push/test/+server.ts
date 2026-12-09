import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import {
	deletePushSubscriptionsByIds,
	claimPushTestAt,
	forUser,
	getPushTestAt,
	listPushSubscriptions
} from '$lib/server/repo';
import { readVapidConfig } from '$lib/server/push/config';
import { isAllowedPushEndpoint, parseEndpointBody } from '$lib/server/push/subscription';
import { sendPush } from '$lib/server/push/webpush';

/**
 * B4 실기기 확인용 '시험 알림 보내기': 지금 이 기기(본문 endpoint, 내 구독일 때만)에 알림 1건.
 * 키·표가 없으면 503 not_ready. 30초 쿨다운(429 + retry_after). 404·410이면 구독을 지우고 gone. 응답에는 상태 코드만.
 */
const NO_STORE = { 'cache-control': 'private, no-store' };
const reply = (body: Record<string, unknown>, status = 200) =>
	json(body, { status, headers: NO_STORE });

/** 시험 알림 최소 간격(초). 연타·탈취된 세션이 푸시 서비스에 폭주로 보이지 않게(B4 리뷰 L-1) */
const TEST_COOLDOWN_SEC = 30;

export const POST: RequestHandler = async ({ request, locals, url }) => {
	const user = requireUser(locals.user);
	if (request.headers.get('origin') !== url.origin)
		return reply({ ok: false, reason: 'forbidden' }, 403);
	const text = await request.text();
	if (text.length > 2048) return reply({ ok: false, reason: 'too_large' }, 413);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return reply({ ok: false, reason: 'bad_json' }, 400);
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
	// 서로 독립인 읽기는 한 번에
	const [subs, last] = await Promise.all([listPushSubscriptions(repo), getPushTestAt(repo)]);
	if (subs.missing) return reply({ ok: false, reason: 'not_ready' }, 503);
	if (subs.error || last.error) return reply({ ok: false, reason: 'error' }, 503);
	const sub = subs.data.find((s) => s.endpoint === endpoint);
	if (!sub) return reply({ ok: false, reason: 'not_found' }, 404);
	const now = Date.now();
	const cooldown = (wait: number) =>
		json(
			{ ok: false, reason: 'cooldown', retry_after: wait },
			{ status: 429, headers: { ...NO_STORE, 'retry-after': String(wait) } }
		);
	const lastT = last.data.t;
	if (lastT !== null && now - lastT < TEST_COOLDOWN_SEC * 1000) {
		return cooldown(Math.max(1, Math.ceil((TEST_COOLDOWN_SEC * 1000 - (now - lastT)) / 1000)));
	}
	// 보내기 전에 시각부터 차지한다(읽은 값과 같을 때만 바꾸는 조건부 쓰기, B5 리뷰 L-1).
	// 병렬 요청은 1건만 차지하고 나머지는 방금 누가 보냈으므로 429. 못 남기면 보내지 않는다(쿨다운이 우회되지 않게)
	const stamped = await claimPushTestAt(repo, last.data, now);
	if (stamped.error) return reply({ ok: false, reason: 'error' }, 503);
	if (!stamped.claimed) return cooldown(TEST_COOLDOWN_SEC);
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
