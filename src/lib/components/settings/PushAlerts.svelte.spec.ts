/**
 * B4 '폰 알림 받기': 준비 중 · 미지원 · 차단 · 미설치 안내 · 켜기(권한은 버튼에서만) · 끄기.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const m = vi.hoisted(() => ({
	env: { supported: true, permission: 'default', installed: false } as {
		supported: boolean;
		permission: 'default' | 'granted' | 'denied';
		installed: boolean;
	},
	current: null as unknown,
	registerPushWorker: vi.fn(),
	saveSubscription: vi.fn(),
	removeSubscription: vi.fn(),
	sendTestPush: vi.fn()
}));
vi.mock('$lib/push/client', async (orig) => ({
	...(await orig<typeof import('$lib/push/client')>()),
	detectPushEnv: () => ({ ...m.env }),
	currentSubscription: async () => m.current,
	registerPushWorker: m.registerPushWorker,
	saveSubscription: m.saveSubscription,
	removeSubscription: m.removeSubscription,
	sendTestPush: m.sendTestPush
}));

import PushAlerts from './PushAlerts.svelte';

const KEY =
	'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const ready = { ready: true as const, publicKey: KEY, count: 0 };
const fakeSub = () => ({
	endpoint: 'https://fcm.googleapis.com/fcm/send/x',
	options: { applicationServerKey: null },
	unsubscribe: vi.fn(async () => true),
	toJSON: () => ({})
});

let requestPermission: ReturnType<typeof vi.fn>;
beforeEach(() => {
	m.env = { supported: true, permission: 'default', installed: false };
	m.current = null;
	vi.clearAllMocks();
	requestPermission = vi.fn(async () => 'granted');
	vi.stubGlobal('Notification', { permission: 'default', requestPermission });
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('PushAlerts', () => {
	it('서버 준비 전(키·표 없음)이면 준비 중만 보이고 권한을 묻지 않는다', async () => {
		render(PushAlerts, { push: { ready: false, reason: 'no_keys' } });
		await expect.element(page.getByTestId('push-not-ready')).toHaveTextContent('준비 중');
		expect(page.getByRole('button').elements()).toHaveLength(0);
		expect(requestPermission).not.toHaveBeenCalled();
	});

	it('미지원 브라우저 안내', async () => {
		m.env.supported = false;
		render(PushAlerts, { push: ready });
		await expect.element(page.getByTestId('push-unsupported')).toBeVisible();
	});

	it('차단돼 있으면 폰 설정에서 허용하는 방법을 안내', async () => {
		m.env.permission = 'denied';
		render(PushAlerts, { push: ready });
		await expect.element(page.getByTestId('push-denied')).toHaveTextContent('알림에서 허용');
	});

	it('설치 안 한 브라우저면 설치 안내 + 켜기 버튼. 열기만 해서는 권한을 묻지 않는다', async () => {
		render(PushAlerts, { push: ready });
		await expect.element(page.getByTestId('push-install-hint')).toBeVisible();
		await expect.element(page.getByRole('button', { name: '폰 알림 받기' })).toBeVisible();
		expect(requestPermission).not.toHaveBeenCalled();
	});

	it('켜기: 버튼을 누르면 권한 → 구독 → 서버 저장, 받는 중으로 바뀐다', async () => {
		m.env.installed = true;
		const sub = fakeSub();
		const subscribe = vi.fn(async () => sub);
		m.registerPushWorker.mockResolvedValue({
			pushManager: { getSubscription: async () => null, subscribe }
		});
		m.saveSubscription.mockResolvedValue({ ok: true });
		render(PushAlerts, { push: ready });
		await page.getByRole('button', { name: '폰 알림 받기' }).click();
		await expect.element(page.getByTestId('push-on')).toBeVisible();
		expect(requestPermission).toHaveBeenCalledTimes(1);
		expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
		expect(m.saveSubscription).toHaveBeenCalledTimes(1);
	});

	it('권한을 거절하면 구독하지 않고 차단 안내', async () => {
		requestPermission.mockResolvedValue('denied');
		render(PushAlerts, { push: ready });
		await page.getByRole('button', { name: '폰 알림 받기' }).click();
		await expect.element(page.getByTestId('push-denied')).toBeVisible();
		expect(m.registerPushWorker).not.toHaveBeenCalled();
	});

	it('서버 저장이 실패하면 브라우저 구독도 되돌린다', async () => {
		const sub = fakeSub();
		m.registerPushWorker.mockResolvedValue({
			pushManager: { getSubscription: async () => null, subscribe: async () => sub }
		});
		m.saveSubscription.mockResolvedValue({ ok: false, reason: 'not_ready' });
		render(PushAlerts, { push: ready });
		await page.getByRole('button', { name: '폰 알림 받기' }).click();
		await expect.element(page.getByTestId('push-message')).toHaveTextContent('준비가 아직');
		expect(sub.unsubscribe).toHaveBeenCalled();
	});

	it('이미 받는 중이면 끄기로 구독 해제 + 서버 삭제', async () => {
		m.env.permission = 'granted';
		const sub = fakeSub();
		m.current = sub;
		m.saveSubscription.mockResolvedValue({ ok: true });
		m.removeSubscription.mockResolvedValue({ ok: true });
		render(PushAlerts, { push: ready });
		await expect.element(page.getByTestId('push-on')).toBeVisible();
		await page.getByRole('button', { name: '알림 끄기' }).click();
		await expect.element(page.getByRole('button', { name: '폰 알림 받기' })).toBeVisible();
		expect(sub.unsubscribe).toHaveBeenCalled();
		expect(m.removeSubscription).toHaveBeenCalledWith(sub.endpoint);
	});

	it('B4 리뷰 L-1: 시험 알림을 보내는 동안 버튼이 막히고, 쿨다운(429)이면 기다릴 시간을 알려 준다', async () => {
		m.env.permission = 'granted';
		m.current = fakeSub();
		m.saveSubscription.mockResolvedValue({ ok: true });
		let release!: (v: unknown) => void;
		m.sendTestPush
			.mockImplementationOnce(() => new Promise((r) => (release = r)))
			.mockResolvedValueOnce({ ok: false, reason: 'cooldown', status: 429, retry_after: 17 });
		render(PushAlerts, { push: ready });
		await expect.element(page.getByTestId('push-on')).toBeVisible();
		await page.getByRole('button', { name: '시험 알림 보내기' }).click();
		const busy = page.getByRole('button', { name: '보내는 중…' });
		await expect.element(busy).toBeDisabled();
		release({ ok: true });
		await expect
			.element(page.getByTestId('push-message'))
			.toHaveTextContent('시험 알림을 보냈어요');
		await page.getByRole('button', { name: '시험 알림 보내기' }).click();
		await expect.element(page.getByTestId('push-message')).toHaveTextContent('17초 후');
		expect(m.sendTestPush).toHaveBeenCalledTimes(2);
	});

	it('B4 리뷰 Nit-3: 카드 안 설명문과 안내 문단 사이에 간격이 있다(0px 아님)', async () => {
		render(PushAlerts, { push: ready });
		const el = (await page.getByTestId('push-alerts').element()) as HTMLElement;
		expect(parseFloat(getComputedStyle(el).marginTop)).toBeGreaterThanOrEqual(8);
	});
});
