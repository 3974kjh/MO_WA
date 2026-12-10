import { describe, expect, it } from 'vitest';
import { buildCandidates, buildHhBudget } from './budgetData';
import {
	readCanIds,
	readCanState,
	canAgeLabel,
	CAN_STORAGE_KEY,
	CAN_MAX_AGE_DAYS
} from './budgetFlag';
import type { ComplexRow, SnapshotRow } from '$lib/maps/points';

describe('B6 가계 요약 만들기', () => {
	const settings = {
		include_stocks: true,
		surplus_save_pct: 50
	} as never;
	it('가계에 아무 것도 없으면 0원 요약(오류 아님)', () => {
		const s = buildHhBudget({ accounts: [], flows: [], balances: [], settings }, null, '2026-12');
		expect(s).toMatchObject({
			month: '2026-12',
			netKrw: 0,
			homeKrw: 0,
			stockKrw: null,
			stockDefaultOn: true,
			savingKrw: 0,
			surplusPct: 50
		});
	});
	it('주식 평가금액이 0 이하이면 null', () => {
		expect(
			buildHhBudget({ accounts: [], flows: [], balances: [], settings }, 0, '2026-12').stockKrw
		).toBeNull();
		expect(
			buildHhBudget({ accounts: [], flows: [], balances: [], settings }, 5, '2026-12').stockKrw
		).toBe(5);
	});
});

const ROW = (o: Partial<ComplexRow>): ComplexRow =>
	({
		id: 'a',
		name: '가단지',
		sido: '경기도',
		sigungu: '파주시',
		address: null,
		lat: null,
		lng: null,
		households: 700,
		built_year: null,
		main_type: null,
		total_score: null,
		rating: null,
		is_target: true,
		created_at: '2026-01-01T00:00:00Z',
		last_seen_date: '2026-12-02',
		roles: null,
		...o
	}) as ComplexRow;
const SNAP = (o: Partial<SnapshotRow>): SnapshotRow =>
	({
		complex_id: 'a',
		as_of: '2026-12-01',
		med_price: 45000,
		ask_min: 47000,
		ask_max: 52000,
		...o
	}) as SnapshotRow;

describe('B6 후보 단지 만들기', () => {
	it('실거래 중앙값과 호가 하단(만 원)을 같이 준다', () => {
		const r = buildCandidates([ROW({})], [SNAP({})], '2026-12-02');
		expect(r.items).toHaveLength(1);
		expect(r.items[0]).toMatchObject({
			id: 'a',
			name: '가단지',
			households: 700,
			medMan: 45000,
			askMan: 47000
		});
		expect(r.items[0].region).toContain('경기');
		expect(r.priceAsOf).toBe('2026-12-01');
	});
	it('스냅샷이 없으면 가격 없음(null)', () => {
		const r = buildCandidates([ROW({})], [], null);
		expect(r.items[0]).toMatchObject({ medMan: null, askMan: null });
	});
	it('호가가 정수 만 원이 아니거나 0 이하면 null', () => {
		for (const v of [0, -5, 1.5, null]) {
			const r = buildCandidates([ROW({})], [SNAP({ ask_min: v as never })], null);
			expect(r.items[0].askMan).toBeNull();
		}
	});
});

describe('B6 관심 단지 카드의 가능 표시 읽기', () => {
	const store = (v: unknown) => ({
		getItem: (k: string) => (k === CAN_STORAGE_KEY ? JSON.stringify(v) : null)
	});
	const now = Date.UTC(2026, 11, 10);
	it('7일 안의 id만 읽는다', () => {
		expect([...readCanIds(store({ at: now - 1000, ids: ['a', 'b', 3] }), now)]).toEqual(['a', 'b']);
	});
	it('7일이 지났거나 미래 시각·깨진 값·저장소 없음이면 빈 집합', () => {
		const day = 86_400_000;
		expect(
			readCanIds(store({ at: now - (CAN_MAX_AGE_DAYS + 1) * day, ids: ['a'] }), now).size
		).toBe(0);
		expect(readCanIds(store({ at: now + 10 * day, ids: ['a'] }), now).size).toBe(0);
		expect(readCanIds(store({ at: 'x', ids: ['a'] }), now).size).toBe(0);
		expect(readCanIds({ getItem: () => '{bad' }, now).size).toBe(0);
		expect(readCanIds(null, now).size).toBe(0);
		expect(
			readCanIds(
				{
					getItem: () => {
						throw new Error('x');
					}
				},
				now
			).size
		).toBe(0);
	});
});

describe('B6 Nit(B7): 가능 표시의 계산 시점', () => {
	it('계산 시각을 함께 돌려주고, 날짜 차이를 사람 말로 적는다', () => {
		const now = new Date(2026, 11, 10, 9, 0).getTime();
		const at = new Date(2026, 11, 8, 23, 0).getTime();
		const st = readCanState({ getItem: () => JSON.stringify({ at, ids: ['a'] }) }, now);
		expect(st.at).toBe(at);
		expect([...st.ids]).toEqual(['a']);
		expect(canAgeLabel(at, now)).toBe('2일 전 예산 탭 계산');
		expect(canAgeLabel(new Date(2026, 11, 10, 0, 5).getTime(), now)).toBe('오늘 예산 탭 계산');
		expect(canAgeLabel(null, now)).toBe('');
		expect(readCanState(null, now).at).toBeNull();
	});
});
