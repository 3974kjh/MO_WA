/**
 * re-rationale 단지 점수 근거 GET: 로그인 필요 · 모양이 틀린 id/남의 단지는 404 · 칸 없음은 200(pending) · 오류 원문 미노출 · no-store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AnyLoader = (...args: unknown[]) => Promise<unknown>;
const RAW = { code: '42501', message: 'permission denied for table re_complexes' };
const ID = '11111111-1111-4111-8111-111111111111';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ tag: 'repo' })),
	getComplexRationale: vi.fn<AnyLoader>()
}));
vi.mock('$lib/server/repo', () => repo);

import { GET } from './+server';

const call = (id: string, user: unknown = { id: 'u1' }) =>
	(GET as unknown as (e: unknown) => Promise<Response>)({
		params: { id },
		locals: { user, supabase: { tag: 'session' } }
	});

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	log.mockRestore();
	vi.clearAllMocks();
});

describe('GET /realestate/complex/[id]/rationale', () => {
	it('로그인 안 했으면 401(조회 없음) · no-store', async () => {
		const res = await call(ID, null);
		expect(res.status).toBe(401);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(repo.forUser).not.toHaveBeenCalled();
	});

	it('id 모양이 틀리면 404(조회 없음)', async () => {
		for (const bad of ['not-a-uuid', ID + "' or 1=1"]) {
			const res = await call(bad);
			expect(res.status).toBe(404);
			expect(res.headers.get('cache-control')).toBe('private, no-store');
		}
		expect(repo.getComplexRationale).not.toHaveBeenCalled();
	});

	it('내 단지가 아니면 404 — 사용자 세션 클라이언트로만 읽는다', async () => {
		repo.getComplexRationale.mockResolvedValue({ data: null, error: null });
		const res = await call(ID);
		expect(res.status).toBe(404);
		expect(await res.text()).not.toContain(ID);
		expect(repo.forUser).toHaveBeenCalledWith({ tag: 'session' }, 'u1');
		expect(repo.getComplexRationale).toHaveBeenCalledWith({ tag: 'repo' }, ID);
	});

	it('모델을 그대로 200 · no-store (칸 없음 pending 도 200)', async () => {
		const model = { id: ID, pending: true, hasRationale: false, items: [], total: { score: null } };
		repo.getComplexRationale.mockResolvedValue({ data: model, error: null });
		const res = await call(ID);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(await res.json()).toEqual(model);
	});

	it('읽기 실패는 500 + 일반 문구만(DB 원문은 응답에 없음)', async () => {
		repo.getComplexRationale.mockResolvedValue({
			data: null,
			error: Object.assign(new Error(RAW.message), RAW)
		});
		const res = await call(ID);
		expect(res.status).toBe(500);
		const text = await res.text();
		expect(text).not.toContain('permission denied');
		expect(text).not.toContain('re_complexes');
		expect(res.headers.get('cache-control')).toBe('private, no-store');
	});
});
