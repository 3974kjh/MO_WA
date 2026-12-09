/**
 * B4 브라우저 구독(PushSubscription.toJSON()) 검증. 서버가 이 주소로 요청을 보내므로(SSRF 방지)
 * 알려진 웹 푸시 서비스 호스트만 받는다: FCM(크롬·삼성 인터넷·엣지 안드로이드), Mozilla, Windows(WNS), Apple.
 */
import { b64urlDecode } from './webpush';

const PUSH_HOST_SUFFIXES = [
	'fcm.googleapis.com',
	'android.googleapis.com',
	'push.services.mozilla.com',
	'notify.windows.com',
	'push.apple.com'
] as const;

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
	if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
	let u: URL;
	try {
		u = new URL(endpoint);
	} catch {
		return false;
	}
	if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
	const h = u.hostname.toLowerCase();
	return PUSH_HOST_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}

function keyBytes(v: unknown, len: number): string | null {
	if (typeof v !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(v) || v.length > 100) return null;
	const raw = v.replace(/=+$/, '');
	try {
		const b = b64urlDecode(raw);
		return b.length === len ? raw : null;
	} catch {
		return null;
	}
}

export type ParsedSubscription = {
	endpoint: string;
	p256dh: string;
	auth: string;
	label: string | null;
};

/** 구독 본문 검증. 틀리면 null(이유는 돌려주지 않는다 — 화면은 '다시 시도'만 보여 준다) */
export function parseSubscriptionBody(body: unknown): ParsedSubscription | null {
	if (!body || typeof body !== 'object') return null;
	const b = body as { endpoint?: unknown; keys?: unknown; label?: unknown };
	if (!isAllowedPushEndpoint(b.endpoint)) return null;
	const keys = (b.keys ?? {}) as { p256dh?: unknown; auth?: unknown };
	const p256dh = keyBytes(keys.p256dh, 65);
	const auth = keyBytes(keys.auth, 16);
	if (!p256dh || !auth || b64urlDecode(p256dh)[0] !== 0x04) return null;
	let label: string | null = null;
	if (typeof b.label === 'string') {
		label = Array.from(b.label.replace(/[^\p{L}\p{N} ._()-]/gu, '').trim())
			.slice(0, 40)
			.join('');
		if (!label) label = null;
	}
	return { endpoint: b.endpoint, p256dh, auth, label };
}

/** 지우기 요청: endpoint만 */
export function parseEndpointBody(body: unknown): string | null {
	const e = (body as { endpoint?: unknown } | null)?.endpoint;
	return typeof e === 'string' && e.startsWith('https://') && e.length <= 1024 ? e : null;
}
