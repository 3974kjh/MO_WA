/**
 * B4 Web Push 발송 — WebCrypto만 쓴다(Workers·Node 공통, Node 전용 라이브러리 없음).
 * - VAPID(RFC 8292): JWT ES256(P-256, SHA-256) 서명, `Authorization: vapid t=<jwt>, k=<공개키>`
 * - 본문 암호화(RFC 8291 + RFC 8188 aes128gcm): 받는 기기 키(p256dh)와 임시 키의 ECDH → HKDF → AES-128-GCM, 레코드 1개
 * 비밀값(개인키·구독 키)은 로그·응답에 싣지 않는다. 시험용 고정값(salt·임시 키)은 옵션으로만 주입한다(RFC 8291 부록 A 벡터).
 */

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
	let s = '';
	for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): Uint8Array {
	const t = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

/** WebCrypto에 넘길 때 ArrayBuffer 하나로(SharedArrayBuffer 타입 문제 회피) */
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	const k = await crypto.subtle.importKey(
		'raw',
		buf(key),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	return new Uint8Array(await crypto.subtle.sign('HMAC', k, buf(data)));
}

/** HKDF(SHA-256), 출력 ≤32바이트라 Expand 1블록이면 된다(RFC 8291 §3.3 표기 그대로). */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
	const prk = await hmac(salt, ikm);
	return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, len);
}

/** P-256 비압축 공개키(65바이트) → JWK x·y */
function pointToXY(pub: Uint8Array): { x: string; y: string } {
	if (pub.length !== 65 || pub[0] !== 4) throw new Error('invalid P-256 public key');
	return { x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)) };
}

export type PushKeys = { p256dh: string; auth: string };
export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

export type EncryptOptions = {
	/** 시험용: 고정 salt(16바이트) */
	salt?: Uint8Array;
	/** 시험용: 고정 임시 키(as_private d, as_public 65바이트) */
	asKey?: { privateKey: Uint8Array; publicKey: Uint8Array };
	/** 레코드 크기(기본 4096) */
	rs?: number;
};

/** RFC 8291 aes128gcm 본문(헤더 86바이트 + 암호문). */
export async function encryptPayload(
	keys: PushKeys,
	plaintext: Uint8Array,
	opts: EncryptOptions = {}
): Promise<Uint8Array> {
	const uaPublic = b64urlDecode(keys.p256dh);
	const authSecret = b64urlDecode(keys.auth);
	if (authSecret.length !== 16) throw new Error('invalid auth secret');
	const uaKey = await crypto.subtle.importKey(
		'jwk',
		{ kty: 'EC', crv: 'P-256', ...pointToXY(uaPublic), ext: true },
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		[]
	);
	let asPrivate: CryptoKey;
	let asPublic: Uint8Array;
	if (opts.asKey) {
		asPublic = opts.asKey.publicKey;
		asPrivate = await crypto.subtle.importKey(
			'jwk',
			{
				kty: 'EC',
				crv: 'P-256',
				...pointToXY(asPublic),
				d: b64urlEncode(opts.asKey.privateKey),
				ext: true
			},
			{ name: 'ECDH', namedCurve: 'P-256' },
			false,
			['deriveBits']
		);
	} else {
		const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
			'deriveBits'
		])) as CryptoKeyPair;
		asPrivate = pair.privateKey;
		asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
	}
	const ecdh = new Uint8Array(
		await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256)
	);
	const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
	const ikm = await hkdf(authSecret, ecdh, keyInfo, 32);
	const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
	const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
	const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
	const rs = opts.rs ?? 4096;
	// 레코드 1개: 평문 + 0x02(마지막 레코드 구분자). 태그 16바이트까지 rs 안에 들어가야 한다.
	if (plaintext.length + 1 + 16 > rs) throw new Error('payload too large for one record');
	const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
	const ct = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv: buf(nonce) },
			aes,
			buf(concat(plaintext, new Uint8Array([2])))
		)
	);
	const header = new Uint8Array(21);
	header.set(salt, 0);
	new DataView(header.buffer).setUint32(16, rs);
	header[20] = asPublic.length;
	return concat(header, asPublic, ct);
}

/** VAPID JWT(ES256). aud = 푸시 서비스 origin, exp ≤ 24시간(여기선 12시간). */
export async function vapidJwt(
	vapid: VapidConfig,
	audience: string,
	nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
	const pub = b64urlDecode(vapid.publicKey);
	const key = await crypto.subtle.importKey(
		'jwk',
		{ kty: 'EC', crv: 'P-256', ...pointToXY(pub), d: vapid.privateKey, ext: true },
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['sign']
	);
	const head = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
	const body = b64urlEncode(
		enc.encode(JSON.stringify({ aud: audience, exp: nowSec + 12 * 3600, sub: vapid.subject }))
	);
	const input = `${head}.${body}`;
	// WebCrypto ECDSA 서명은 r||s(64바이트) — JWS ES256 형식 그대로
	const sig = new Uint8Array(
		await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, buf(enc.encode(input)))
	);
	return `${input}.${b64urlEncode(sig)}`;
}

/**
 * B4 Nit-6: 같은 푸시 서비스(aud)로 여러 기기에 보낼 때 JWT를 기기마다 다시 서명하지 않는다.
 * 같은 VAPID 키·subject·aud면 JWT_REUSE_MS(1시간, exp 12시간보다 훨씬 짧음) 동안 재사용하고, 동시에 부르면 한 번만 서명한다.
 * 개인 키는 캐시 키에 넣지 않는다(공개 키·subject·aud만). 실패한 서명은 캐시에 남기지 않는다.
 */
export const JWT_REUSE_MS = 3_600_000;
const jwtCache = new Map<string, { at: number; jwt: Promise<string> }>();
export function resetVapidJwtCache(): void {
	jwtCache.clear();
}
function cachedVapidJwt(vapid: VapidConfig, audience: string, now = Date.now()): Promise<string> {
	const key = `${vapid.publicKey}|${vapid.subject}|${audience}`;
	const hit = jwtCache.get(key);
	if (hit && now - hit.at < JWT_REUSE_MS) return hit.jwt;
	if (jwtCache.size >= 16) jwtCache.clear();
	const jwt = vapidJwt(vapid, audience, Math.floor(now / 1000));
	jwtCache.set(key, { at: now, jwt });
	jwt.catch(() => {
		if (jwtCache.get(key)?.jwt === jwt) jwtCache.delete(key);
	});
	return jwt;
}

export type PushSubscriptionRecord = {
	id?: string;
	endpoint: string;
	p256dh: string;
	auth: string;
};

/** 푸시 서비스 한 번 호출의 제한 시간 */
export const PUSH_TIMEOUT_MS = 5000;

export type PushRequest = { url: string; init: RequestInit };

/** 푸시 서비스에 보낼 요청 하나(암호화·서명 포함). */
export async function buildPushRequest(
	sub: PushSubscriptionRecord,
	payload: string,
	vapid: VapidConfig,
	opts: EncryptOptions & {
		ttl?: number;
		urgency?: 'normal' | 'high';
		topic?: string;
		timeoutMs?: number;
	} = {}
): Promise<PushRequest> {
	const url = new URL(sub.endpoint);
	if (url.protocol !== 'https:') throw new Error('push endpoint must be https');
	const body = await encryptPayload(sub, enc.encode(payload), opts);
	const jwt = await cachedVapidJwt(vapid, url.origin);
	const headers: Record<string, string> = {
		authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
		'content-encoding': 'aes128gcm',
		'content-type': 'application/octet-stream',
		ttl: String(opts.ttl ?? 86_400),
		urgency: opts.urgency ?? 'normal'
	};
	// Topic: 같은 주제의 아직 안 간 알림은 새 것으로 바뀐다(≤32자 base64url)
	if (opts.topic) headers.topic = opts.topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
	// B4 리뷰 L-2: 리다이렉트를 따라가지 않는다(허용 목록 밖으로 암호문·VAPID JWT가 나가지 않게, 3xx는 실패) + 5초 제한(B4 Nit-5)
	return {
		url: url.toString(),
		init: {
			method: 'POST',
			headers,
			body: buf(body),
			redirect: 'manual',
			signal: AbortSignal.timeout(opts.timeoutMs ?? PUSH_TIMEOUT_MS)
		}
	};
}

export type PushSendResult = {
	/** 구독 id(있으면) — 응답·로그에 endpoint 원문은 싣지 않는다 */
	id?: string;
	host: string;
	status: number;
	/** 404·410: 구독이 없어졌다 → 지운다 */
	gone: boolean;
	ok: boolean;
};

export async function sendPush(
	sub: PushSubscriptionRecord,
	payload: string,
	vapid: VapidConfig,
	fetchFn: typeof fetch = fetch,
	opts: { ttl?: number; urgency?: 'normal' | 'high'; topic?: string; timeoutMs?: number } = {}
): Promise<PushSendResult> {
	let host = '';
	try {
		host = new URL(sub.endpoint).host;
		const req = await buildPushRequest(sub, payload, vapid, opts);
		const res = await fetchFn(req.url, req.init);
		// 본문은 쓰지 않는다(연결 정리)
		await res.body?.cancel().catch(() => {});
		return {
			id: sub.id,
			host,
			status: res.status,
			gone: res.status === 404 || res.status === 410,
			ok: res.status >= 200 && res.status < 300
		};
	} catch {
		return { id: sub.id, host, status: 0, gone: false, ok: false };
	}
}
