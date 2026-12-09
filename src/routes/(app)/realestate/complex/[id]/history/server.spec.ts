/**
 * B3-7 단지 이력 GET: 로그인 필요 · 모양이 틀린 id/남의 단지는 404 · 기록 없음은 빈 이력 · 오류 원문 미노출 · no-store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AnyLoader = (...args: unknown[]) => Promise<unknown>;
const RAW = { code: '42501', message: 'permission denied for table re_complex_snapshots' };
const ID = '11111111-1111-4111-8111-111111111111';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ tag: 'repo' })),
	getComplexHistory: vi.fn<AnyLoader>()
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

describe('GET /realestate/complex/[id]/history', () => {
	it('로그인 안 했으면 401(조회 없음)', async () => {
		const res = await call(ID, null);
		expect(res.status).toBe(401);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(repo.forUser).not.toHaveBeenCalled();
	});

	it('id 모양이 틀리면 404(조회 없음)', async () => {
		for (const bad of ['not-a-uuid', `${ID}' or 1=1`]) {
			const res = await call(bad);
			expect(res.status).toBe(404);
			expect(res.headers.get('cache-control')).toBe('private, no-store');
		}
		expect(repo.getComplexHistory).not.toHaveBeenCalled();
	});

	it('내 단지가 아니면(읽기 결과 null) 404 — 사용자 세션 클라이언트로만 읽는다', async () => {
		repo.getComplexHistory.mockResolvedValue({ data: null, error: null });
		const res = await call(ID);
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(await res.text()).not.toContain(ID);
		expect(repo.forUser).toHaveBeenCalledWith({ tag: 'session' }, 'u1');
		expect(repo.getComplexHistory).toHaveBeenCalledWith({ tag: 'repo' }, ID);
	});

	it('기록이 없으면 빈 이력(200) · no-store', async () => {
		repo.getComplexHistory.mockResolvedValue({ data: { rows: [], capped: false }, error: null });
		const res = await call(ID);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(await res.json()).toEqual({ id: ID, points: [], capped: false });
	});

	it('한 행짜리 이력도 그대로(오름차순 점, 값 없는 칸은 null)', async () => {
		repo.getComplexHistory.mockResolvedValue({
			data: {
				rows: [{ as_of: '2026-12-08', med_price: 59600, ask_min: null, ask_max: 0 }],
				capped: false
			},
			error: null
		});
		const body = await (await call(ID)).json();
		expect(body.points).toEqual([{ d: '2026-12-08', med: 59600, askMin: null, askMax: null }]);
	});

	it('읽기 실패는 500 + 일반 문구만(DB 원문은 서버 로그에만)', async () => {
		repo.getComplexHistory.mockResolvedValue({ data: null, error: RAW });
		const res = await call(ID);
		expect(res.status).toBe(500);
		const text = await res.text();
		expect(text).not.toContain('permission denied');
		expect(text).not.toContain('42501');
		expect(JSON.parse(text).error).toBe('정보를 불러오지 못했어요.');
		expect(log).toHaveBeenCalled();
	});
});
