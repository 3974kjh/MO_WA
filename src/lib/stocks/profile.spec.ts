import { describe, expect, it } from 'vitest';
import { sampleKrProfile } from '$lib/fixtures/stockProfile';
import {
	bollinger,
	cumulativeReturn,
	dashboardHref,
	isProfileStale,
	movingAverage,
	periodReturn,
	staleThresholdMs,
	summarizeProfile
} from './profile';

const kst = (s: string) => Date.parse(`${s}+09:00`);

describe('stale rule (B-6: after 19:00 KST of the previous business day)', () => {
	it('Tue 08:00 → threshold Mon 19:00', () => {
		expect(staleThresholdMs(kst('2026-12-01T08:00:00'))).toBe(kst('2026-11-30T19:00:00'));
	});
	it('Mon morning → threshold Fri 19:00 (weekend values are normal)', () => {
		expect(staleThresholdMs(kst('2026-11-30T09:00:00'))).toBe(kst('2026-11-27T19:00:00'));
		expect(isProfileStale('2026-11-27T19:05:00+09:00', kst('2026-11-30T09:00:00'))).toBe(false);
		expect(isProfileStale('2026-11-27T18:55:00+09:00', kst('2026-11-30T09:00:00'))).toBe(true);
	});
	it('skips holidays', () => {
		const hol = (iso: string) => iso === '2026-11-30';
		expect(staleThresholdMs(kst('2026-12-01T08:00:00'), hol)).toBe(kst('2026-11-27T19:00:00'));
	});
	it('unparseable time counts as stale', () => {
		expect(isProfileStale('nope', Date.now())).toBe(true);
	});
});

describe('indicators', () => {
	it('moving average leaves the warm-up as NaN', () => {
		const ma = movingAverage([1, 2, 3, 4, 5], 3);
		expect(ma.slice(0, 2).every(Number.isNaN)).toBe(true);
		expect(ma.slice(2)).toEqual([2, 3, 4]);
	});
	it('bollinger bands are symmetric around the mean (population sd)', () => {
		const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
		expect(b.mid[7]).toBe(5);
		expect(b.upper[7]).toBe(9);
		expect(b.lower[7]).toBe(1);
	});
	it('cumulative and period returns', () => {
		expect(cumulativeReturn([null, 100, 110])).toEqual([NaN, 0, 10.000000000000009]);
		expect(periodReturn([100, 120], 1)).toBeCloseTo(20);
		expect(periodReturn([100], 5)).toBeNull();
	});
	it('summary: stance and 12M relative vs bench', () => {
		const s = summarizeProfile(sampleKrProfile());
		expect(s.stance).toBe('유지');
		expect(s.bench).toBe('KOSPI');
		expect(s.rel12m_pp).toBeCloseTo((s.ret12m_pct ?? 0) - (s.bench12m_pct ?? 0), 1);
	});
});

describe('dashboardHref', () => {
	it('builds only from a validated ticker', () => {
		expect(dashboardHref('035420')).toBe('https://3974kjh.github.io/finance-dashboard/#stock-035420');
		expect(dashboardHref('SGOV')).toContain('#stock-SGOV');
		expect(dashboardHref('"><x')).toBeNull();
	});
});
