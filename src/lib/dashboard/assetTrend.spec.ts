import { describe, expect, it } from 'vitest';
import {
	axisWon,
	changeBetween,
	dateWithWeekday,
	kstToday,
	niceTicks,
	periodStart,
	sliceTrend,
	snapshotToRecord,
	holdingsFingerprint,
	toTrendPoints,
	trendStats,
	withToday,
	type ValuationLike
} from './assetTrend';

const pts = (pairs: Array<[string, number]>) => pairs.map(([as_of, total]) => ({ as_of, total }));

describe('assetTrend', () => {
	it('kstToday uses UTC+9', () => {
		expect(kstToday(Date.parse('2026-12-06T14:59:00Z'))).toBe('2026-12-06');
		expect(kstToday(Date.parse('2026-12-06T15:00:00Z'))).toBe('2026-12-07');
	});

	it('periodStart clamps month ends', () => {
		expect(periodStart('2026-03-31', 1)).toBe('2026-02-28');
		expect(periodStart('2026-12-06', 3)).toBe('2026-09-06');
		expect(periodStart('2026-12-06', 12)).toBe('2025-12-06');
		expect(periodStart('2026-12-06', null)).toBeNull();
	});

	it('sliceTrend keeps only the period, no filling', () => {
		const p = pts([
			['2026-08-01', 1],
			['2026-11-10', 2],
			['2026-12-06', 3]
		]);
		expect(sliceTrend(p, '1M').map((x) => x.as_of)).toEqual(['2026-11-10', '2026-12-06']);
		expect(sliceTrend(p, 'ALL')).toHaveLength(3);
		expect(sliceTrend([], '3M')).toEqual([]);
	});

	it('toTrendPoints drops null/zero/bad rows and sorts ascending', () => {
		expect(
			toTrendPoints([
				{ as_of: '2026-12-02', total_value: '200.5' },
				{ as_of: '2026-12-01', total_value: 100 },
				{ as_of: '2026-12-03', total_value: null },
				{ as_of: '2026-12-04', total_value: 0 },
				{ as_of: 'x', total_value: 5 }
			])
		).toEqual(
			pts([
				['2026-12-01', 100],
				['2026-12-02', 200.5]
			])
		);
	});

	it('trendStats and changeBetween', () => {
		const s = trendStats(
			pts([
				['2026-12-01', 100],
				['2026-12-02', 80],
				['2026-12-03', 120]
			])
		)!;
		expect(s.hi.total).toBe(120);
		expect(s.lo.total).toBe(80);
		expect(s.change).toEqual({ abs: 20, pct: 20 });
		expect(trendStats(pts([['2026-12-01', 1]]))!.change).toBeNull();
		expect(trendStats([])).toBeNull();
		expect(changeBetween(0, 5).pct).toBeNull();
	});

	const val = (over: Partial<ValuationLike> = {}): ValuationLike => ({
		totalKrw: 1_234_567.891,
		usdkrw: 1400,
		usdkrwAsOf: '2026-12-04',
		positions: [
			{ valueKrw: 1_000_000, latestAsOf: '2026-12-04' },
			{ valueKrw: 234_567.891, latestAsOf: '2026-12-03' }
		],
		...over
	});

	it('snapshotToRecord records only complete valuations', () => {
		const r = snapshotToRecord(val(), '2026-12-06', [])!;
		expect(r.as_of).toBe('2026-12-06');
		expect(r.total_value).toBe(1_234_567.89);
		expect(r.extra).toMatchObject({
			holdings: 2,
			price_as_of_min: '2026-12-03',
			price_as_of_max: '2026-12-04'
		});
		// 한 종목이라도 평가금액이 없으면 기록하지 않는다(부분 합계 금지)
		expect(
			snapshotToRecord(
				val({
					positions: [
						{ valueKrw: 1, latestAsOf: null },
						{ valueKrw: null, latestAsOf: null }
					]
				}),
				'2026-12-06',
				[]
			)
		).toBeNull();
		expect(snapshotToRecord(val({ totalKrw: null }), '2026-12-06', [])).toBeNull();
		expect(snapshotToRecord(val({ positions: [] }), '2026-12-06', [])).toBeNull();
		expect(snapshotToRecord(null, '2026-12-06', [])).toBeNull();
	});

	it('snapshotToRecord skips an unchanged same-day value', () => {
		expect(snapshotToRecord(val(), '2026-12-06', pts([['2026-12-06', 1_234_567.89]]))).toBeNull();
		expect(snapshotToRecord(val(), '2026-12-06', pts([['2026-12-06', 1_000]]))).not.toBeNull();
	});

	it('B1: meta sets source and feed_id; default stays the home view', () => {
		expect(snapshotToRecord(val(), '2026-12-09', [])!.extra).toMatchObject({
			source: 'web_home_view'
		});
		const feed = snapshotToRecord(val(), '2026-12-09', [], {
			source: 'mcp_feed',
			feed_id: 'fm-20261209-1'
		})!;
		expect(feed.extra).toMatchObject({ source: 'mcp_feed', feed_id: 'fm-20261209-1' });
	});

	it('B1: holdingsFingerprint is order-independent, changes with quantity, and needs id+qty', () => {
		const a = [
			{ id: 'p1', qty: 3, valueKrw: 1, latestAsOf: null },
			{ id: 'p2', qty: 5, valueKrw: 1, latestAsOf: null }
		];
		const fp = holdingsFingerprint(a)!;
		expect(fp).toMatch(/^[0-9a-f]{8}$/);
		expect(holdingsFingerprint([...a].reverse())).toBe(fp);
		expect(holdingsFingerprint([{ ...a[0]!, qty: 4 }, a[1]!])).not.toBe(fp);
		expect(holdingsFingerprint([{ valueKrw: 1, latestAsOf: null }])).toBeNull();
		expect(holdingsFingerprint([])).toBeNull();
		// ids never appear in the stored value
		expect(fp).not.toContain('p1');
	});

	it('withToday replaces the same day', () => {
		expect(
			withToday(
				pts([
					['2026-12-05', 1],
					['2026-12-06', 2]
				]),
				{ as_of: '2026-12-06', total: 3 }
			)
		).toEqual(
			pts([
				['2026-12-05', 1],
				['2026-12-06', 3]
			])
		);
	});

	it('formatters', () => {
		expect(axisWon(243_105_000)).toBe('2.43억');
		expect(axisWon(24_141_484)).toBe('2,414만');
		expect(axisWon(9_000)).toBe('9,000');
		expect(dateWithWeekday('2026-12-04')).toBe('2026.12.04 (금)');
		const t = niceTicks(101, 149, 4);
		expect(t[0]).toBeLessThanOrEqual(101);
		expect(t[t.length - 1]).toBeGreaterThanOrEqual(149);
		expect(niceTicks(5, 5).length).toBeGreaterThan(1);
	});
});
