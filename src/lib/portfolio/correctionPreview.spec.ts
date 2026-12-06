import { describe, expect, it } from 'vitest';
import { correctionPreview, parseNum } from './correctionPreview';

describe('correctionPreview (PPMB-52, 저장값·입력값만 계산)', () => {
	const before = { qty: 30, avg: 61200, currency: 'KRW' as const };
	it('평균 단가 변화·매입 원가·종가 기준 수익률을 입력값으로만 계산', () => {
		const p = correctionPreview(
			before,
			{ qty: 30, avg: 72000, currency: 'KRW' },
			{
				close: 58400,
				currency: 'KRW'
			}
		);
		expect(p.avg.pct).toBeCloseTo(17.647, 2);
		expect(p.cost).toEqual({ before: 1836000, after: 2160000 });
		expect(p.ret.before).toBeCloseTo(-4.575, 2);
		expect(p.ret.after).toBeCloseTo(-18.889, 2);
		expect(p.retNote).toBeNull();
		expect(p.changed).toBe(true);
	});
	it('값이 없으면 null(근사하지 않음), 종가가 없으면 수익률 없음 안내', () => {
		const p = correctionPreview(before, { qty: null, avg: null, currency: 'KRW' }, null);
		expect(p.avg.after).toBeNull();
		expect(p.avg.pct).toBeNull();
		expect(p.cost.after).toBeNull();
		expect(p.ret).toEqual({ before: null, after: null });
		expect(p.retNote).toMatch(/종가가 없어/);
	});
	it('통화가 다르면 비교·수익률을 계산하지 않는다(환산 없음)', () => {
		const p = correctionPreview(
			before,
			{ qty: 30, avg: 45, currency: 'USD' },
			{
				close: 58400,
				currency: 'KRW'
			}
		);
		expect(p.avg.pct).toBeNull();
		expect(p.ret.after).toBeNull();
		expect(p.retNote).toMatch(/통화가 달라/);
	});
	it('parseNum: 쉼표·공백만 허용, 그 밖은 null', () => {
		expect(parseNum('61,200')).toBe(61200);
		expect(parseNum(' 410.25 ')).toBe(410.25);
		expect(parseNum('1e3')).toBeNull();
		expect(parseNum('-5')).toBeNull();
		expect(parseNum('')).toBeNull();
	});
});
