import { describe, expect, it } from 'vitest';
import { asOfLabel, goneNote, isGone, monthDay } from './stale';

describe('t520u 없어진 매물 판별', () => {
	it('완료 기록이 없으면 아무것도 없어진 게 아니다', () => {
		expect(isGone('2026-12-01', null)).toBe(false);
		expect(isGone(null, null)).toBe(false);
		expect(isGone(null, undefined)).toBe(false);
	});
	it('완료일과 같거나 늦게 봤으면 살아 있다', () => {
		expect(isGone('2026-12-08', '2026-12-08')).toBe(false);
		expect(isGone('2026-12-09', '2026-12-08')).toBe(false);
	});
	it('완료일보다 이전에 마지막으로 봤거나 기록이 없으면 없어짐', () => {
		expect(isGone('2026-12-07', '2026-12-08')).toBe(true);
		expect(isGone(null, '2026-12-08')).toBe(true);
		expect(isGone('', '2026-12-08')).toBe(true);
	});
	it('timestamp 꼴이어도 날짜끼리 비교한다', () => {
		expect(isGone('2026-12-08T09:00:00+09:00', '2026-12-08')).toBe(false);
		expect(isGone('2026-12-07T23:59:59Z', '2026-12-08')).toBe(true);
	});
	it('형식 밖 완료일은 무시(전부 살아 있음)', () => {
		expect(isGone('2026-12-01', 'garbage')).toBe(false);
	});
	it('문구', () => {
		expect(monthDay('2026-01-05')).toBe('1월 5일');
		expect(monthDay('x')).toBeNull();
		expect(asOfLabel('2026-12-08')).toBe('12월 8일 기준');
		expect(asOfLabel(null)).toBe('');
		expect(goneNote('2026-12-07')).toBe('12월 7일까지 확인');
		expect(goneNote(null)).toBe('확인 기록 없음');
	});
});
