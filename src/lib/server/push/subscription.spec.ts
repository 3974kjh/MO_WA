import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint, parseEndpointBody, parseSubscriptionBody } from './subscription';

// RFC 8291 부록 A 받는 쪽 공개키·auth
const P256 =
	'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const EP = 'https://fcm.googleapis.com/fcm/send/abc:DEF';

describe('isAllowedPushEndpoint (SSRF 방지)', () => {
	it.each([
		EP,
		'https://updates.push.services.mozilla.com/wpush/v2/x',
		'https://wns2-par02p.notify.windows.com/w/?token=x',
		'https://web.push.apple.com/QH'
	])('알려진 푸시 서비스 %s', (u) => expect(isAllowedPushEndpoint(u)).toBe(true));
	it.each([
		'http://fcm.googleapis.com/x',
		'https://fcm.googleapis.com.evil.example/x',
		'https://evilfcm.googleapis.com.attacker/x',
		'https://notfcm.googleapis.co/x',
		'https://169.254.169.254/latest',
		'https://user:pw@fcm.googleapis.com/x',
		'https://fcm.googleapis.com:8443/x',
		'https://mo-wa.pages.dev/api/mcp',
		'nonsense',
		'https://fcm.googleapis.com/' + 'a'.repeat(1100)
	])('거부 %s', (u) => expect(isAllowedPushEndpoint(u)).toBe(false));
});

describe('parseSubscriptionBody', () => {
	it('브라우저 toJSON() 모양을 받는다(라벨은 짧게 정리)', () => {
		expect(
			parseSubscriptionBody({
				endpoint: EP,
				expirationTime: null,
				keys: { p256dh: P256, auth: AUTH },
				label: 'Samsung Internet<script>'
			})
		).toEqual({ endpoint: EP, p256dh: P256, auth: AUTH, label: 'Samsung Internetscript' });
	});
	it('키 길이·모양이 틀리면 null', () => {
		expect(parseSubscriptionBody({ endpoint: EP, keys: { p256dh: AUTH, auth: AUTH } })).toBeNull();
		expect(parseSubscriptionBody({ endpoint: EP, keys: { p256dh: P256, auth: P256 } })).toBeNull();
		expect(
			parseSubscriptionBody({ endpoint: EP, keys: { p256dh: 'A' + P256.slice(1), auth: AUTH } })
		).toBeNull();
		expect(parseSubscriptionBody({ endpoint: EP })).toBeNull();
		expect(parseSubscriptionBody(null)).toBeNull();
		expect(
			parseSubscriptionBody({
				endpoint: 'https://evil.example/x',
				keys: { p256dh: P256, auth: AUTH }
			})
		).toBeNull();
	});
	it('지우기 본문은 https endpoint만', () => {
		expect(parseEndpointBody({ endpoint: EP })).toBe(EP);
		expect(parseEndpointBody({ endpoint: 'http://x' })).toBeNull();
		expect(parseEndpointBody({})).toBeNull();
	});
});
