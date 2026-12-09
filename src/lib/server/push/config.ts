/**
 * B4 VAPID 설정 읽기. 키 3개(VAPID_PUBLIC_KEY·VAPID_PRIVATE_KEY·VAPID_SUBJECT) 중 하나라도 없거나 모양이 틀리면
 * null — 웹 푸시는 조용히 꺼진다(알림 계산·피드 응답은 그대로). 값은 로그·응답에 싣지 않는다.
 */
import type { VapidConfig } from './webpush';

const B64URL = /^[A-Za-z0-9_-]+$/;

export type VapidEnv = {
	VAPID_PUBLIC_KEY?: string;
	VAPID_PRIVATE_KEY?: string;
	VAPID_SUBJECT?: string;
};

export function readVapidConfig(env: VapidEnv | null | undefined): VapidConfig | null {
	const publicKey = env?.VAPID_PUBLIC_KEY?.trim() ?? '';
	const privateKey = env?.VAPID_PRIVATE_KEY?.trim() ?? '';
	const subject = env?.VAPID_SUBJECT?.trim() ?? '';
	// 비압축 P-256 공개키 65바이트 = base64url 87자, 개인키 32바이트 = 43자
	if (publicKey.length !== 87 || !B64URL.test(publicKey) || !publicKey.startsWith('B')) return null;
	if (privateKey.length !== 43 || !B64URL.test(privateKey)) return null;
	if (!/^(mailto:\S+@\S+|https:\/\/\S+)$/.test(subject)) return null;
	return { publicKey, privateKey, subject };
}
