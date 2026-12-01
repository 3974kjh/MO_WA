import { describe, expect, it } from 'vitest';
import { homeDate, metricAsOfNote, pickHomeLead } from './homeSummary';

describe('묶음 5: 홈 오늘 요약', () => {
	it('lead = 가장 최근 일간(slug 무관), 주간이 더 최신이어도 쓰지 않음', () => {
		const items = [
			{ kind: 'daily_brief', slug: 'daily-2026-11-30', report_date: '2026-11-30' },
			{ kind: 'weekly_report', slug: 'weekly-2026-w48', report_date: '2026-12-06' },
			{ kind: 'daily_brief', slug: 'daily', report_date: '2026-11-25' }
		];
		expect(pickHomeLead(items, 'daily_brief')?.slug).toBe('daily-2026-11-30');
		expect(pickHomeLead(items.toReversed(), 'daily_brief')?.slug).toBe('daily-2026-11-30');
		expect(pickHomeLead([items[1]], 'daily_brief')).toBeUndefined();
	});
	it('지표 기준일: 브리핑 날짜와 같으면 생략, 다르면 M/D(요일) 종가 기준', () => {
		expect(metricAsOfNote('2026-11-30', '2026-11-30')).toBeNull();
		expect(metricAsOfNote('2026-11-27', '2026-11-30')).toBe('11/27(금) 종가 기준');
		expect(metricAsOfNote('2026-11-27', null)).toBe('11/27(금) 종가 기준');
		expect(metricAsOfNote(null, '2026-11-30')).toBeNull();
		// 시각이 있으면 KST 날짜·시각(UTC 11-27 21:30 = KST 11-28 06:30)
		expect(metricAsOfNote('2026-11-27T21:30:00Z', '2026-11-30')).toBe('11/28(토) 06:30 KST 기준');
		expect(metricAsOfNote('2026-11-29T16:00:00+00:00', '2026-11-30')).toBeNull(); // KST 11-30 01:00
		expect(metricAsOfNote('2026-11-27T06:30:00', '2026-11-30')).toBeNull(); // 오프셋 없음 → 지어내지 않음
	});
	it('홈 요약 날짜 글자는 모두 M/D(요일)', () => {
		expect(homeDate('2026-11-28')).toBe('11/28(토)');
		expect(homeDate('2026-11-28T00:00:00Z')).toBe('11/28(토)');
		expect(homeDate('bad')).toBe('bad');
	});
});
