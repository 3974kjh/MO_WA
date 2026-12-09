import { describe, expect, it, vi } from 'vitest';

const { listPushSubscriptions } = vi.hoisted(() => ({ listPushSubscriptions: vi.fn() }));
vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/server/repo', () => ({ listPushSubscriptions }));

import { loadPushSettings } from './pushSettings';

const P = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const KEYS = {
	VAPID_PUBLIC_KEY: P,
	VAPID_PRIVATE_KEY: 'A'.repeat(43),
	VAPID_SUBJECT: 'https://mo-wa.pages.dev'
};

describe('loadPushSettings', () => {
	it('키가 없으면 준비 중(no_keys) — 표를 읽지 않는다', async () => {
		expect(await loadPushSettings({} as never, {})).toEqual({
			ready: false,
			publicKey: null,
			reason: 'no_keys'
		});
		expect(listPushSubscriptions).not.toHaveBeenCalled();
	});
	it('표가 없으면 준비 중(no_table) · 있으면 공개키와 기기 수만(개인키 없음)', async () => {
		listPushSubscriptions.mockResolvedValueOnce({ data: [], missing: true, error: new Error('x') });
		expect(await loadPushSettings({} as never, KEYS)).toMatchObject({
			ready: false,
			reason: 'no_table'
		});
		listPushSubscriptions.mockResolvedValueOnce({ data: [{}, {}], missing: false, error: null });
		const v = await loadPushSettings({} as never, KEYS);
		expect(v).toEqual({ ready: true, publicKey: P, count: 2 });
		expect(JSON.stringify(v)).not.toContain('A'.repeat(43));
	});
});
