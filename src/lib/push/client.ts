/**
 * B4 '폰 알림 받기' 브라우저 쪽 도우미(설정 화면에서만 지연 로드). 권한 요청은 버튼을 눌렀을 때만 한다.
 * 서비스 워커(/service-worker.js)는 여기서만 등록한다 — 다른 화면·홈은 이 코드를 받지 않는다.
 */

export type PushEnv = {
	supported: boolean;
	permission: 'default' | 'granted' | 'denied';
	/** 홈 화면에 설치한 앱(standalone)으로 열었는지 */
	installed: boolean;
};

type WinLike = {
	navigator?: { serviceWorker?: unknown };
	PushManager?: unknown;
	Notification?: { permission?: string };
	matchMedia?: (q: string) => { matches: boolean };
	isSecureContext?: boolean;
};

export function detectPushEnv(w: WinLike | undefined): PushEnv {
	const supported = !!(
		w &&
		w.isSecureContext !== false &&
		w.navigator?.serviceWorker &&
		w.PushManager &&
		w.Notification
	);
	const p = w?.Notification?.permission;
	const permission = p === 'granted' || p === 'denied' ? p : 'default';
	let installed: boolean;
	try {
		installed = !!w?.matchMedia?.('(display-mode: standalone)').matches;
	} catch {
		installed = false;
	}
	return { supported, permission, installed };
}

/** VAPID 공개키(base64url) → applicationServerKey 바이트 */
export function applicationServerKey(publicKey: string): Uint8Array<ArrayBuffer> {
	const b64 = publicKey.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	const out = new Uint8Array(new ArrayBuffer(bin.length));
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/** 지금 구독의 공개키가 서버 공개키와 같은지(키를 바꾼 뒤 옛 구독이면 다시 구독) */
export function sameServerKey(sub: PushSubscription, publicKey: string): boolean {
	const k = sub.options?.applicationServerKey;
	if (!k) return true; // 모르면 같다고 본다
	const a = new Uint8Array(k);
	const b = applicationServerKey(publicKey);
	return a.length === b.length && a.every((v, i) => v === b[i]);
}

export type PushApiResult = {
	ok: boolean;
	reason?: string;
	status?: number;
	retry_after?: number;
};

async function call(
	method: 'POST' | 'DELETE',
	path: string,
	body: unknown
): Promise<PushApiResult> {
	try {
		const res = await fetch(path, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
			credentials: 'same-origin'
		});
		const j = (await res.json().catch(() => ({}))) as PushApiResult;
		return {
			ok: res.ok && j.ok !== false,
			reason: j.reason,
			status: res.status,
			retry_after: typeof j.retry_after === 'number' ? j.retry_after : undefined
		};
	} catch {
		return { ok: false, reason: 'network' };
	}
}

export const saveSubscription = (sub: PushSubscription, label: string | null) =>
	call('POST', '/settings/push', { ...sub.toJSON(), label });
export const removeSubscription = (endpoint: string) =>
	call('DELETE', '/settings/push', { endpoint });
export const sendTestPush = (endpoint: string) => call('POST', '/settings/push/test', { endpoint });

/** 짧은 기기 이름(설정 목록 구분용, 개인정보 없이) */
export function deviceLabel(ua: string): string {
	if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
	if (/Android/i.test(ua)) return 'Android';
	if (/iPhone|iPad/i.test(ua)) return 'iOS';
	if (/Windows/i.test(ua)) return 'Windows';
	if (/Mac OS/i.test(ua)) return 'Mac';
	return 'Browser';
}

export async function registerPushWorker(dev: boolean): Promise<ServiceWorkerRegistration> {
	await navigator.serviceWorker.register('/service-worker.js', {
		scope: '/',
		type: dev ? 'module' : 'classic'
	});
	return navigator.serviceWorker.ready;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
	const reg = await navigator.serviceWorker.getRegistration('/');
	return (await reg?.pushManager.getSubscription()) ?? null;
}
