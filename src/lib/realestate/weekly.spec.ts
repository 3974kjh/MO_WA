import { describe, expect, it } from 'vitest';
import {
	addDays,
	buildWeekly,
	kstDateOf,
	weeklyIsEmpty,
	type WeeklyComplexInput,
	type WeeklySnapshotInput,
	type WeeklySubInput
} from './weekly';

const TODAY = '2026-12-09';
const cx = (id: string, o: Partial<WeeklyComplexInput> = {}): WeeklyComplexInput => ({
	id,
	name: `단지${id}`,
	sido: '경기도',
	sigungu: '파주시',
	created_at: '2026-11-01T00:00:00Z',
	last_seen_date: TODAY,
	...o
});
const sn = (
	complex_id: string,
	as_of: string,
	med: number | null,
	ask_min: number | null = null
): WeeklySnapshotInput => ({ complex_id, as_of, med_price: med, ask_min });
const build = (
	o: Partial<Parameters<typeof buildWeekly>[0]> & { complexes: WeeklyComplexInput[] }
) => buildWeekly({ today: TODAY, snapshots: [], syncAsOf: TODAY, ...o });

describe('날짜 도우미', () => {
	it('addDays·kstDateOf', () => {
		expect(addDays('2026-12-09', -7)).toBe('2026-12-02');
		expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
		expect(kstDateOf('2026-12-08T16:00:00Z')).toBe('2026-12-09'); // UTC 16시 = KST 다음 날 1시
		expect(kstDateOf(null)).toBeNull();
		expect(kstDateOf('x')).toBeNull();
	});
});

describe('호가·시세 변화', () => {
	it('3일치뿐이어도 7일 안에서 가장 오래된 기록과 비교 · 일수 표기', () => {
		const w = build({
			complexes: [cx('a')],
			snapshots: [
				sn('a', '2026-12-07', 50000, 60000),
				sn('a', '2026-12-08', 50000, 61000),
				sn('a', '2026-12-09', 50000, 63000)
			]
		});
		expect(w.moves).toEqual([
			expect.objectContaining({
				id: 'a',
				kind: 'ask',
				from: 60000,
				to: 63000,
				delta: 3000,
				pct: 5,
				days: 2
			})
		]);
	});
	it('기준은 마지막 기록보다 7일 안(8일 전은 제외) · 마지막 기록이 이번 주가 아니면 제외', () => {
		const w = build({
			complexes: [cx('a'), cx('b')],
			snapshots: [
				sn('a', '2026-12-01', 1, 10000),
				sn('a', '2026-12-02', 1, 20000),
				sn('a', '2026-12-09', 1, 22000),
				sn('b', '2026-11-20', 1, 10000),
				sn('b', '2026-11-25', 1, 12000)
			]
		});
		expect(w.moves.map((m) => [m.id, m.from, m.days])).toEqual([['a', 20000, 7]]);
	});
	it('호가가 한쪽이라도 없으면 실거래 중앙값으로 · 둘 다 없으면 제외 · 변화 0도 제외', () => {
		const w = build({
			complexes: [cx('a'), cx('b'), cx('c')],
			snapshots: [
				sn('a', '2026-12-05', 40000, null),
				sn('a', '2026-12-09', 38000, 50000),
				sn('b', '2026-12-05', null, null),
				sn('b', '2026-12-09', null, null),
				sn('c', '2026-12-05', 30000, 30000),
				sn('c', '2026-12-09', 30000, 30000)
			]
		});
		expect(w.moves).toEqual([
			expect.objectContaining({ id: 'a', kind: 'med', delta: -2000, pct: -5 })
		]);
	});
	it('상위 5곳만, 변화율 큰 순 · 같으면 변화액 · 이름, 나머지는 더보기 수', () => {
		const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
		const snapshots = ids.flatMap((id, i) => [
			sn(id, '2026-12-05', 1, 10000),
			sn(id, '2026-12-09', 1, id === 'g' ? 10000 : 10000 + (i % 2 ? -1 : 1) * (i + 1) * 100)
		]);
		const w = build({ complexes: ids.map((i) => cx(i)), snapshots });
		expect(w.moves).toHaveLength(5);
		expect(w.moves.map((m) => m.id)).toEqual(['f', 'e', 'd', 'c', 'b']);
		expect(w.movesMore).toBe(1);
		const tie = build({
			complexes: [cx('x', { name: '나' }), cx('y', { name: '가' })],
			snapshots: [
				sn('x', '2026-12-05', 1, 100),
				sn('x', '2026-12-09', 1, 110),
				sn('y', '2026-12-05', 1, 100),
				sn('y', '2026-12-09', 1, 90)
			]
		});
		expect(tie.moves.map((m) => m.name)).toEqual(['가', '나']);
	});
	it('정렬은 변화액이 아니라 변화율 기준(싼 단지의 큰 비율이 먼저)', () => {
		const w = build({
			complexes: [cx('big', { name: '가' }), cx('small', { name: '나' })],
			snapshots: [
				sn('big', '2026-12-05', 1, 100000),
				sn('big', '2026-12-09', 1, 105000), // +5,000(+5%)
				sn('small', '2026-12-05', 1, 10000),
				sn('small', '2026-12-09', 1, 11000) // +1,000(+10%)
			]
		});
		expect(w.moves.map((m) => m.id)).toEqual(['small', 'big']);
	});
	it('없어진 단지·목록에 없는 단지의 기록은 제외 · 다시 나타난 단지는 포함', () => {
		const snaps = [
			sn('g', '2026-12-05', 1, 100),
			sn('g', '2026-12-09', 1, 200),
			sn('zz', '2026-12-05', 1, 1),
			sn('zz', '2026-12-09', 1, 2)
		];
		const gone = build({
			complexes: [cx('g', { last_seen_date: '2026-12-03' })],
			snapshots: snaps
		});
		expect(gone.moves).toEqual([]);
		const back = build({ complexes: [cx('g', { last_seen_date: TODAY })], snapshots: snaps });
		expect(back.moves.map((m) => m.id)).toEqual(['g']);
	});
	it('금액 단위는 만 원 정수 그대로 · 퍼센트는 반올림 전 값(L-1: 아주 작은 변화도 부호가 살아 있음)', () => {
		const w = build({
			complexes: [cx('a'), cx('t')],
			snapshots: [
				sn('a', '2026-12-05', 1, 30000),
				sn('a', '2026-12-09', 1, 30100),
				sn('t', '2026-12-05', 1, 150000),
				sn('t', '2026-12-09', 1, 150050)
			]
		});
		const byId = Object.fromEntries(w.moves.map((m) => [m.id, m]));
		expect(byId.a!.delta).toBe(100);
		expect(byId.a!.pct).toBeCloseTo(0.3333, 3);
		expect(byId.t!.delta).toBe(50);
		expect(byId.t!.pct).toBeGreaterThan(0);
		expect(byId.t!.pct).toBeLessThan(0.05);
	});
	it('기준 행에 값이 없으면 창 안에서 값이 있는 가장 오래된 행을 쓴다(Nit-2)', () => {
		const w = build({
			complexes: [cx('a'), cx('m')],
			snapshots: [
				sn('a', '2026-12-03', null, null),
				sn('a', '2026-12-05', null, 60000),
				sn('a', '2026-12-09', null, 63000),
				sn('m', '2026-12-03', null, null),
				sn('m', '2026-12-04', 40000, null),
				sn('m', '2026-12-09', 41000, 70000)
			]
		});
		const byId = Object.fromEntries(w.moves.map((m) => [m.id, m]));
		expect(byId.a).toMatchObject({ kind: 'ask', from: 60000, to: 63000, days: 4 });
		expect(byId.m).toMatchObject({ kind: 'med', from: 40000, to: 41000, days: 5 });
	});
	it('같은 폭이면 이름 코드 순(로캘 비교 대신 단순 문자열 비교, Nit-4)', () => {
		const w = build({
			complexes: [cx('x', { name: 'a단지' }), cx('y', { name: 'B단지' })],
			snapshots: [
				sn('x', '2026-12-05', 1, 10000),
				sn('x', '2026-12-09', 1, 10100),
				sn('y', '2026-12-05', 1, 10000),
				sn('y', '2026-12-09', 1, 10100)
			]
		});
		expect(w.moves.map((m) => m.name)).toEqual(['B단지', 'a단지']);
	});
	it('새로 잡힌 단지는 변화 묶음에 다시 나오지 않는다(중복 없음)', () => {
		const w = build({
			complexes: [cx('old'), cx('new', { created_at: '2026-12-08T00:00:00Z' })],
			snapshots: [
				sn('old', '2026-12-05', 1, 100),
				sn('old', '2026-12-09', 1, 110),
				sn('new', '2026-12-08', 1, 100),
				sn('new', '2026-12-09', 1, 200)
			]
		});
		expect(w.added.map((c) => c.id)).toEqual(['new']);
		expect(w.moves.map((m) => m.id)).toEqual(['old']);
	});
});

describe('새로 잡힌 단지', () => {
	it('7일 안에 만들어진 단지만(KST 날짜), 기준(그 전 단지)이 있을 때', () => {
		const w = build({
			complexes: [
				cx('old'),
				cx('n1', { created_at: '2026-12-08T16:00:00Z' }), // KST 12/9
				cx('n2', { created_at: '2026-12-03T00:00:00Z' }), // KST 12/3 = 7일 창 첫날(포함)
				cx('n3', { created_at: '2026-12-02T00:00:00Z' }) // 12/2 = 8일째(제외, Nit-1)
			]
		});
		expect(w.added.map((c) => c.id)).toEqual(['n1', 'n2']);
	});
	it('첫 적재(그 전 단지가 하나도 없음)면 아무것도 새로 잡히지 않은 것으로(비움)', () => {
		const w = build({
			complexes: [
				cx('a', { created_at: '2026-12-08T00:00:00Z' }),
				cx('b', { created_at: '2026-12-09T00:00:00Z' })
			]
		});
		expect(w.added).toEqual([]);
	});
	it('만든 시각을 모르면(옛 응답) 새 단지로 세지 않고, 3곳 넘으면 더보기', () => {
		const w = build({
			complexes: [
				cx('old'),
				cx('u', { created_at: null }),
				...['a', 'b', 'c', 'd', 'e'].map((i) => cx(i, { created_at: '2026-12-08T00:00:00Z' }))
			]
		});
		expect(w.added).toHaveLength(3);
		expect(w.addedMore).toBe(2);
	});
});

describe('사라진 매물', () => {
	it('없어짐 판정(isGone)이면서 마지막으로 본 날이 7일 안', () => {
		const w = build({
			complexes: [
				cx('ok'),
				cx('g1', { last_seen_date: '2026-12-05' }),
				cx('g2', { last_seen_date: '2026-12-03' }),
				cx('old', { last_seen_date: '2026-12-02' }),
				cx('nul', { last_seen_date: null })
			]
		});
		expect(w.gone.map((c) => [c.id, c.note])).toEqual([
			['g1', '12월 5일까지 확인'],
			['g2', '12월 3일까지 확인']
		]);
	});
	it('완료 기록이 없으면(syncAsOf null) 없어진 것이 없다', () => {
		const w = build({ syncAsOf: null, complexes: [cx('g', { last_seen_date: '2026-12-05' })] });
		expect(w.gone).toEqual([]);
	});
});

describe('곧 시작하는 청약', () => {
	const sub = (id: string, apply_start: string | null, last?: string | null): WeeklySubInput => ({
		id,
		name: `공고${id}`,
		sido: '서울',
		sigungu: null,
		apply_start,
		last_seen_date: last ?? TODAY
	});
	it('오늘~7일 뒤 · 시작일 빠른 순 · D-n/오늘 · 없어진 공고 제외', () => {
		const w = build({
			complexes: [],
			subs: [
				sub('late', '2026-12-16'),
				sub('today', '2026-12-09'),
				sub('far', '2026-12-17'),
				sub('past', '2026-12-08'),
				sub('gone', '2026-12-12', '2026-12-01'),
				sub('none', null),
				sub('mid', '2026-12-12')
			],
			subsSyncAsOf: TODAY
		});
		expect(w.subs.map((s) => [s.id, s.whenText, s.startText])).toEqual([
			['today', '오늘', '12월 9일'],
			['mid', 'D-3', '12월 12일'],
			['late', 'D-7', '12월 16일']
		]);
		expect(w.subs[0]!.region).toBe('서울');
		expect(w.subsMore).toBe(0); // 8일 뒤(far)는 세지도 않는다
	});
	it('3건 넘으면 더보기 수 · 청약 읽기를 못 하면(subs 없음) 빈 묶음', () => {
		const many = build({
			complexes: [],
			subs: ['a', 'b', 'c', 'd'].map((i) => sub(i, '2026-12-10')),
			subsSyncAsOf: TODAY
		});
		expect([many.subs.length, many.subsMore]).toEqual([3, 1]);
		expect(build({ complexes: [] }).subs).toEqual([]);
	});
});

describe('비었는지', () => {
	it('모든 묶음이 비면 true · 하나라도 있으면 false · null도 true', () => {
		expect(weeklyIsEmpty(null)).toBe(true);
		expect(weeklyIsEmpty(build({ complexes: [cx('a')] }))).toBe(true);
		expect(weeklyIsEmpty(build({ complexes: [cx('a', { last_seen_date: '2026-12-05' })] }))).toBe(
			false
		);
	});
});
