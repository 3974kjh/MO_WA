import { describe, expect, it } from 'vitest';
import {
	addMonths,
	monthGrid,
	pickRange,
	quickRanges,
	rangeLabel,
	rangeSpoken,
	shiftMonthsClamped,
	todayKst
} from './calendar';

describe('calendar', () => {
	it('KST 날짜: UTC 15:00 이후는 다음 날', () => {
		expect(todayKst(Date.UTC(2026, 11, 5, 14, 59))).toBe('2026-12-05');
		expect(todayKst(Date.UTC(2026, 11, 5, 15, 0))).toBe('2026-12-06');
	});
	it('달력은 일요일 시작 42칸, 앞뒤 달 표시', () => {
		const g = monthGrid('2026-12');
		expect(g).toHaveLength(42);
		expect(g[0]).toEqual({ day: '2026-11-29', inMonth: false });
		expect(g[2]).toEqual({ day: '2026-12-01', inMonth: true });
		expect(g.filter((c) => c.inMonth)).toHaveLength(31);
	});
	it('달 이동과 말일 맞춤', () => {
		expect(addMonths('2026-01', -1)).toBe('2025-12');
		expect(addMonths('2026-12', 1)).toBe('2027-01');
		expect(shiftMonthsClamped('2026-03-31', -1)).toBe('2026-02-28');
	});
	it('범위 고르기: 시작 → 끝, 앞을 누르면 새 시작, 범위 뒤 누르면 새 시작', () => {
		let r = pickRange(null, '2026-10-10');
		expect(r).toEqual({ from: '2026-10-10', to: '2026-10-10' });
		r = pickRange(r, '2026-10-20');
		expect(r).toEqual({ from: '2026-10-10', to: '2026-10-20' });
		expect(pickRange(r, '2026-10-25')).toEqual({ from: '2026-10-25', to: '2026-10-25' });
		expect(pickRange({ from: '2026-10-10', to: '2026-10-10' }, '2026-10-01')).toEqual({
			from: '2026-10-01',
			to: '2026-10-01'
		});
	});
	it('표기: YYYY.MM.DD, 같은 해 범위는 끝 연도 생략', () => {
		expect(rangeLabel('2026-11-25', '')).toBe('2026.11.25 (수)');
		expect(rangeLabel('2026-10-01', '2026-10-31')).toBe('2026.10.01–10.31');
		expect(rangeLabel('2025-12-20', '2026-01-05')).toBe('2025.12.20–2026.01.05');
		expect(rangeSpoken('2026-10-01', '2026-10-31')).toBe('2026년 10월 1일부터 10월 31일까지');
	});
	it('빠른 범위', () => {
		const q = Object.fromEntries(quickRanges('2026-12-06').map((x) => [x.id, x.range]));
		expect(q.all).toBeNull();
		expect(q['7d']).toEqual({ from: '2026-11-30', to: '2026-12-06' });
		expect(q.month).toEqual({ from: '2026-12-01', to: '2026-12-06' });
		expect(q['1m']).toEqual({ from: '2026-11-07', to: '2026-12-06' });
		expect(q['3m']).toEqual({ from: '2026-09-07', to: '2026-12-06' });
	});
});
