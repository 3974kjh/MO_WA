import { describe, expect, it } from 'vitest';
import { buildSubsModel, subPhase, type SubRow } from './subs';

const row = (id: string, o: Partial<SubRow> = {}): SubRow => ({
	id,
	external_id: id,
	name: id,
	sido: '경기도',
	sigungu: '파주시',
	households: 100,
	apply_start: null,
	apply_end: null,
	announce_date: null,
	price_range: null,
	link: null,
	last_seen_date: '2026-12-08',
	...o
});
const TODAY = '2026-12-08';

describe('청약 화면 모델', () => {
	it('상태: 접수 중 · D-n · 마감 · 일정 미정', () => {
		expect(subPhase({ apply_start: '2026-12-08', apply_end: '2026-12-10' }, TODAY)).toEqual({
			phase: 'open',
			text: '접수 중'
		});
		expect(subPhase({ apply_start: '2026-12-10', apply_end: '2026-12-12' }, TODAY)).toEqual({
			phase: 'soon',
			text: 'D-2'
		});
		expect(subPhase({ apply_start: '2026-12-01', apply_end: '2026-12-07' }, TODAY)).toEqual({
			phase: 'closed',
			text: '접수 마감'
		});
		expect(subPhase({ apply_start: null, apply_end: null }, TODAY)).toEqual({
			phase: 'tbd',
			text: '일정 미정'
		});
		expect(subPhase({ apply_start: '2026-12-08', apply_end: '2026-12-08' }, TODAY).phase).toBe(
			'open'
		);
	});

	it('정렬: 접수 중 → 예정(가까운 순) → 마감(최근 순) → 미정, 없어진 공고는 상태와 상관없이 맨 아래', () => {
		const m = buildSubsModel(
			[
				row('gone-open', {
					apply_start: '2026-12-08',
					apply_end: '2026-12-09',
					last_seen_date: '2026-12-06'
				}),
				row('tbd'),
				row('closed-old', { apply_start: '2026-11-01', apply_end: '2026-11-03' }),
				row('soon-far', { apply_start: '2026-12-20', apply_end: '2026-12-21' }),
				row('open', { apply_start: '2026-12-07', apply_end: '2026-12-10' }),
				row('closed-new', { apply_start: '2026-12-01', apply_end: '2026-12-03' }),
				row('soon-near', { apply_start: '2026-12-10', apply_end: '2026-12-11' })
			],
			'2026-12-08',
			TODAY
		);
		expect(m.items.map((i) => i.id)).toEqual([
			'open',
			'soon-near',
			'soon-far',
			'closed-new',
			'closed-old',
			'tbd',
			'gone-open'
		]);
		expect(m.goneCount).toBe(1);
		expect(m.items.at(-1)).toMatchObject({ gone: true, goneNote: '12월 6일까지 확인' });
		expect(m.syncAsOf).toBe('2026-12-08');
	});

	it('완료 기록이 없으면 아무것도 없어지지 않는다', () => {
		const m = buildSubsModel([row('a', { last_seen_date: null })], null, TODAY);
		expect(m.items[0].gone).toBe(false);
		expect(m.goneCount).toBe(0);
	});

	it('표시 문구·링크: 기간, 발표, https만', () => {
		const m = buildSubsModel(
			[
				row('a', {
					apply_start: '2026-12-10',
					apply_end: '2026-12-12',
					announce_date: '2026-12-20',
					link: 'https://www.applyhome.co.kr/x'
				}),
				row('b', { apply_start: '2026-12-10', link: 'http://insecure.kr' }),
				row('c', { link: 'javascript:alert(1)' })
			],
			'2026-12-08',
			TODAY
		);
		const by = Object.fromEntries(m.items.map((i) => [i.id, i]));
		expect(by.a).toMatchObject({
			period: '12월 10일 ~ 12월 12일',
			announce: '12월 20일',
			link: 'https://www.applyhome.co.kr/x',
			region: '경기도 파주시'
		});
		expect(by.b).toMatchObject({ period: '12월 10일', link: null });
		expect(by.c.link).toBeNull();
	});
});
