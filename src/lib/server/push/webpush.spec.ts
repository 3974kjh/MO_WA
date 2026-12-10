/**
 * B4 웹 푸시 암호화·서명. RFC 8291 부록 A 시험 벡터(고정 salt·임시 키)로 본문이 바이트 단위로 같은지,
 * 무작위 경로는 받는 쪽 개인키로 풀어 보고, VAPID JWT는 공개키로 서명을 검증한다.
 */
import { describe, expect, it, vi } from 'vitest';
import {
	b64urlDecode,
	b64urlEncode,
	buildPushRequest,
	encryptPayload,
	sendPush,
	PUSH_TIMEOUT_MS,
	JWT_REUSE_MS,
	resetVapidJwtCache,
	vapidJwt,
	type VapidConfig
} from './webpush';
import { readVapidConfig } from './config';

const V = {
	plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
	asPublic:
		'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
	asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
	uaPublic:
		'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
	uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
	salt: 'DGv6ra1nlYgDCS1FRnbzlw',
	auth: 'BTBZMqHH6r4Tts7J_aSIgg',
	header:
		'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
	ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
	body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
};

const ab = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;

/** 받는 쪽(브라우저) 복호화 — 시험 전용(RFC 8291 §3.4 받는 쪽 절차) */
async function decryptAsUa(body: Uint8Array, uaPrivate: string, uaPublic: string, auth: string) {
	const salt = body.slice(0, 16);
	const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
	const idlen = body[20]!;
	const asPublic = body.slice(21, 21 + idlen);
	const ct = body.slice(21 + idlen);
	const xy = (p: Uint8Array) => ({ x: b64urlEncode(p.slice(1, 33)), y: b64urlEncode(p.slice(33)) });
	const ua = b64urlDecode(uaPublic);
	const priv = await crypto.subtle.importKey(
		'jwk',
		{ kty: 'EC', crv: 'P-256', ...xy(ua), d: uaPrivate },
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		['deriveBits']
	);
	const pub = await crypto.subtle.importKey(
		'jwk',
		{ kty: 'EC', crv: 'P-256', ...xy(asPublic) },
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		[]
	);
	const ecdh = new Uint8Array(
		await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
	);
	const h = async (k: Uint8Array, d: Uint8Array) =>
		new Uint8Array(
			await crypto.subtle.sign(
				'HMAC',
				await crypto.subtle.importKey('raw', ab(k), { name: 'HMAC', hash: 'SHA-256' }, false, [
					'sign'
				]),
				ab(d)
			)
		);
	const te = new TextEncoder();
	const cat = (...a: Uint8Array[]) => {
		const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
		let i = 0;
		for (const x of a) {
			o.set(x, i);
			i += x.length;
		}
		return o;
	};
	const one = new Uint8Array([1]);
	const ikm = (
		await h(await h(b64urlDecode(auth), ecdh), cat(te.encode('WebPush: info\0'), ua, asPublic, one))
	).slice(0, 32);
	const prk = await h(salt, ikm);
	const cek = (await h(prk, cat(te.encode('Content-Encoding: aes128gcm\0'), one))).slice(0, 16);
	const nonce = (await h(prk, cat(te.encode('Content-Encoding: nonce\0'), one))).slice(0, 12);
	const pt = new Uint8Array(
		await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: nonce },
			await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']),
			ct
		)
	);
	return { rs, text: new TextDecoder().decode(pt.slice(0, -1)), delimiter: pt[pt.length - 1] };
}

async function makeVapid(): Promise<VapidConfig> {
	const k = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
		'sign',
		'verify'
	])) as CryptoKeyPair;
	const raw = new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey));
	const jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
	return { publicKey: b64urlEncode(raw), privateKey: jwk.d!, subject: 'https://mo-wa.pages.dev' };
}

describe('RFC 8291 aes128gcm', () => {
	it('부록 A 시험 벡터와 바이트 단위로 같다(헤더 86바이트 + 암호문)', async () => {
		const out = await encryptPayload(
			{ p256dh: V.uaPublic, auth: V.auth },
			b64urlDecode(V.plaintext),
			{
				salt: b64urlDecode(V.salt),
				asKey: { privateKey: b64urlDecode(V.asPrivate), publicKey: b64urlDecode(V.asPublic) }
			}
		);
		expect(b64urlEncode(out.slice(0, 86))).toBe(V.header);
		expect(b64urlEncode(out.slice(86))).toBe(V.ciphertext);
		expect(b64urlEncode(out)).toBe(V.body);
		// 86 + (41자 + 구분자 1 + 태그 16) = 144. RFC §5 예시 머리의 Content-Length: 145는 본문 base64url(위 body)과 맞지 않는 표기 오류
		expect(out.length).toBe(144);
	});

	it('무작위 salt·임시 키 경로: 받는 쪽 개인키로 풀면 원문 + 구분자 0x02, 매번 다른 본문', async () => {
		const keys = { p256dh: V.uaPublic, auth: V.auth };
		const msg = new TextEncoder().encode('{"title":"감시가 도달","body":"삼성전자 70,000원"}');
		const a = await encryptPayload(keys, msg);
		const b = await encryptPayload(keys, msg);
		expect(b64urlEncode(a)).not.toBe(b64urlEncode(b));
		const d = await decryptAsUa(a, V.uaPrivate, V.uaPublic, V.auth);
		expect(d).toEqual({
			rs: 4096,
			text: '{"title":"감시가 도달","body":"삼성전자 70,000원"}',
			delimiter: 2
		});
	});

	it('잘못된 키·너무 긴 본문은 거부', async () => {
		await expect(
			encryptPayload({ p256dh: V.uaPublic, auth: 'AAAA' }, new Uint8Array(1))
		).rejects.toThrow();
		await expect(
			encryptPayload({ p256dh: 'BAAA', auth: V.auth }, new Uint8Array(1))
		).rejects.toThrow();
		await expect(
			encryptPayload({ p256dh: V.uaPublic, auth: V.auth }, new Uint8Array(4080))
		).rejects.toThrow(/too large/);
	});
});

describe('VAPID (RFC 8292)', () => {
	it('JWT ES256: 공개키로 서명 검증 · aud=origin · exp 12시간 · sub', async () => {
		const vapid = await makeVapid();
		const jwt = await vapidJwt(vapid, 'https://fcm.googleapis.com', 1_800_000_000);
		const [h, p, s] = jwt.split('.');
		expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h!)))).toEqual({
			typ: 'JWT',
			alg: 'ES256'
		});
		expect(JSON.parse(new TextDecoder().decode(b64urlDecode(p!)))).toEqual({
			aud: 'https://fcm.googleapis.com',
			exp: 1_800_000_000 + 43_200,
			sub: 'https://mo-wa.pages.dev'
		});
		const pub = await crypto.subtle.importKey(
			'raw',
			ab(b64urlDecode(vapid.publicKey)),
			{ name: 'ECDSA', namedCurve: 'P-256' },
			false,
			['verify']
		);
		const sig = b64urlDecode(s!);
		expect(sig.length).toBe(64);
		expect(
			await crypto.subtle.verify(
				{ name: 'ECDSA', hash: 'SHA-256' },
				pub,
				ab(sig),
				new TextEncoder().encode(`${h}.${p}`)
			)
		).toBe(true);
	});

	it('요청: https만 · Authorization vapid t,k · aes128gcm · TTL · Topic 정리', async () => {
		const vapid = await makeVapid();
		const sub = { endpoint: 'https://fcm.googleapis.com/wp/abc', p256dh: V.uaPublic, auth: V.auth };
		const r = await buildPushRequest(sub, 'x', vapid, { ttl: 3600, topic: 'alert:005930/hit!' });
		const h = r.init.headers as Record<string, string>;
		expect(r.url).toBe(sub.endpoint);
		expect(h.authorization).toMatch(
			new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${vapid.publicKey}$`)
		);
		expect(h['content-encoding']).toBe('aes128gcm');
		expect(h.ttl).toBe('3600');
		expect(h.topic).toBe('alert005930hit');
		await expect(buildPushRequest({ ...sub, endpoint: 'http://x/y' }, 'x', vapid)).rejects.toThrow(
			/https/
		);
	});

	it('sendPush: 201 성공 · 404/410은 gone · 네트워크 오류는 실패(던지지 않음)', async () => {
		const vapid = await makeVapid();
		const sub = {
			id: 's1',
			endpoint: 'https://push.example.net/p/1',
			p256dh: V.uaPublic,
			auth: V.auth
		};
		const f = vi.fn();
		f.mockResolvedValueOnce(new Response(null, { status: 201 }));
		f.mockResolvedValueOnce(new Response('gone', { status: 410 }));
		f.mockResolvedValueOnce(new Response('nf', { status: 404 }));
		f.mockResolvedValueOnce(new Response('busy', { status: 429 }));
		f.mockRejectedValueOnce(new Error('net'));
		const got = [];
		for (let i = 0; i < 5; i++)
			got.push(await sendPush(sub, 'x', vapid, f as unknown as typeof fetch));
		expect(got.map((g) => [g.status, g.ok, g.gone])).toEqual([
			[201, true, false],
			[410, false, true],
			[404, false, true],
			[429, false, false],
			[0, false, false]
		]);
		expect(got.every((g) => g.host === 'push.example.net' && g.id === 's1')).toBe(true);
	});
});

describe('B4 리뷰 L-2 — 리다이렉트 안 따라감 · 시간 제한 · 삭제는 404/410만', () => {
	const sub = {
		id: 's1',
		endpoint: 'https://push.example.net/p/1',
		p256dh: V.uaPublic,
		auth: V.auth
	};
	it('요청은 redirect=manual + AbortSignal(기본 5초)', async () => {
		const vapid = await makeVapid();
		const r = await buildPushRequest(sub, 'x', vapid);
		expect(r.init.redirect).toBe('manual');
		expect(r.init.signal).toBeInstanceOf(AbortSignal);
		expect(PUSH_TIMEOUT_MS).toBe(5000);
		expect((r.init.signal as AbortSignal).aborted).toBe(false);
	});
	it('timeoutMs가 지나면 fetch가 중단되고 status 0 실패(던지지 않음, 지우지 않음)', async () => {
		const vapid = await makeVapid();
		const f = ((_u: string, init: RequestInit) =>
			new Promise((_res, rej) => {
				init.signal!.addEventListener('abort', () => rej(new Error('aborted')));
			})) as unknown as typeof fetch;
		const r = await sendPush(sub, 'x', vapid, f, { timeoutMs: 20 });
		expect(r).toMatchObject({ status: 0, ok: false, gone: false });
	});
	it.each([0, 301, 302, 307, 308, 400, 401, 403, 413, 429, 500, 502, 503])(
		'상태 %i는 실패이고 구독을 지우지 않는다(gone=false)',
		async (status) => {
			const vapid = await makeVapid();
			const f = vi.fn(async () =>
				status === 0 ? Promise.reject(new Error('net')) : new Response(null, { status })
			);
			const r = await sendPush(sub, 'x', vapid, f as unknown as typeof fetch);
			expect(r.ok).toBe(false);
			expect(r.gone).toBe(false);
		}
	);
	it.each([404, 410])('상태 %i만 gone=true', async (status) => {
		const vapid = await makeVapid();
		const f = vi.fn(async () => new Response(null, { status }));
		expect((await sendPush(sub, 'x', vapid, f as unknown as typeof fetch)).gone).toBe(true);
	});
});

describe('readVapidConfig', () => {
	it('셋 다 있고 모양이 맞을 때만 켜진다(없거나 틀리면 null = 조용히 끔)', async () => {
		const v = await makeVapid();
		const env = {
			VAPID_PUBLIC_KEY: v.publicKey,
			VAPID_PRIVATE_KEY: v.privateKey,
			VAPID_SUBJECT: v.subject
		};
		expect(readVapidConfig(env)).toEqual(v);
		expect(readVapidConfig({ ...env, VAPID_SUBJECT: 'mailto:me@example.com' })?.subject).toBe(
			'mailto:me@example.com'
		);
		expect(readVapidConfig(null)).toBeNull();
		expect(readVapidConfig({})).toBeNull();
		expect(readVapidConfig({ ...env, VAPID_PRIVATE_KEY: '' })).toBeNull();
		expect(readVapidConfig({ ...env, VAPID_PUBLIC_KEY: v.publicKey.slice(1) })).toBeNull();
		expect(readVapidConfig({ ...env, VAPID_SUBJECT: 'http://insecure' })).toBeNull();
	});
});

describe('B4 Nit-6 — 같은 푸시 서비스로 여러 기기에 보낼 때 JWT 재사용', () => {
	const sub2 = {
		endpoint: 'https://fcm.googleapis.com/fcm/send/other',
		p256dh: V.uaPublic,
		auth: V.auth
	};
	const sub1 = { ...sub2, endpoint: 'https://fcm.googleapis.com/fcm/send/abc' };
	const sub3 = { ...sub2, endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/x' };
	const jwtOf = (r: { init: RequestInit }) =>
		(r.init.headers as Record<string, string>).authorization!.split('t=')[1]!.split(',')[0];
	it('같은 aud는 한 번만 서명(동시 호출 포함), 다른 aud는 따로, 1시간 뒤엔 새로 서명', async () => {
		resetVapidJwtCache();
		const v = readVapidConfig({
			VAPID_PUBLIC_KEY: V.asPublic,
			VAPID_PRIVATE_KEY: V.asPrivate,
			VAPID_SUBJECT: 'https://mo-wa.pages.dev'
		})!;
		const spy = vi.spyOn(crypto.subtle, 'sign');
		const [a, b, c] = await Promise.all([
			buildPushRequest(sub1, 'x', v),
			buildPushRequest(sub2, 'x', v),
			buildPushRequest(sub3, 'x', v)
		]);
		expect(jwtOf(a)).toBe(jwtOf(b));
		expect(jwtOf(c)).not.toBe(jwtOf(a));
		expect(spy.mock.calls.filter((x) => (x[0] as { name: string }).name === 'ECDSA')).toHaveLength(
			2
		);
		const again = await buildPushRequest(sub1, 'x', v);
		expect(jwtOf(again)).toBe(jwtOf(a));
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(Date.now() + JWT_REUSE_MS + 1000);
		const later = await buildPushRequest(sub1, 'x', v);
		vi.useRealTimers();
		expect(jwtOf(later)).not.toBe(jwtOf(a));
		spy.mockRestore();
	});
});
