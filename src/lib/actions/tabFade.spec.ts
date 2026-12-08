import { describe, expect, it } from 'vitest';
import { FADE_MIN, fadeEdges } from './tabFade';

describe('fadeEdges (§29-R1 M-1: 8px 이상 가려질 때만 페이드)', () => {
	it('넘침이 없거나 1~2px이면 양쪽 모두 끔(가계·포트폴리오 390: 360/358, 359/358)', () => {
		expect(fadeEdges(0, 358, 358)).toEqual({ l: false, r: false });
		expect(fadeEdges(0, 359, 358)).toEqual({ l: false, r: false });
		expect(fadeEdges(2, 360, 358)).toEqual({ l: false, r: false });
		expect(fadeEdges(1, 360, 358)).toEqual({ l: false, r: false });
	});
	it('7px은 끄고 8px부터 켬(쪽마다 따로)', () => {
		expect(fadeEdges(0, 358 + FADE_MIN - 1, 358)).toEqual({ l: false, r: false });
		expect(fadeEdges(0, 358 + FADE_MIN, 358)).toEqual({ l: false, r: true });
		expect(fadeEdges(FADE_MIN, 358 + FADE_MIN, 358)).toEqual({ l: true, r: false });
	});
	it('가운데로 스크롤하면 가린 폭이 8 이상인 쪽만', () => {
		expect(fadeEdges(100, 600, 358)).toEqual({ l: true, r: true });
		expect(fadeEdges(237, 600, 358)).toEqual({ l: true, r: false });
		expect(fadeEdges(5, 600, 358)).toEqual({ l: false, r: true });
	});
	it('바운스 등 범위 밖 scrollLeft도 안전', () => {
		expect(fadeEdges(-20, 600, 358)).toEqual({ l: false, r: true });
		expect(fadeEdges(900, 600, 358)).toEqual({ l: true, r: false });
	});
});
