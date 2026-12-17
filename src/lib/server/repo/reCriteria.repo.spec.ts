/**
 * 매수 기준 저장소(R2): 실제 supabase-js 요청으로 조건을 확인한다(네트워크 없음, app_settings 한 행을 흉내).
 * owner 조건 · 같은 값은 쓰지 않음 · 읽은 시각이 바뀌었으면 충돌 · 첫 저장 경합(PK) 충돌.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { checkReCriteriaExpectation, getReCriteria, saveReCriteria } from './reCriteria.repo';
import { DEFAULT_CRITERIA, cloneCriteria } from '$lib/realestate/criteria';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const T1 = '2026-12-18T01:00:00.123456+00:00';
const T2 = '2026-12-18T02:00:00.654321+00:00';

type Row = { value: unknown; updated_at: string } | null;
function fake(initial: Row, opts: { postStatus?: number; patchEmpty?: boolean } = {}) {
	const state = { row: initial };
	const requests: Array<{ method: string; params: URLSearchParams; body: unknown }> = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = (init?.method ?? 'GET').toUpperCase();
		const body = init?.body ? JSON.parse(String(init.body)) : null;
		requests.push({ method, params: url.searchParams, body });
		const json = (b: unknown, status = 200) =>
			new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
		if (method === 'GET') return json(state.row ? [state.row] : []);
		if (method === 'PATCH') {
			if (opts.patchEmpty) return json([]);
			const want = url.searchParams.get('updated_at');
			if (state.row && want === 'eq.' + state.row.updated_at) {
				state.row = { value: body.value, updated_at: T2 };
				return json([{ updated_at: T2 }]);
			}
			return json([]);
		}
		if (method === 'POST') {
			if (opts.postStatus)
				return json({ code: '23505', message: 'duplicate key' }, opts.postStatus);
			state.row = { value: body.value, updated_at: T1 };
			return json([{ updated_at: T1 }], 201);
		}
		return json([]);
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests, state };
}
const stored = (over: Record<string, unknown> = {}) => ({
	...cloneCriteria(DEFAULT_CRITERIA),
	updated_by: 'web',
	...over
});

describe('getReCriteria', () => {
	it('없으면 data=null · 있으면 검증한 값과 시각 · 깨진 값은 criteria=null', async () => {
		expect((await getReCriteria(fake(null).repo)).data).toBeNull();
		const ok = await getReCriteria(fake({ value: stored(), updated_at: T1 }).repo);
		expect(ok.data?.criteria?.max_price_man).toBe(70000);
		expect(ok.data).toMatchObject({ updatedBy: 'web', updatedAt: T1 });
		const broken = await getReCriteria(fake({ value: { max_price_man: 1 }, updated_at: T1 }).repo);
		expect(broken.data).toMatchObject({ criteria: null, updatedAt: T1 });
	});

	it('GET 한 번, app_settings · key=re_criteria · owner 조건', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		await getReCriteria(f.repo);
		expect(f.requests).toHaveLength(1);
		expect(f.requests[0]!.params.get('key')).toBe('eq.re_criteria');
		expect(f.requests[0]!.params.get('owner_id')).toBe('eq.' + OWNER);
	});
});

describe('saveReCriteria', () => {
	const next = () => ({ ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 60000 });

	it('처음 저장: expected=null 이면 INSERT 한 번, owner 가 찍힌다', async () => {
		const f = fake(null);
		const r = await saveReCriteria(f.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: null
		});
		expect(r).toEqual({ status: 'saved', updatedAt: T1, error: null });
		const post = f.requests.find((q) => q.method === 'POST')!;
		expect((post.body as { owner_id: string; key: string }).owner_id).toBe(OWNER);
		expect((post.body as { key: string }).key).toBe('re_criteria');
		expect((post.body as { value: { updated_by: string } }).value.updated_by).toBe('web');
	});

	it('바꿔 저장: 읽은 시각을 조건으로 UPDATE(owner·key 조건 포함), 새 시각을 돌려준다', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		const r = await saveReCriteria(f.repo, {
			criteria: next(),
			updatedBy: 'bot:hs',
			expectedUpdatedAt: T1
		});
		expect(r).toEqual({ status: 'saved', updatedAt: T2, error: null });
		const patch = f.requests.find((q) => q.method === 'PATCH')!;
		expect(patch.params.get('updated_at')).toBe('eq.' + T1);
		expect(patch.params.get('key')).toBe('eq.re_criteria');
		expect(patch.params.get('owner_id')).toBe('eq.' + OWNER);
		expect((patch.body as { value: { updated_by: string } }).value.updated_by).toBe('bot:hs');
	});

	it('같은 값 다시 저장은 쓰지 않는다(멱등)', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		const r = await saveReCriteria(f.repo, {
			criteria: cloneCriteria(DEFAULT_CRITERIA),
			updatedBy: 'web',
			expectedUpdatedAt: T1
		});
		expect(r).toEqual({ status: 'unchanged', updatedAt: T1, error: null });
		expect(f.requests.map((q) => q.method)).toEqual(['GET']);
	});

	it('보는 쪽이 읽은 시각이 지금과 다르면 충돌, 아무것도 쓰지 않는다(같은 순간은 표기가 달라도 같다)', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		const stale = await saveReCriteria(f.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: T2
		});
		expect(stale).toEqual({ status: 'conflict', updatedAt: T1, error: null });
		const none = await saveReCriteria(f.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: null
		});
		expect(none.status).toBe('conflict');
		expect(f.requests.every((q) => q.method === 'GET')).toBe(true);
		const same = await saveReCriteria(f.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: '2026-12-18T10:00:00.123+09:00'
		});
		expect(same.status).toBe('saved');
	});

	it('저장된 게 없는데 시각을 들고 오면 충돌', async () => {
		const f = fake(null);
		const r = await saveReCriteria(f.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: T1
		});
		expect(r.status).toBe('conflict');
		expect(f.requests.every((q) => q.method === 'GET')).toBe(true);
	});

	it('읽고 쓰는 사이에 바뀌면(UPDATE 0행) 충돌 · 첫 저장 경합(PK 23505)도 충돌', async () => {
		const race = fake({ value: stored(), updated_at: T1 }, { patchEmpty: true });
		const r1 = await saveReCriteria(race.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: T1
		});
		expect(r1).toEqual({ status: 'conflict', updatedAt: null, error: null });
		const ins = fake(null, { postStatus: 409 });
		const r2 = await saveReCriteria(ins.repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: null
		});
		expect(r2).toEqual({ status: 'conflict', updatedAt: null, error: null });
	});

	it('DB 오류는 error 로 돌려준다(원문은 호출한 쪽이 로그만)', async () => {
		const sb = createClient('http://stub.local', 'k', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: (async () =>
					new Response(JSON.stringify({ code: '42501', message: 'denied' }), {
						status: 403,
						headers: { 'content-type': 'application/json' }
					})) as typeof fetch
			}
		});
		const repo = forUser(sb as never, OWNER);
		const r = await saveReCriteria(repo, {
			criteria: next(),
			updatedBy: 'web',
			expectedUpdatedAt: null
		});
		expect(r.status).toBe('error');
		const c = await checkReCriteriaExpectation(repo, null);
		expect(c.error).not.toBeNull();
	});
});
