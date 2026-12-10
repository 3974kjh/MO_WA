import { beforeEach, describe, expect, it, vi } from 'vitest';

const { repoFns } = vi.hoisted(() => ({
	repoFns: {
		listSellEntries: vi.fn(),
		listUsdkrwOnDates: vi.fn(),
		listEstimatedFxDates: vi.fn(),
		listBenchRows: vi.fn()
	}
}));
vi.mock('$lib/server/repo', () => ({
	forUser: vi.fn((_sb: unknown, id: string) => ({ ownerId: id }))
}));
vi.mock('$lib/server/repo/performance.repo', () => repoFns);

import { GET } from './+server';

const ev = (qs: string, user: unknown = { id: 'u-1' }) =>
	({
		url: new URL(`https://mo-wa.pages.dev/portfolio/performance${qs}`),
		locals: { user, supabase: {} }
	}) as never;
const call = async (e: never) => {
	try {
		const res = await GET(e);
		return { status: res.status, cc: res.headers.get('cache-control'), body: await res.json() };
	} catch (err) {
		return { status: (err as { status: number }).status, cc: null, body: null };
	}
};
const sell = (o: Record<string, unknown> = {}) => ({
	id: 's1',
	entry_date: '2026-12-01',
	instrument_id: 'i1',
	ticker: '005930',
	name: '삼성전자',
	price: 110,
	qty: 1,
	avg_price: 100,
	currency: 'KRW',
	...o
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	repoFns.listSellEntries.mockResolvedValue({ data: [], error: null });
	repoFns.listUsdkrwOnDates.mockResolvedValue({ data: new Map(), error: null });
	repoFns.listEstimatedFxDates.mockResolvedValue({ data: new Set(), error: null });
	repoFns.listBenchRows.mockResolvedValue({ data: [], error: null });
});

describe('GET /portfolio/performance', () => {
	it('로그인이 없으면 401, 읽지 않는다', async () => {
		expect((await call(ev('?part=bench', null))).status).toBe(401);
		expect(repoFns.listBenchRows).not.toHaveBeenCalled();
	});
	it('part가 없거나 이상하면 400(no-store)', async () => {
		for (const qs of ['', '?part=x']) {
			const r = await call(ev(qs));
			expect(r).toMatchObject({ status: 400, cc: 'private, no-store', body: { ok: false } });
		}
	});
	it('bench: 기록이 10일 미만이면 waiting', async () => {
		repoFns.listBenchRows.mockResolvedValue({
			data: [{ as_of: '2026-12-01', total: 1000, fp: 'a', kospi: 2500 }],
			error: null
		});
		const r = await call(ev('?part=bench'));
		expect(r).toMatchObject({
			status: 200,
			cc: 'private, no-store',
			body: { ok: true, part: 'bench', bench: { state: 'waiting', days: 1, need: 10 } }
		});
	});
	it('realized: 달러 매도가 있을 때만 환율을 읽고, trades는 응답에 싣지 않는다', async () => {
		repoFns.listSellEntries.mockResolvedValue({
			data: [sell(), sell({ id: 's2', currency: 'USD', entry_date: '2026-12-02' })],
			error: null
		});
		repoFns.listUsdkrwOnDates.mockResolvedValue({
			data: new Map([['2026-12-02', 1400]]),
			error: null
		});
		const r = await call(ev('?part=realized'));
		expect(repoFns.listUsdkrwOnDates).toHaveBeenCalledWith({ ownerId: 'u-1' }, ['2026-12-02']);
		expect(r.body.ok).toBe(true);
		expect(r.body.realized).toMatchObject({ counted: 2, wins: 2, winRate: 1 });
		expect(r.body.realized.trades).toBeUndefined();
	});
	it('B5 재리뷰 Nit: 매도 일지가 한도를 넘어 잘렸으면 truncatedAt을 싣는다(안 잘렸으면 없음)', async () => {
		repoFns.listSellEntries.mockResolvedValue({ data: [sell()], error: null, truncated: true });
		expect((await call(ev('?part=realized'))).body.realized.truncatedAt).toBe(5000);
		repoFns.listSellEntries.mockResolvedValue({ data: [sell()], error: null, truncated: false });
		expect((await call(ev('?part=realized'))).body.realized.truncatedAt).toBeUndefined();
	});
	it('realized: 매도가 없으면 빈 요약(오류 아님)', async () => {
		const r = await call(ev('?part=realized'));
		expect(r.body.realized).toMatchObject({ counted: 0, winRate: null, months: [], stocks: [] });
	});
	it('읽기 실패는 503, 원문 없이 ok:false만', async () => {
		repoFns.listSellEntries.mockResolvedValue({ data: [], error: new Error('secret detail') });
		const r = await call(ev('?part=realized'));
		expect(r).toMatchObject({
			status: 503,
			cc: 'private, no-store',
			body: { ok: false, part: 'realized' }
		});
		expect(JSON.stringify(r.body)).not.toContain('secret');
		repoFns.listBenchRows.mockRejectedValue(new Error('boom'));
		expect((await call(ev('?part=bench'))).status).toBe(503);
	});

	it('B5 리뷰 M-1: 피드가 usdkrw를 추정으로 표시한 날의 달러 매도는 환산 불가', async () => {
		repoFns.listSellEntries.mockResolvedValue({
			data: [
				sell({
					id: 'sg',
					ticker: 'SGOV',
					currency: 'USD',
					entry_date: '2026-12-09',
					price: 101,
					avg_price: 100,
					qty: 10
				})
			],
			error: null
		});
		repoFns.listUsdkrwOnDates.mockResolvedValue({
			data: new Map([['2026-12-09', 1330]]),
			error: null
		});
		repoFns.listEstimatedFxDates.mockResolvedValue({ data: new Set(['2026-12-09']), error: null });
		const r = await call(ev('?part=realized'));
		expect(repoFns.listEstimatedFxDates).toHaveBeenCalledWith({ ownerId: 'u-1' }, ['2026-12-09']);
		expect(r.body.realized).toMatchObject({
			totalKrw: 0,
			noFx: 1,
			estFx: 1,
			usd: { pnl: 10, n: 1 }
		});
	});
	it('B5 리뷰 M-1: 추정 여부를 못 읽으면 503(환산하지 않는 쪽으로 실패)', async () => {
		repoFns.listSellEntries.mockResolvedValue({
			data: [sell({ currency: 'USD', entry_date: '2026-12-09' })],
			error: null
		});
		repoFns.listEstimatedFxDates.mockResolvedValue({ data: new Set(), error: new Error('x') });
		expect((await call(ev('?part=realized'))).status).toBe(503);
	});
});
