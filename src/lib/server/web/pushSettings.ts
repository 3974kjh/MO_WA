/**
 * B4 설정 화면 '폰 알림 받기' 준비 상태. 공개키(VAPID_PUBLIC_KEY — 브라우저 구독에 필요한 공개 값)만 내려보낸다.
 * 개인키·subject·구독 주소는 싣지 않는다. 키가 없거나(no_keys) 구독 표가 없으면(no_table) ready=false → 화면은 '준비 중'.
 */
import { env } from '$env/dynamic/private';
import { listPushSubscriptions, type RepoClient } from '$lib/server/repo';
import { readVapidConfig } from '$lib/server/push/config';

export type PushSettingsView =
	| { ready: true; publicKey: string; count: number }
	| { ready: false; publicKey: null; reason: 'no_keys' | 'no_table' | 'error' };

export async function loadPushSettings(
	repo: RepoClient,
	vars: Record<string, string | undefined> = env
): Promise<PushSettingsView> {
	const vapid = readVapidConfig({
		VAPID_PUBLIC_KEY: vars.VAPID_PUBLIC_KEY,
		VAPID_PRIVATE_KEY: vars.VAPID_PRIVATE_KEY,
		VAPID_SUBJECT: vars.VAPID_SUBJECT
	});
	if (!vapid) return { ready: false, publicKey: null, reason: 'no_keys' };
	try {
		const subs = await listPushSubscriptions(repo);
		if (subs.missing) return { ready: false, publicKey: null, reason: 'no_table' };
		if (subs.error) return { ready: false, publicKey: null, reason: 'error' };
		return { ready: true, publicKey: vapid.publicKey, count: subs.data.length };
	} catch {
		return { ready: false, publicKey: null, reason: 'error' };
	}
}
