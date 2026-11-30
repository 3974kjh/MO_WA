import { describe, expect, it } from 'vitest';
import { buildPrinciplesToc, tocName, tocProgress } from './toc';
import type { PrincipleSectionView } from './types';

const sec = (n: number): PrincipleSectionView => ({
	id: `sec-${n}`,
	kind: 'sec',
	n,
	title: `절 ${n}`,
	short: `절 ${n}`,
	body: { a: '' as never, b: '' as never, hasSplit: false },
	changed: false
});
const appx: PrincipleSectionView = {
	...sec(0),
	id: 'appendix-profile',
	kind: 'appendix',
	n: null,
	short: '투자 성향 분석'
};
const SECS = Array.from({ length: 12 }, (_, i) => sec(i + 1));

describe('IP-1 목차 모델', () => {
	it('Info-7: 같은 번호 절이 둘이면 sec-N을 가진 절만 번호를 보임', () => {
		const dup: PrincipleSectionView = { ...sec(1), id: 'part-2', short: '중복' };
		const t = buildPrinciplesToc([sec(1), dup, sec(2)], { showPlan: false, appendix: null });
		expect(t.slice(0, 3).map((x) => [x.id, x.tn])).toEqual([
			['sec-1', '1'],
			['part-2', ''],
			['sec-2', '2']
		]);
	});
	it('현행: 1~12 + 계획서 필수 항목 + 부록 + 개정 이력 = 15, 분모 = 목록 길이', () => {
		const t = buildPrinciplesToc(SECS, { showPlan: true, appendix: appx });
		expect(t.map((x) => x.id)).toEqual([
			...SECS.slice(0, 8).map((s) => s.id),
			'sec-8-plan',
			...SECS.slice(8).map((s) => s.id),
			'appendix-profile',
			'history'
		]);
		expect(tocProgress(t, 'history')).toMatchObject({ n: 15, total: 15 });
		expect(tocProgress(t, null)).toMatchObject({ n: 1, total: 15, parentId: null });
	});
	it('지난 판(계획서 블록 없음, 부록은 본문 절): 14', () => {
		const t = buildPrinciplesToc([...SECS, appx], { showPlan: false, appendix: null });
		expect(t).toHaveLength(14);
		expect(t.at(-2)).toMatchObject({ id: 'appendix-profile', grp: true });
		expect(t.at(-1)).toMatchObject({ id: 'history', grp: false });
	});
	it('부록 없음: 개정 이력이 구분선 묶음을 맡는다', () => {
		const t = buildPrinciplesToc(SECS, { showPlan: true, appendix: null });
		expect(t.at(-1)).toMatchObject({ id: 'history', grp: true });
		expect(t).toHaveLength(14);
	});
	it('현재가 하위(계획서 필수 항목)면 부모 8절 id를 준다(부모는 글자색만)', () => {
		const t = buildPrinciplesToc(SECS, { showPlan: true, appendix: appx });
		expect(tocProgress(t, 'sec-8-plan')).toMatchObject({ n: 9, parentId: 'sec-8' });
		expect(tocProgress(t, 'sec-8').parentId).toBeNull();
	});
	it('이름', () => {
		const t = buildPrinciplesToc(SECS, { showPlan: true, appendix: appx });
		expect(tocName(t[7])).toBe('8. 절 8');
		expect(tocName(t[8])).toBe('계획서 필수 항목');
		expect(tocName(t.at(-2)!)).toBe('부록 투자 성향 분석');
		expect(tocName(t.at(-1)!)).toBe('개정 이력');
	});
});
