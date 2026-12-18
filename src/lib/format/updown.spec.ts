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

	it('§31-2 판정 표', () => {
		expect(tint('반도체 비중이 +2.4%p 늘었고')).toEqual(['up:+2.4%p']);
		expect(tint('▼3.2원 내렸어요. 손절 기준 -5%')).toEqual(['down:▼3.2원', 'down:-5%']);
		expect(tint('전주 +0.25')).toEqual(['up:+0.25']);
		expect(tint('전주 -0.23')).toEqual(['down:-0.23']);
		expect(tint('−10%~+20%')).toEqual(['down:−10%', 'up:+20%']);
		for (const s of ['2026-12-18', '11/30-12/6', '1-40자', 'R-FMT-14', '- 목록'])
			expect(tint(s), s).toEqual([]);
		// 조임 1: 부호와 숫자 사이 공백은 계산 기호
		expect(tint('3주 - 2주')).toEqual([]);
		expect(tint('매수 + 3주')).toEqual([]);
		expect(tint('+0.00%')).toEqual([]);
		expect(tint('-0.00')).toEqual([]);
		expect(tint('-3')).toEqual([]);
		// 앞 글자가 한글 단위
		expect(tint('1,200원 -300원')).toEqual(['down:-300원']);
		expect(tint('3개월 -2%')).toEqual(['down:-2%']);
	});
});
