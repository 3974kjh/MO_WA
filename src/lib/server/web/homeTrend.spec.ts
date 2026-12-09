/** t500 홈 자산 추이 블록: 읽기 + 스위치가 켜졌고 평가금액이 모두 있을 때만 오늘 1행 기록. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPortfolioTrend: vi.fn<AnyFn>(),
	getPortfolioTrendPointOn: vi.fn<AnyFn>(),
	isAssetTrendRecordingOn: vi.fn<AnyFn>(),
	recordPortfolioTrendPoint: vi.fn<AnyFn>()
}));
vi.mock('$lib/server/repo', () => repo);

import { loadHomeBlock, loadTrendBlock } from './homeBlocks';
import { kstToday } from '$lib/dashboard/assetTrend';

const complete = {
	data: {
		totalKrw: 5_000_000,
		usdkrw: 1400,
		usdkrwAsOf: '2026-12-04',
		positions: [{ valueKrw: 5_000_000, latestAsOf: '2026-12-04' }]
	},
	error: null
};
const R = {} as never;

beforeEach(() => {
	vi.clearAllMocks();
	repo.listPortfolioTrend.mockResolvedValue({
		data: [{ as_of: '2026-12-01', total: 4_000_000 }],
		error: null
	});
	repo.recordPortfolioTrendPoint.mockResolvedValue({ error: null });
	repo.getPortfolioTrendPointOn.mockResolvedValue({ data: null, error: null });
});

describe('loadTrendBlock', () => {
	it('does not write when the switch is off', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(false);
		const b = await loadTrendBlock(R, Promise.resolve(complete));
		expect(repo.recordPortfolioTrendPoint).not.toHaveBeenCalled();
		expect(b).toEqual({
			points: [{ as_of: '2026-12-01', total: 4_000_000 }],
			recording: false,
			trendError: null
		});
	});

	it('writes today once when on and complete, and shows it', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const b = await loadTrendBlock(R, Promise.resolve(complete));
		expect(repo.recordPortfolioTrendPoint).toHaveBeenCalledTimes(1);
		const row = repo.recordPortfolioTrendPoint.mock.calls[0][1] as { as_of: string };
		expect(row.as_of).toBe(kstToday());
		expect(b.points.at(-1)).toEqual({ as_of: kstToday(), total: 5_000_000 });
		expect(b.recording).toBe(true);
	});

	it('B1: leaves today alone when the market feed already recorded it', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.getPortfolioTrendPointOn.mockResolvedValue({
			data: { total: 4_999_000, source: 'mcp_feed' },
			error: null
		});
		const b = await loadTrendBlock(R, Promise.resolve(complete));
		expect(repo.recordPortfolioTrendPoint).not.toHaveBeenCalled();
		expect(b.points).toEqual([{ as_of: '2026-12-01', total: 4_000_000 }]);
	});

	it('B1: still writes when today only has a home-view row (backup path)', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.getPortfolioTrendPointOn.mockResolvedValue({
			data: { total: 1, source: 'web_home_view' },
			error: null
		});
		await loadTrendBlock(R, Promise.resolve(complete));
		expect(repo.recordPortfolioTrendPoint).toHaveBeenCalledTimes(1);
	});

	it('does not write a partial total', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const partial = {
			data: {
				...complete.data,
				positions: [...complete.data.positions, { valueKrw: null, latestAsOf: null }]
			},
			error: null
		};
		await loadTrendBlock(R, Promise.resolve(partial));
		expect(repo.recordPortfolioTrendPoint).not.toHaveBeenCalled();
	});

	it('write failure keeps the read points', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.recordPortfolioTrendPoint.mockResolvedValue({ error: new Error('rls') });
		const b = await loadTrendBlock(R, Promise.resolve(complete));
		expect(b.points).toHaveLength(1);
		expect(b.trendError).toBeNull();
	});

	it('read failure → generic error, no raw message', async () => {
		repo.listPortfolioTrend.mockResolvedValue({ data: [], error: new Error('secret raw') });
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const b = await loadTrendBlock(R, Promise.resolve(complete));
		expect(b.trendError).toBeTruthy();
		expect(b.trendError).not.toContain('secret');
		expect(repo.recordPortfolioTrendPoint).not.toHaveBeenCalled();
	});

	it('retry route only reads', async () => {
		const b = (await loadHomeBlock(R, 'trend')) as { points: unknown[] };
		expect(b.points).toHaveLength(1);
		expect(repo.isAssetTrendRecordingOn).not.toHaveBeenCalled();
		expect(repo.recordPortfolioTrendPoint).not.toHaveBeenCalled();
	});
});
