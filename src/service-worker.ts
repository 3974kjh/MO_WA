/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
/**
 * B4 웹 푸시 전용 서비스 워커. 캐시·오프라인 처리는 하지 않는다(fetch 처리기 없음 → 모든 요청은 지금처럼 네트워크로).
 * - push: 서버가 보낸 {title, body, url, tag}를 알림 하나로 보여 준다.
 * - notificationclick: 그 종목 화면(/stocks/<ticker>)을 연다. 이미 열린 MO_WA 창이 있으면 그 창을 옮긴다.
 * 등록은 설정 화면의 '폰 알림 받기'에서만 한다(svelte.config kit.serviceWorker.register=false).
 */
import { safePushPath as safePath } from '$lib/push/paths';

const sw = self as unknown as ServiceWorkerGlobalScope;

type PushMsg = { title?: unknown; body?: unknown; url?: unknown; tag?: unknown };

sw.addEventListener('install', () => {
	void sw.skipWaiting();
});
sw.addEventListener('activate', (event) => {
	event.waitUntil(sw.clients.claim());
});

sw.addEventListener('push', (event) => {
	let msg: PushMsg;
	try {
		msg = (event.data?.json() ?? {}) as PushMsg;
	} catch {
		msg = { body: event.data?.text() ?? '' };
	}
	const title = typeof msg.title === 'string' && msg.title ? msg.title.slice(0, 80) : 'MO_WA 알림';
	const body = typeof msg.body === 'string' ? msg.body.slice(0, 600) : '';
	const tag = typeof msg.tag === 'string' ? msg.tag.slice(0, 64) : undefined;
	event.waitUntil(
		sw.registration.showNotification(title, {
			body,
			tag,
			icon: '/icon-192.png',
			badge: '/favicon-32.png',
			data: { url: safePath(msg.url) }
		})
	);
});

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const path = safePath((event.notification.data as { url?: unknown } | null)?.url);
	const target = new URL(path, sw.location.origin).href;
	event.waitUntil(
		(async () => {
			const wins = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			for (const w of wins) {
				if (new URL(w.url).origin !== sw.location.origin) continue;
				try {
					const moved = await w.navigate(target);
					await (moved ?? w).focus();
					return;
				} catch {
					/* 다른 창을 시도하거나 새로 연다 */
				}
			}
			await sw.clients.openWindow(target);
		})()
	);
});
