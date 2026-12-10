import { beforeEach, describe, expect, it, vi } from 'vitest';

const { repoFns, envState, sendPush } = vi.hoisted(() => ({
	repoFns: {
		forUser: vi.fn((_sb: unknown, ownerId: string) => ({ ownerId })),
		listPushSubscriptions: vi.fn(),
		upsertPushSubscription: vi.fn(),
		deletePushSubscriptionByEndpoint: vi.fn(),
		deletePushSubscriptionsByIds: vi.fn(async () => ({ error: null })),
		getPushTestAt: vi.fn(),
		claimPushTestAt: vi.fn()
	},
	envState: {} as Record<string, string | undefined>,
	sendPush: vi.fn()
}));
vi.mock('$env/dynamic/private', () => ({ env: envState }));
vi.mock('$lib/server/repo', () => ({ ...repoFns, PUSH_SUBSCRIPTIONS_MAX: 5 }));
vi.mock('$lib/server/push/webpush', async (orig) => ({
	...(await orig<typeof import('$lib/server/push/webpush')>()),
	sendPush
}));

import { DELETE, POST } from './+server';
import { POST as TEST } from './test/+server';

const ORIGIN = 'https://mo-wa.pages.dev';
const EP = 'https://fcm.googleapis.com/fcm/send/abc';
const P256 =
	'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const user = { id: 'u-1' };

function ev(method: string, body: unknown, opts: { origin?: string | null; user?: unknown } = {}) {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	const origin = opts.origin === undefined ? ORIGIN : opts.origin;
	if (origin) headers.origin = origin;
	const request = new Request(`${ORIGIN}/settings/push`, {
		method,
		headers,
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	return {
		request,
		url: new URL(`${ORIGIN}/settings/push`),
		locals: { user: opts.user === undefined ? user : opts.user, supabase: {} }
	} as never;
}
const status = async (p: Response | Promise<Response>) => {
	try {
		return (await p).status;
	} catch (e) {
		return (e as { status: number }).status;
	}
};
const sub = { endpoint: EP, keys: { p256dh: P256, auth: AUTH }, label: 'Android' };

beforeEach(() => {
	vi.clearAllMocks();
	for (const k of Object.keys(envState)) delete envState[k];
	repoFns.listPushSubscriptions.mockResolvedValue({ data: [], missing: false, error: null });
	repoFns.upsertPushSubscription.mockResolvedValue({ error: null, missing: false });
	repoFns.deletePushSubscriptionByEndpoint.mockResolvedValue({ error: null, missing: false });
	repoFns.getPushTestAt.mockResolvedValue({ data: { t: null, raw: null }, error: null });
	repoFns.claimPushTestAt.mockResolvedValue({ claimed: true, error: null });
});

describe('POST /settings/push (구독 저장)', () => {
	it('로그인 필요(401) · 다른 사이트·Origin 없음은 403 — DB를 읽지 않는다', async () => {
		expect(await status(POST(ev('POST', sub, { user: null })))).toBe(401);
		expect(await status(POST(ev('POST', sub, { origin: 'https://evil.example' })))).toBe(403);
		expect(await status(POST(ev('POST', sub, { origin: null })))).toBe(403);
		expect(repoFns.listPushSubscriptions).not.toHaveBeenCalled();
	});
	it('내 세션(owner)으로 저장하고 응답에 주소·키를 싣지 않는다', async () => {
		const res = await POST(ev('POST', sub));
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toContain('no-store');
		const j = await res.json();
		expect(j).toEqual({ ok: true, count: 1 });
		expect(JSON.stringify(j)).not.toContain('fcm');
		expect(repoFns.forUser).toHaveBeenCalledWith({}, 'u-1');
		expect(repoFns.upsertPushSubscription).toHaveBeenCalledWith(
			{ ownerId: 'u-1' },
			{ endpoint: EP, p256dh: P256, auth: AUTH, label: 'Android' }
		);
	});
	it('틀린 본문 400 · 깨진 JSON 400 · 외부 주소 400', async () => {
		expect(await status(POST(ev('POST', { endpoint: EP })))).toBe(400);
		expect(await status(POST(ev('POST', '{oops')))).toBe(400);
		expect(await status(POST(ev('POST', { ...sub, endpoint: 'https://169.254.169.254/x' })))).toBe(
			400
		);
		expect(repoFns.upsertPushSubscription).not.toHaveBeenCalled();
	});
	it('표가 아직 없으면 503 not_ready(마이그레이션 전)', async () => {
		repoFns.listPushSubscriptions.mockResolvedValue({
			data: [],
			missing: true,
			error: new Error('x')
		});
		const res = await POST(ev('POST', sub));
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ ok: false, reason: 'not_ready' });
	});
	it('기기 5대를 넘으면 409, 이미 있는 주소면 갱신', async () => {
		const five = Array.from({ length: 5 }, (_, i) => ({ endpoint: `${EP}${i}` }));
		repoFns.listPushSubscriptions.mockResolvedValue({ data: five, missing: false, error: null });
		expect(await status(POST(ev('POST', sub)))).toBe(409);
		repoFns.listPushSubscriptions.mockResolvedValue({
			data: [...five.slice(0, 4), { endpoint: EP }],
			missing: false,
			error: null
		});
		expect(await status(POST(ev('POST', sub)))).toBe(200);
	});
});

describe('B4 리뷰 Nit-1 — 거절 응답에도 no-store', () => {
	const noStore = async (p: Response | Promise<Response>) => {
		const r = await p;
		expect(r.headers.get('cache-control')).toContain('no-store');
		return r.status;
	};
	it('403·413·400(깨진 JSON·본문 큼)·400(잘못된 구독)', async () => {
		expect(await noStore(POST(ev('POST', sub, { origin: 'https://evil.example' })))).toBe(403);
		expect(await noStore(POST(ev('POST', 'x'.repeat(5000))))).toBe(413);
		expect(await noStore(POST(ev('POST', '{oops')))).toBe(400);
		expect(await noStore(POST(ev('POST', { endpoint: EP })))).toBe(400);
		expect(await noStore(DELETE(ev('DELETE', { endpoint: EP }, { origin: 'https://x.dev' })))).toBe(
			403
		);
		expect(await noStore(DELETE(ev('DELETE', '{oops')))).toBe(400);
		expect(await noStore(TEST(ev('POST', { endpoint: EP }, { origin: null })))).toBe(403);
		expect(await noStore(TEST(ev('POST', '{oops')))).toBe(400);
		expect(await noStore(TEST(ev('POST', 'x'.repeat(3000))))).toBe(413);
	});
});

describe('DELETE /settings/push (구독 해제)', () => {
	it('B4 Nit-2: 허용 목록 밖 주소(내부망·아무 https)는 400, 지우지 않는다', async () => {
		for (const endpoint of [
			'https://evil.example/x',
			'https://169.254.169.254/x',
			'http://fcm.googleapis.com/x'
		]) {
			const res = await DELETE(ev('DELETE', { endpoint }));
			expect(res.status).toBe(400);
			expect(res.headers.get('cache-control')).toContain('no-store');
		}
		expect(repoFns.deletePushSubscriptionByEndpoint).not.toHaveBeenCalled();
	});
	it('내 구독만 지운다(owner 필터는 repo) · 표가 없어도 ok', async () => {
		expect(await status(DELETE(ev('DELETE', { endpoint: EP }, { user: null })))).toBe(401);
		expect(await status(DELETE(ev('DELETE', { endpoint: EP }, { origin: 'https://x.dev' })))).toBe(
			403
		);
		expect((await DELETE(ev('DELETE', { endpoint: EP }))).status).toBe(200);
		expect(repoFns.deletePushSubscriptionByEndpoint).toHaveBeenCalledWith({ ownerId: 'u-1' }, EP);
		repoFns.deletePushSubscriptionByEndpoint.mockResolvedValue({
			error: new Error('x'),
			missing: true
		});
		expect((await DELETE(ev('DELETE', { endpoint: EP }))).status).toBe(200);
	});
});

describe('POST /settings/push/test (시험 알림)', () => {
	const KEYS = {
		VAPID_PUBLIC_KEY: P256,
		VAPID_PRIVATE_KEY: 'A'.repeat(43),
		VAPID_SUBJECT: 'https://mo-wa.pages.dev'
	};
	it('키가 없으면 503 not_ready, 보내지 않는다', async () => {
		const res = await TEST(ev('POST', { endpoint: EP }));
		expect(res.status).toBe(503);
		expect(sendPush).not.toHaveBeenCalled();
	});
	it('내 구독이 아니면 404, 내 것이면 1건 보내고 410이면 지운다', async () => {
		Object.assign(envState, KEYS);
		expect((await TEST(ev('POST', { endpoint: EP }))).status).toBe(404);
		repoFns.listPushSubscriptions.mockResolvedValue({
			data: [{ id: 's1', endpoint: EP, p256dh: P256, auth: AUTH }],
			missing: false,
			error: null
		});
		sendPush.mockResolvedValue({
			id: 's1',
			host: 'fcm.googleapis.com',
			status: 410,
			gone: true,
			ok: false
		});
		const res = await TEST(ev('POST', { endpoint: EP }));
		expect(res.status).toBe(502);
		expect(repoFns.deletePushSubscriptionsByIds).toHaveBeenCalledWith({ ownerId: 'u-1' }, ['s1']);
		sendPush.mockResolvedValue({
			id: 's1',
			host: 'fcm.googleapis.com',
			status: 201,
			gone: false,
			ok: true
		});
		expect((await TEST(ev('POST', { endpoint: EP }))).status).toBe(200);
		expect(await status(TEST(ev('POST', { endpoint: EP }, { origin: 'https://x.dev' })))).toBe(403);
	});
});

describe('B4 리뷰 L-1 — 시험 알림 쿨다운', () => {
	const KEYS = {
		VAPID_PUBLIC_KEY: P256,
		VAPID_PRIVATE_KEY: 'A'.repeat(43),
		VAPID_SUBJECT: 'https://mo-wa.pages.dev'
	};
	beforeEach(() => {
		Object.assign(envState, KEYS);
		repoFns.listPushSubscriptions.mockResolvedValue({
			data: [{ id: 's1', endpoint: EP, p256dh: P256, auth: AUTH }],
			missing: false,
			error: null
		});
		sendPush.mockResolvedValue({
			id: 's1',
			host: 'fcm.googleapis.com',
			status: 201,
			gone: false,
			ok: true
		});
	});
	it('첫 호출은 보내고 시각을 남긴다(읽은 값과 비교해 차지)', async () => {
		const res = await TEST(ev('POST', { endpoint: EP }));
		expect(res.status).toBe(200);
		expect(repoFns.claimPushTestAt).toHaveBeenCalledTimes(1);
		expect(repoFns.claimPushTestAt.mock.calls[0]![1]).toEqual({ t: null, raw: null });
		expect(typeof repoFns.claimPushTestAt.mock.calls[0]![2]).toBe('number');
		expect(sendPush).toHaveBeenCalledTimes(1);
	});
	it('30초 안에 다시 부르면 429 + retry_after, 보내지도 시각을 덮어쓰지도 않는다', async () => {
		const t = Date.now() - 5_000;
		repoFns.getPushTestAt.mockResolvedValue({ data: { t, raw: { t } }, error: null });
		const res = await TEST(ev('POST', { endpoint: EP }));
		expect(res.status).toBe(429);
		const j = (await res.json()) as { reason: string; retry_after: number };
		expect(j.reason).toBe('cooldown');
		expect(j.retry_after).toBeGreaterThan(20);
		expect(j.retry_after).toBeLessThanOrEqual(30);
		expect(res.headers.get('retry-after')).toBe(String(j.retry_after));
		expect(res.headers.get('cache-control')).toContain('no-store');
		expect(sendPush).not.toHaveBeenCalled();
		expect(repoFns.claimPushTestAt).not.toHaveBeenCalled();
	});
	it('30초가 지나면 다시 보낸다', async () => {
		const t = Date.now() - 31_000;
		repoFns.getPushTestAt.mockResolvedValue({ data: { t, raw: { t } }, error: null });
		expect((await TEST(ev('POST', { endpoint: EP }))).status).toBe(200);
	});
	it('시각을 못 읽거나 못 남기면 보내지 않는다(쿨다운 우회 방지)', async () => {
		repoFns.getPushTestAt.mockResolvedValue({
			data: { t: null, raw: null },
			error: new Error('x')
		});
		expect((await TEST(ev('POST', { endpoint: EP }))).status).toBe(503);
		repoFns.getPushTestAt.mockResolvedValue({ data: { t: null, raw: null }, error: null });
		repoFns.claimPushTestAt.mockResolvedValue({ claimed: false, error: new Error('x') });
		expect((await TEST(ev('POST', { endpoint: EP }))).status).toBe(503);
		expect(sendPush).not.toHaveBeenCalled();
	});
	it('B5 리뷰 L-1: 다른 요청이 먼저 차지했으면(조건부 갱신 0행) 429, 보내지 않는다', async () => {
		repoFns.claimPushTestAt.mockResolvedValue({ claimed: false, error: null });
		const res = await TEST(ev('POST', { endpoint: EP }));
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('30');
		expect(sendPush).not.toHaveBeenCalled();
	});
	it('B5 리뷰 L-1: 쿨다운이 끝난 직후 병렬 10회 → 1건만 보낸다(비교 후 교체 한 행)', async () => {
		// app_settings 한 행 흉내: 읽기는 모두 같은 옛 값을 보고, 교체는 값이 읽은 것과 같을 때만 성공(행 잠금 뒤 재확인과 같은 결과)
		const old = Date.now() - 31_000;
		let row: unknown = { t: old };
		const tick = () => new Promise((r) => setTimeout(r, Math.random() * 5));
		repoFns.getPushTestAt.mockImplementation(async () => {
			const raw = row;
			await tick();
			return { data: { t: (raw as { t: number }).t, raw }, error: null };
		});
		repoFns.claimPushTestAt.mockImplementation(
			async (_repo: unknown, prev: { raw: unknown }, now: number) => {
				await tick();
				if (JSON.stringify(row) !== JSON.stringify(prev.raw))
					return { claimed: false, error: null };
				row = { t: now + Math.random() };
				return { claimed: true, error: null };
			}
		);
		const res = await Promise.all(
			Array.from({ length: 10 }, () => TEST(ev('POST', { endpoint: EP })))
		);
		const codes = res.map((r) => r.status).sort();
		expect(codes.filter((c) => c === 200)).toHaveLength(1);
		expect(codes.filter((c) => c === 429)).toHaveLength(9);
		expect(sendPush).toHaveBeenCalledTimes(1);
	});
});
