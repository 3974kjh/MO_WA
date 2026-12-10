/** t500 홈 자산 추이 블록: 읽기 + 스위치가 켜졌고 평가금액이 모두 있을 때만 오늘 1행 기록. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPortfolioTrend: vi.fn<AnyFn>(),
	getPortfolioTrendPointOn: vi.fn<AnyFn>(),
	isAssetTrendRecordingOn: vi.fn<AnyFn>(),
	recordHomeTrendPoint: vi.fn<AnyFn>(),
	listEstimatedPriceKeys: vi.fn<AnyFn>(),
	listFeedAudit: vi.fn<AnyFn>(),
	readFxEstimatedFlags: vi.fn<AnyFn>()
}));
vi.mock('$lib/server/repo', () => repo);

import { fxEstimatedInNotes, heldPricePairs, loadHomeBlock, loadTrendBlock } from './homeBlocks';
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
const card = (o: Record<string, unknown> = {}) => ({
	id: 'p1',
	instrument_id: 'i1',
	status: 'holding',
	currency: 'KRW',
	qty: 10,
	latest_price_as_of: '2026-12-04',
	...o
});
const cards = (list: unknown[] = [card()]) => Promise.resolve({ data: list, error: null }) as never;
const note = (feed_date: string, fb: unknown[]) => ({
	result: 'ok',
	warnings: [
		{
			rule: 'R-FEED-36',
			field: 'quality',
			message: JSON.stringify({ v: 1, feed_date, feed_id: 'f', prices: 1, inds: 1, fb, notes: [] })
		}
	]
});

beforeEach(() => {
	vi.clearAllMocks();
	repo.listPortfolioTrend.mockResolvedValue({
		data: [{ as_of: '2026-12-01', total: 4_000_000 }],
		error: null
	});
	repo.recordHomeTrendPoint.mockResolvedValue({ written: true, error: null });
	repo.listEstimatedPriceKeys.mockResolvedValue({ data: new Set(), error: null });
	repo.listFeedAudit.mockResolvedValue({ data: [], error: null });
	// B12: 기본은 칸 없음(마이그레이션 전) → 예전처럼 메모로 판단
	repo.readFxEstimatedFlags.mockResolvedValue({ data: new Map(), missing: true, error: null });
	repo.getPortfolioTrendPointOn.mockResolvedValue({ data: null, error: null });
});

describe('loadTrendBlock', () => {
	it('does not write when the switch is off', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(false);
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		expect(b).toEqual({
			points: [{ as_of: '2026-12-01', total: 4_000_000 }],
			recording: false,
			trendError: null
		});
	});

	it('writes today once when on and complete, and shows it', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.recordHomeTrendPoint).toHaveBeenCalledTimes(1);
		const row = repo.recordHomeTrendPoint.mock.calls[0][1] as { as_of: string };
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
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		expect(b.points).toEqual([{ as_of: '2026-12-01', total: 4_000_000 }]);
	});

	it('B1: still writes when today only has a home-view row (backup path)', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.getPortfolioTrendPointOn.mockResolvedValue({
			data: { total: 1, source: 'web_home_view' },
			error: null
		});
		await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.recordHomeTrendPoint).toHaveBeenCalledTimes(1);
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
		await loadTrendBlock(R, Promise.resolve(partial), cards());
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
	});

	it('write failure keeps the read points', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.recordHomeTrendPoint.mockResolvedValue({ written: false, error: new Error('rls') });
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(b.points).toHaveLength(1);
		expect(b.trendError).toBeNull();
	});

	it('read failure → generic error, no raw message', async () => {
		repo.listPortfolioTrend.mockResolvedValue({ data: [], error: new Error('secret raw') });
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(b.trendError).toBeTruthy();
		expect(b.trendError).not.toContain('secret');
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
	});

	it('retry route only reads', async () => {
		const b = (await loadHomeBlock(R, 'trend')) as { points: unknown[] };
		expect(b.points).toHaveLength(1);
		expect(repo.isAssetTrendRecordingOn).not.toHaveBeenCalled();
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
	});

	it('B2 M-1: a held position whose latest price is marked estimated blocks the home backup', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.listEstimatedPriceKeys.mockResolvedValue({
			data: new Set(['i1|2026-12-04']),
			error: null
		});
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.listEstimatedPriceKeys).toHaveBeenCalledWith(R, [
			{ instrument_id: 'i1', as_of: '2026-12-04' }
		]);
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		expect(b.points).toEqual([{ as_of: '2026-12-01', total: 4_000_000 }]);
	});

	it('B2 M-1: the estimated check failing to read → no write (fail closed), no raw error', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.listEstimatedPriceKeys.mockResolvedValue({ data: new Set(), error: new Error('raw') });
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		expect(b.trendError).toBeNull();
	});

	it('B2 M-1: without the position cards it cannot check, so it does not write', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		await loadTrendBlock(R, Promise.resolve(complete));
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
	});

	it('B2 L-4: USD holding + latest usdkrw sent as estimated → no write; KRW-only holdings ignore the FX mark', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.listFeedAudit.mockResolvedValue({
			data: [note('2026-12-04', [{ k: 'usdkrw', q: 'estimated' }])],
			error: null
		});
		await loadTrendBlock(R, Promise.resolve(complete), cards([card({ currency: 'USD' })]));
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		// 원화 보유만이면 환율 표시는 상관없다(감사 기록도 읽지 않는다)
		repo.listFeedAudit.mockClear();
		await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.listFeedAudit).not.toHaveBeenCalled();
		expect(repo.recordHomeTrendPoint).toHaveBeenCalledTimes(1);
	});

	it('B12: usdkrw 추정 칸이 true면 메모를 읽지 않고 쓰지 않는다 / false면 메모가 추정이라 해도 쓴다', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const usd = cards([card({ currency: 'USD' })]);
		repo.readFxEstimatedFlags.mockResolvedValue({
			data: new Map([['2026-12-04', true]]),
			missing: false,
			error: null
		});
		await loadTrendBlock(R, Promise.resolve(complete), usd);
		expect(repo.readFxEstimatedFlags).toHaveBeenCalledWith(R, ['2026-12-04']);
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		expect(repo.listFeedAudit).not.toHaveBeenCalled();
		repo.readFxEstimatedFlags.mockResolvedValue({
			data: new Map([['2026-12-04', false]]),
			missing: false,
			error: null
		});
		repo.listFeedAudit.mockResolvedValue({
			data: [note('2026-12-04', [{ k: 'usdkrw', q: 'estimated' }])],
			error: null
		});
		await loadTrendBlock(R, Promise.resolve(complete), usd);
		expect(repo.recordHomeTrendPoint).toHaveBeenCalledTimes(1);
		expect(repo.listFeedAudit).not.toHaveBeenCalled();
	});

	it('B12: 칸이 null·행 없음(맵에 없음)이면 메모로 판단 / 칸 읽기 실패는 쓰지 않는다 / 원화 보유만이면 칸도 읽지 않는다', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		const usd = cards([card({ currency: 'USD' })]);
		repo.readFxEstimatedFlags.mockResolvedValue({ data: new Map(), missing: false, error: null });
		repo.listFeedAudit.mockResolvedValue({
			data: [note('2026-12-04', [{ k: 'usdkrw', q: 'estimated' }])],
			error: null
		});
		await loadTrendBlock(R, Promise.resolve(complete), usd);
		expect(repo.listFeedAudit).toHaveBeenCalledTimes(1);
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		repo.readFxEstimatedFlags.mockResolvedValue({
			data: new Map(),
			missing: false,
			error: new Error('boom')
		});
		await loadTrendBlock(R, Promise.resolve(complete), usd);
		expect(repo.recordHomeTrendPoint).not.toHaveBeenCalled();
		repo.readFxEstimatedFlags.mockClear();
		await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.readFxEstimatedFlags).not.toHaveBeenCalled();
		expect(repo.recordHomeTrendPoint).toHaveBeenCalledTimes(1);
	});

	it('B1 L-1: a write that lost the race to the feed (written=false) does not show a home value', async () => {
		repo.isAssetTrendRecordingOn.mockResolvedValue(true);
		repo.recordHomeTrendPoint.mockResolvedValue({ written: false, error: null });
		const b = await loadTrendBlock(R, Promise.resolve(complete), cards());
		expect(repo.recordHomeTrendPoint).toHaveBeenCalledTimes(1);
		expect(b.points).toEqual([{ as_of: '2026-12-01', total: 4_000_000 }]);
	});
});

describe('B2 home guard helpers', () => {
	it('heldPricePairs: only holding with qty > 0 and a latest price date', () => {
		expect(
			heldPricePairs([
				card(),
				card({ instrument_id: 'i2', status: 'planned' }),
				card({ instrument_id: 'i3', qty: 0 }),
				card({ instrument_id: 'i4', latest_price_as_of: null })
			] as never)
		).toEqual([{ instrument_id: 'i1', as_of: '2026-12-04' }]);
	});
	it('fxEstimatedInNotes: newest note for the FX date decides (a later primary resend clears it)', () => {
		const est = note('2026-12-04', [{ k: 'usdkrw', q: 'estimated' }]);
		const clean = note('2026-12-04', []);
		expect(fxEstimatedInNotes([est], '2026-12-04')).toBe(true);
		expect(fxEstimatedInNotes([clean, est], '2026-12-04')).toBe(false);
		expect(fxEstimatedInNotes([est], '2026-12-05')).toBe(false);
		expect(
			fxEstimatedInNotes([note('2026-12-04', [{ k: 'usdkrw', q: 'fallback' }])], '2026-12-04')
		).toBe(false);
		expect(fxEstimatedInNotes([{ ...est, result: 'error' }], '2026-12-04')).toBe(false);
		expect(fxEstimatedInNotes([est], null)).toBe(false);
	});
});
