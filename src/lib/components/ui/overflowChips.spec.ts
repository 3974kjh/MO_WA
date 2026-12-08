import { describe, expect, it } from 'vitest';
import { fitChips, moreWidthFn, promoteIndex } from './overflowChips';

const more = () => 56; // '+N' 더보기 폭(고정)
const fit = (widths: number[], avail: number, promote = -1) =>
	fitChips({ widths, avail, gap: 8, moreW: more, promote });

describe('fitChips (§29-4 줄 계산)', () => {
	it('전부 들어가면 더보기 없이 전부 보인다', () => {
		const r = fit([50, 60, 70], 200);
		expect(r).toEqual({ visible: [0, 1, 2], hidden: [] });
	});

	it('전부는 안 들어가고 마지막 칩이 더보기 폭을 밀어내는 경계: 칩만 합쳐 딱 맞아도 더보기 폭을 뺀 만큼만', () => {
		// 50+8+60+8+70 = 196 (더보기 없이는 들어가는 폭). 195면 전부는 안 들어감 → 2개 + 더보기(50+8+60+8+56=182)
		expect(fit([50, 60, 70], 196).hidden).toEqual([]);
		const r = fit([50, 60, 70], 195);
		expect(r.visible).toEqual([0, 1]);
		expect(r.hidden).toEqual([2]);
	});

	it('들어가는 최대 개수 + 더보기: 숨은 칩 수 = hidden.length', () => {
		const r = fit([60, 60, 60, 60, 60, 60], 250);
		// k=3: 60*3+16+8+56 = 260 > 250, k=2: 120+8+8+56 = 192 ≤ 250
		expect(r.visible).toEqual([0, 1]);
		expect(r.hidden).toEqual([2, 3, 4, 5]);
		expect(r.visible.length + r.hidden.length).toBe(6);
	});

	it('아주 좁아도 기본값 칩 1개는 항상 보인다', () => {
		const r = fit([80, 80, 80], 10);
		expect(r.visible).toEqual([0]);
		expect(r.hidden).toEqual([1, 2]);
	});

	it('칩이 없으면 빈 결과', () => {
		expect(fit([], 100)).toEqual({ visible: [], hidden: [] });
	});

	it('가장 긴 칩 하나뿐이어도 1개는 보인다(160px 말줄임 폭)', () => {
		const r = fit([160], 100);
		expect(r).toEqual({ visible: [0], hidden: [] });
	});
});

describe('fitChips 승격 (고른 칩이 숨게 되면 더보기 바로 앞)', () => {
	it('보이는 구간 안의 칩을 골랐으면 승격하지 않는다', () => {
		const r = fit([60, 60, 60, 60, 60, 60], 250, 1);
		expect(r.visible).toEqual([0, 1]);
		expect(r.hidden).toEqual([2, 3, 4, 5]);
	});

	it('숨은 칩을 골랐으면 맨 끝(더보기 앞)에 올리고 앞쪽 칩을 줄인다', () => {
		// 선택 5번(60): 기본 k=2. k2=2 → 60*3+16+8+56=260>250 → k2=1 → 120+8+8+56=192
		const r = fit([60, 60, 60, 60, 60, 60], 250, 5);
		expect(r.visible).toEqual([0, 5]);
		expect(r.hidden).toEqual([1, 2, 3, 4]);
		expect(r.hidden.length).toBe(4); // '+N'의 N
	});

	it('좁아서 기본값 + 고른 칩 + 더보기도 안 들어가면 기본값을 뺀다', () => {
		// 기본값 100 + 고른 칩 100 + 더보기 56 + 간격 16 = 272 > 220
		const r = fit([100, 100, 100], 220, 2);
		expect(r.visible).toEqual([2]);
		expect(r.hidden).toEqual([0, 1]);
	});

	it('고른 칩이 마지막이라 승격해도 전부 보이게 되면 더보기가 없다', () => {
		// 3칩: k=2(+더보기)인 폭에서 3번째를 골라 승격 → [0,1]+[2]는 전부, hidden 없음
		const r = fit([50, 50, 50], 150 - 1, 2);
		expect(r.visible.includes(2)).toBe(true);
		expect(new Set([...r.visible, ...r.hidden]).size).toBe(3);
	});

	it('승격 후에도 보이는 칩과 숨은 칩은 겹치지 않고 합이 전체다', () => {
		for (const sel of [2, 3, 4, 5, 6, 7]) {
			const r = fit([40, 70, 55, 90, 62, 48, 75, 66], 300, sel);
			expect([...r.visible, ...r.hidden].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
			expect(r.visible).toContain(sel);
		}
	});
});

describe('promoteIndex · moreWidthFn', () => {
	it('기본값이거나 없는 값은 -1, 아니면 위치', () => {
		const ids = ['', 'a', 'b'];
		expect(promoteIndex(ids, '', '')).toBe(-1);
		expect(promoteIndex(ids, 'b', '')).toBe(2);
		expect(promoteIndex(ids, 'zz', '')).toBe(-1);
	});

	it('숫자 자릿수가 바뀌면 더보기 폭을 자릿수당 8px 보정한다', () => {
		const w = moreWidthFn(60, 2); // 지금 두 자리(+13)로 잰 폭
		expect(w(13)).toBe(60);
		expect(w(9)).toBe(52);
		expect(w(100)).toBe(68);
	});
});
