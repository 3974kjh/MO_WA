/**
 * 홈 카드 [다시 시도] GET: 그 카드 데이터만 다시 읽고, 인증은 locals 그대로, 오류 원문은 싣지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AnyLoader = (...args: unknown[]) => Promise<unknown>;
const RAW = { code: '42501', message: 'permission denied for table reports' };

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPositionCards: vi.fn<AnyLoader>(),
	listBriefingsWithKospi: vi.fn<AnyLoader>(),
	listQueueProposals: vi.fn<AnyLoader>(),
	listPrincipleQueue: vi.fn<AnyLoader>(),
	countHomeQueue: vi.fn<AnyLoader>(),
	listIndicatorSeries: vi.fn<AnyLoader>(),
	listInstrumentLabels: vi.fn<AnyLoader>()
}));
vi.mock('$lib/server/repo', () => repo);

import { GET } from './+server';

const call = (block: string, user: unknown = { id: 'u1' }) =>
	(GET as unknown as (e: unknown) => Promise<Response>)({
		params: { block },
		locals: { user, supabase: { tag: 'session' } }
	});

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	log = vi.spyOn(console, 'error').mockImplementation(() => {});
	repo.listPositionCards.mockResolvedValue({ data: [], error: null });
	repo.listQueueProposals.mockResolvedValue({ data: { items: [], total: 0 }, error: null });
	repo.listPrincipleQueue.mockResolvedValue({ data: { items: [], total: 0 }, error: null });
	repo.countHomeQueue.mockResolvedValue({ data: { total: 0, pending: 0 }, error: null });
	repo.listBriefingsWithKospi.mockResolvedValue({ data: { items: [] }, error: null });
	repo.listIndicatorSeries.mockResolvedValue({ data: [], error: null });
});
afterEach(() => {
	log.mockRestore();
	vi.clearAllMocks();
});

describe('GET /home-block/[block]', () => {
	it('로그인 안 했으면 401(조회 없음)', async () => {
		await expect(call('queue', null)).rejects.toMatchObject({ status: 401 });
		expect(repo.forUser).not.toHaveBeenCalled();
	});

	it('모르는 블록은 404', async () => {
		await expect(call('positions')).rejects.toMatchObject({ status: 404 });
		expect(repo.forUser).not.toHaveBeenCalled();
	});

	it('queue: 확인 대기만 다시 읽는다(브리핑·차트 조회 없음), 사용자 세션 클라이언트 그대로, no-store', async () => {
		repo.countHomeQueue.mockResolvedValue({ data: { total: 2, pending: 1 }, error: null });
		const res = await call('queue');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(repo.forUser).toHaveBeenCalledWith({ tag: 'session' }, 'u1');
		expect(repo.listQueueProposals).toHaveBeenCalledTimes(1);
		expect(repo.listPrincipleQueue).toHaveBeenCalledTimes(1);
		expect(repo.countHomeQueue).toHaveBeenCalledTimes(1);
		expect(repo.listBriefingsWithKospi).not.toHaveBeenCalled();
		expect(repo.listIndicatorSeries).not.toHaveBeenCalled();
		const body = await res.json();
		expect(body.queue.pendingCount).toBe(1);
		expect(body.queueError).toBeNull();
	});

	it('briefings / series: 각자 한 가지 조회만', async () => {
		await call('briefings');
		expect(repo.listBriefingsWithKospi).toHaveBeenCalledTimes(1);
		expect(repo.listQueueProposals).not.toHaveBeenCalled();
		expect(repo.listIndicatorSeries).not.toHaveBeenCalled();
		vi.clearAllMocks();
		await call('series');
		expect(repo.listIndicatorSeries).toHaveBeenCalledWith(expect.anything(), 'kospi', 30);
		expect(repo.listBriefingsWithKospi).not.toHaveBeenCalled();
	});

	it('다시 읽기도 실패하면 200 + 그 카드 오류 상태(일반 문구), 원문 없음 — throw여도 같다', async () => {
		repo.listBriefingsWithKospi.mockResolvedValue({ data: null, error: RAW });
		const a = await (await call('briefings')).json();
		expect(a.briefingsError).toBe('정보를 불러오지 못했어요.');
		repo.listIndicatorSeries.mockRejectedValue(new Error('socket hang up raw'));
		const res = await call('series');
		expect(res.status).toBe(200);
		const b = await res.json();
		expect(b.kospiSeriesError).toBe('정보를 불러오지 못했어요.');
		const json = JSON.stringify([a, b]);
		expect(json).not.toContain('permission denied');
		expect(json).not.toContain('socket hang up');
		expect(log).toHaveBeenCalled();
	});
});
