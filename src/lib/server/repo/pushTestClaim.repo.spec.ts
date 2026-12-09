/** B5 리뷰 L-1: 시험 알림 쿨다운 차지의 실제 PostgREST 요청 모양(네트워크 없음) + 병렬 10회에 1건만 차지. */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { PUSH_TEST_SETTING_KEY, claimPushTestAt, getPushTestAt } from './alerts.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; params: URLSearchParams; prefer: string; body: unknown };

/** app_settings 한 행을 흉내 낸다: PATCH는 value=eq.<json>이 지금 값과 같을 때만, POST는 행이 없을 때만 1행을 돌려준다 */
function fakeSettings(initial: unknown) {
	let row: unknown = initial;
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = (init?.method ?? 'GET').toUpperCase();
		const prefer = new Headers(init?.headers).get('prefer') ?? '';
		const body = init?.body ? JSON.parse(String(init.body)) : null;
		requests.push({ method, params: url.searchParams, prefer, body });
		await new Promise((r) => setTimeout(r, Math.random() * 5));
		const ok = (rows: unknown[]) =>
			new Response(JSON.stringify(rows), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		if (method === 'GET') return ok(row == null ? [] : [{ value: row }]);
		if (method === 'PATCH') {
			const want = url.searchParams.get('value')?.replace(/^eq\./, '');
			if (row == null || JSON.stringify(row) !== JSON.stringify(JSON.parse(want ?? 'null')))
				return ok([]);
			row = (body as { value: unknown }).value;
			return ok([{ key: PUSH_TEST_SETTING_KEY }]);
		}
		if (method === 'POST') {
			if (row != null) return ok([]); // on conflict do nothing
			row = (Array.isArray(body) ? body[0] : body).value;
			return ok([{ key: PUSH_TEST_SETTING_KEY }]);
		}
		return new Response('{}', { status: 405 });
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests, current: () => row };
}

describe('claimPushTestAt', () => {
	it('행이 있으면 owner·key·읽은 값이 같을 때만 바꾸는 PATCH, 돌려받은 행 수로 판정', async () => {
		const f = fakeSettings({ t: 1000 });
		const prev = (await getPushTestAt(f.repo)).data;
		expect(prev).toEqual({ t: 1000, raw: { t: 1000 } });
		expect(await claimPushTestAt(f.repo, prev, 50_000)).toEqual({ claimed: true, error: null });
		const q = f.requests.find((r) => r.method === 'PATCH')!;
		expect(q.params.get('key')).toBe(`eq.${PUSH_TEST_SETTING_KEY}`);
		expect(q.params.get('value')).toBe('eq.{"t":1000}');
		expect(new Set(q.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		expect(q.prefer).toContain('return=representation');
		expect(f.current()).toEqual({ t: 50_000 });
		// 같은 옛 값으로 다시 차지하면 0행 → claimed false
		expect((await claimPushTestAt(f.repo, prev, 60_000)).claimed).toBe(false);
	});
	it('행이 없으면 on conflict do nothing으로 넣는다', async () => {
		const f = fakeSettings(null);
		const prev = (await getPushTestAt(f.repo)).data;
		expect(prev).toEqual({ t: null, raw: null });
		expect((await claimPushTestAt(f.repo, prev, 7)).claimed).toBe(true);
		const q = f.requests.find((r) => r.method === 'POST')!;
		expect(q.prefer).toContain('resolution=ignore-duplicates');
		expect(q.params.get('on_conflict')).toBe('owner_id,key');
		expect((await claimPushTestAt(f.repo, prev, 8)).claimed).toBe(false);
	});
	it.each([
		['행 있음', { t: 1000 }],
		['행 없음', null]
	])('병렬 10회(%s) → 1건만 차지(늦게 읽은 요청은 새 시각을 보고 쿨다운)', async (_l, initial) => {
		const f = fakeSettings(initial);
		const got = await Promise.all(
			Array.from({ length: 10 }, async (_, i) => {
				// 라우트와 같은 순서: 읽고, 쿨다운 안이면 멈추고, 아니면 읽은 값으로 차지
				const prev = (await getPushTestAt(f.repo)).data;
				if (prev.t !== null && prev.t >= 100_000) return false;
				return (await claimPushTestAt(f.repo, prev, 100_000 + i)).claimed;
			})
		);
		expect(got.filter(Boolean)).toHaveLength(1);
	});
});
