import { describe, expect, it } from 'vitest';
import { applicationServerKey, detectPushEnv, deviceLabel } from './client';

describe('detectPushEnv', () => {
	const full = {
		isSecureContext: true,
		navigator: { serviceWorker: {} },
		PushManager: function () {},
		Notification: { permission: 'default' },
		matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' })
	};
	it('지원·설치됨', () => {
		expect(detectPushEnv(full)).toEqual({
			supported: true,
			permission: 'default',
			installed: true
		});
	});
	it('PushManager·서비스 워커·Notification 중 하나라도 없으면 미지원', () => {
		expect(detectPushEnv({ ...full, PushManager: undefined }).supported).toBe(false);
		expect(detectPushEnv({ ...full, navigator: {} }).supported).toBe(false);
		expect(detectPushEnv({ ...full, Notification: undefined }).supported).toBe(false);
		expect(detectPushEnv({ ...full, isSecureContext: false }).supported).toBe(false);
		expect(detectPushEnv(undefined).supported).toBe(false);
	});
	it('권한 차단·미설치', () => {
		const e = detectPushEnv({
			...full,
			Notification: { permission: 'denied' },
			matchMedia: () => ({ matches: false })
		});
		expect(e).toMatchObject({ permission: 'denied', installed: false });
	});
});

describe('applicationServerKey', () => {
	it('base64url → 바이트(패딩 없이)', () => {
		expect([...applicationServerKey('AQID_-8')]).toEqual([1, 2, 3, 255, 239]);
	});
});

describe('deviceLabel', () => {
	it('개인정보 없는 짧은 이름', () => {
		expect(deviceLabel('Mozilla/5.0 (Linux; Android 14; SM-S921N) SamsungBrowser/25.0')).toBe(
			'Samsung Internet'
		);
		expect(deviceLabel('Mozilla/5.0 (Linux; Android 14; SM-S921N) Chrome/131')).toBe('Android');
		expect(deviceLabel('')).toBe('Browser');
	});
});
