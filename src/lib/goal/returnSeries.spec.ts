import { describe, expect, it } from 'vitest';
import {
	assessHold,
	BENCHMARK_SERIES_KEYS,
	FX_SERIES_KEY,
	lastCompletedMonth,
	monthAdd,
	monthDiff,
	monthlyReturns,
	seriesKeyForHolding,
	SERIES_KEY_RE
} from './returnSeries';

const quality = (flagged = 0) => ({
	flagged_months: Array.from({ length: flagged }, (_, i) => ({
		month: monthAdd('2016-01', i),
		diff_pp: 1
	}))
});
const levels = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);

describe('월 계산', () => {
	it('monthAdd·monthDiff·lastCompletedMonth', () => {
		expect(monthAdd('2026-11', 2)).toBe('2027-01');
		expect(monthAdd('2026-01', -1)).toBe('2025-12');
		expect(monthDiff('2025-12', '2026-02')).toBe(2);
		expect(lastCompletedMonth('2026-12-18')).toBe('2026-11');
		expect(lastCompletedMonth('2027-01-01')).toBe('2026-12');
	});
	it('monthlyReturns: 빠진 달(null) 앞뒤는 수익률을 만들지 않는다(보간 없음)', () => {
		const m = monthlyReturns('2026-01', [100, 110, null, 121, 133.1]);
		expect([...m.keys()]).toEqual(['2026-02', '2026-05']);
		expect(m.get('2026-02')).toBeCloseTo(0.1, 12);
		expect(m.get('2026-05')).toBeCloseTo(0.1, 12);
	});
});

describe('assessHold(판단 보류, N4)', () => {
	const base = { first_month: '2016-01', last_month: '2026-11' };
	it('기록이 충분하고 신선하면 보류 아님', () => {
		const h = assessHold({ ...base, levels: levels(131), quality: quality(0) }, '2026-12-18');
		expect(h).toMatchObject({ hold: false, reasons: [], historyMonths: 130, staleLagMonths: 0 });
	});
	it('120개월 미만 → SHORT_HISTORY(119개월은 보류, 120개월은 통과)', () => {
		const short = assessHold(
			{ first_month: '2016-01', last_month: '2025-12', levels: levels(120), quality: quality() },
			'2026-01-05'
		);
		expect(short.historyMonths).toBe(119);
		expect(short.reasons).toContain('SHORT_HISTORY');
		const ok = assessHold(
			{ first_month: '2016-01', last_month: '2026-01', levels: levels(121), quality: quality() },
			'2026-02-05'
		);
		expect(ok.historyMonths).toBe(120);
		expect(ok.reasons).not.toContain('SHORT_HISTORY');
	});
	it('플래그 비율 2% 초과 → FLAGGED_OVER_2PCT(정확히 2%는 통과)', () => {
		const l = levels(131); // 130개월
		expect(assessHold({ ...base, levels: l, quality: quality(2) }, '2026-12-18').reasons).toEqual(
			[]
		);
		expect(assessHold({ ...base, levels: l, quality: quality(3) }, '2026-12-18').reasons).toContain(
			'FLAGGED_OVER_2PCT'
		);
	});
	it('마지막 달이 2개월 넘게 뒤처지면 STALE — 오늘(KST)로 다시 계산(저장값을 믿지 않는다)', () => {
		const s = { ...base, levels: levels(131), quality: quality() };
		expect(assessHold(s, '2027-02-10').reasons).toEqual([]); // lag 2
		expect(assessHold(s, '2027-03-01').reasons).toContain('STALE'); // lag 3
		expect(assessHold(s, '2027-03-01').staleLagMonths).toBe(3);
	});
	it('겹치지 않는 기간 3개 미만 → FEW_INDEPENDENT_WINDOWS(기간을 줄 때만)', () => {
		const s = { ...base, levels: levels(131), quality: quality() };
		expect(assessHold(s, '2026-12-18').independentWindows).toBeNull();
		expect(assessHold(s, '2026-12-18', 120).reasons).toContain('FEW_INDEPENDENT_WINDOWS'); // 130/120 = 1
		expect(assessHold(s, '2026-12-18', 40).independentWindows).toBe(3);
		expect(assessHold(s, '2026-12-18', 40).reasons).toEqual([]);
		expect(() => assessHold(s, '2026-12-18', 0)).toThrow(RangeError);
	});
});

describe('시리즈 키', () => {
	it('보유 종목 → KRX:코드 / US:티커, 모양이 안 맞으면 null', () => {
		expect(seriesKeyForHolding({ ticker: '005930', currency: 'KRW' })).toBe('KRX:005930');
		expect(seriesKeyForHolding({ ticker: 'googl', currency: 'USD' })).toBe('US:GOOGL');
		expect(seriesKeyForHolding({ ticker: 'BRK.B', currency: 'USD' })).toBe('US:BRK.B');
		expect(seriesKeyForHolding({ ticker: null, currency: 'USD' })).toBeNull();
		expect(seriesKeyForHolding({ ticker: '한글', currency: 'KRW' })).toBeNull();
		expect(seriesKeyForHolding({ ticker: 'A'.repeat(30), currency: 'USD' })).toBeNull();
	});
	it('화면이 읽는 고정 키 모양', () => {
		for (const k of [FX_SERIES_KEY, ...BENCHMARK_SERIES_KEYS]) expect(k).toMatch(SERIES_KEY_RE);
	});
});
