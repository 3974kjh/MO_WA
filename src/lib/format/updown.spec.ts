import { describe, expect, it } from 'vitest';
import { splitUpDown, upDownClass } from './updown';

const tint = (s: string) =>
	splitUpDown(s)
		.filter((p) => p.dir)
		.map((p) => `${p.dir}:${p.text}`);

describe('splitUpDown: 글 속 오르내림만 색', () => {
	it('부호 값·화살표', () => {
		expect(tint('코스피: 시가 5,619.51(+1.83%) → 종가 5,241.55(−5.01%)')).toEqual([
			'up:+1.83%',
			'down:−5.01%'
		]);
		expect(tint('외국인 −9,330억원, 기관 +4조 순매수')).toEqual(['down:−9,330억원', 'up:+4조']);
		expect(tint('일산서구 -0.36 하락, 고양 ▲ 1.2% 상승, 금리 ↓')).toEqual([
			'down:-0.36',
			'up:▲ 1.2%',
			'down:↓'
		]);
		expect(tint('목표가 $370 → $305 (-17.6%)')).toEqual(['down:-17.6%']);
	});
	it('날짜·구간·하이픈·보합은 그대로', () => {
		expect(tint('2026-12-04 A-1 12/8~9 3-4월 - 목록 +0.00%')).toEqual([]);
		expect(tint('B-6. 학습 · 11-30 기록 · 1~10월')).toEqual([]);
	});
	it('글자는 하나도 바뀌지 않는다', () => {
		const s = '시가 +1.83% · 종가 −5.01% ▲ 3 끝';
		expect(
			splitUpDown(s)
				.map((p) => p.text)
				.join('')
		).toBe(s);
	});
	it('숫자 → 클래스', () => {
		expect(upDownClass(1.2)).toBe('mw-up');
		expect(upDownClass(-0.4)).toBe('mw-down');
		expect(upDownClass(0.001)).toBe('mw-flat');
		expect(upDownClass(null)).toBe('');
	});
});
