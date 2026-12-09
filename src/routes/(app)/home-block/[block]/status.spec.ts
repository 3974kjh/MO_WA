/** B2: GET /home-block/status — 로그인 필요, 읽기 전용, no-store, 응답에 DB 원문 없음. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	getLatestDailyBrief: vi.fn<AnyFn>(),
	listFeedAudit: vi.fn<AnyFn>(),
	listReSyncAudit: vi.fn<AnyFn>(),
	listReSyncRuns: vi.fn<AnyFn>()
}));
vi.mock('$lib/server/repo', () => repo);

import { GET } from './+server';

const call = (user: unknown = { id: 'u1' }) =>
	(GET as unknown as (e: unknown) => Promise<Response>)({
		params: { block: 'status' },
		locals: { user, supabase: { tag: 'session' } }
	});

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	repo.getLatestDailyBrief.mockResolvedValue({ data: null, error: null });
	repo.listFeedAudit.mockResolvedValue({ data: [], error: null });
	repo.listReSyncAudit.mockResolvedValue({ data: [], error: null });
	repo.listReSyncRuns.mockResolvedValue({ data: [], error: null });
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe('GET /home-block/status', () => {
	it('로그인 안 했으면 401(조회 없음)', async () => {
		await expect(call(null)).rejects.toMatchObject({ status: 401 });
		expect(repo.forUser).not.toHaveBeenCalled();
		expect(repo.listFeedAudit).not.toHaveBeenCalled();
	});

	it('사용자 세션 클라이언트로 읽고 no-store로 돌려준다(블록 모양)', async () => {
		const res = await call();
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(repo.forUser).toHaveBeenCalledWith({ tag: 'session' }, 'u1');
		const body = await res.json();
		expect(Object.keys(body).sort()).toEqual(['lines', 'statusError', 'summary', 'today']);
		expect(body.lines).toHaveLength(3);
	});

	it('읽기 오류는 오류 블록으로(원문 없음)', async () => {
		repo.listFeedAudit.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'permission denied for table mcp_audit_log' }
		});
		const body = await (await call()).json();
		expect(body.statusError).toBeTruthy();
		expect(JSON.stringify(body)).not.toContain('permission denied');
	});
});
