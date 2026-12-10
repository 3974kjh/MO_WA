import { describe, expect, it } from 'vitest';
import {
	canAgeLabel,
	canNow,
	deriveCanIds,
	packCanInputs,
	readCanState,
	unpackCanInputs,
	type CanInputs
} from './budgetFlag';
import { judge, canInputsOf, evaluateCandidates, type Params } from './budget';

const IN: CanInputs = {
	own: 30000,
	mode: 'ltv',
	ltv: 0.5,
	loanFixed: 0,
	payCap: Infinity,
	cost: 0.02,
	basis: 'med'
};

/** 결정적 난수(재현 가능) */
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}

describe('B10 canNow — 예산 탭 판정(judge)과 같은 답', () => {
	it('임의의 입력 3000개에서 judge()의 now와 항상 일치한다(경계 포함)', () => {
		const r = rng(20261210);
		for (let i = 0; i < 3000; i++) {
			const p: Params = {
				own: Math.round(r() * 80000),
				saving: r() < 0.3 ? 0 : Math.round(r() * 500),
				mode: r() < 0.5 ? 'ltv' : 'amount',
				ltv: Math.round(r() * 100) / 100,
				loanFixed: Math.round(r() * 60000),
				ratePct: null,
				years: null,
				payCap: r() < 0.4 ? Infinity : Math.round(r() * 50000),
				cost: Math.round(r() * 60) / 1000,
				basis: r() < 0.5 ? 'med' : 'ask'
			} as Params;
			const price = r() < 0.05 ? null : Math.round(r() * 150000);
			expect(canNow(price, canInputsOf(p)), JSON.stringify({ p, price })).toBe(
				judge(price, p).kind === 'now'
			);
		}
	});

	it('가격이 없거나 0 이하면 가능이 아니다', () => {
		expect(canNow(null, IN)).toBe(false);
		expect(canNow(undefined, IN)).toBe(false);
		expect(canNow(0, IN)).toBe(false);
		expect(canNow(-5, IN)).toBe(false);
	});

	it('경계: 필요한 자기자금이 정확히 자기자금과 같으면 가능, 1만 원 더 비싸면 아니오', () => {
		// 가격 P: P*1.02 − 0.5P = 0.52P = 30000 → P = 57692.3… 이므로 정수 경계로 own를 맞춘다
		const p = { ...IN, own: 52000, cost: 0.02 }; // 0.52 × 100000 = 52000
		expect(canNow(100000, p)).toBe(true);
		expect(canNow(100001, p)).toBe(false);
	});
});

describe('B10 deriveCanIds — 지금 가격으로 가른다', () => {
	const items = [
		{ id: 'a', medPrice: 50000, askPrice: 70000 },
		{ id: 'b', medPrice: 90000, askPrice: 95000 },
		{ id: 'c', medPrice: null, askPrice: null },
		{ id: 'd', medPrice: 10000, gone: true }
	];
	it('중위가 기준이면 중위가로, 없어진 매물·가격 없음은 뺀다', () => {
		expect([...deriveCanIds(items, IN)]).toEqual(['a']);
	});
	it('호가 하단 기준이면 호가로 가른다', () => {
		expect([...deriveCanIds(items, { ...IN, basis: 'ask' })]).toEqual([]);
		expect([...deriveCanIds(items, { ...IN, basis: 'ask', own: 40000 })]).toEqual(['a']);
	});
	it('같은 입력에서 가격이 내리면 가능이 된다', () => {
		const before = deriveCanIds([{ id: 'x', medPrice: 70000 }], IN);
		const after = deriveCanIds([{ id: 'x', medPrice: 55000 }], IN);
		expect(before.has('x')).toBe(false);
		expect(after.has('x')).toBe(true);
	});
	it('예산 탭의 후보 판정(evaluateCandidates)과 같은 단지가 가능으로 나온다', () => {
		const p = { ...IN, saving: 100, ratePct: null, years: null } as Params;
		const cands = items
			.filter((i) => !i.gone)
			.map((i) => ({
				id: i.id,
				name: i.id,
				region: '서울',
				households: 1000,
				medMan: i.medPrice,
				askMan: i.askPrice ?? null,
				priceAsOf: null
			}));
		const tab = evaluateCandidates(cands, p, { regions: '', maxPriceMan: '', minHouseholds: '' })
			.filter((v) => v.status.kind === 'now')
			.map((v) => v.c.id);
		expect([...deriveCanIds(items, canInputsOf(p))].sort()).toEqual(tab.sort());
	});
});

describe('B10 저장·읽기', () => {
	it('저장한 입력을 그대로 되읽고, payCap 무한대는 null로 오간다', () => {
		const packed = JSON.parse(JSON.stringify(packCanInputs(IN)));
		expect(packed.payCap).toBeNull();
		expect(unpackCanInputs(packed)).toEqual(IN);
		const capped = { ...IN, payCap: 20000 };
		expect(unpackCanInputs(JSON.parse(JSON.stringify(packCanInputs(capped))))).toEqual(capped);
	});
	it('틀린 값이 하나라도 있으면 null(옛 id 목록으로 돌아감)', () => {
		const ok = JSON.parse(JSON.stringify(packCanInputs(IN)));
		expect(unpackCanInputs(null)).toBeNull();
		expect(unpackCanInputs('x')).toBeNull();
		expect(unpackCanInputs({ ...ok, own: -1 })).toBeNull();
		expect(unpackCanInputs({ ...ok, own: 'a' })).toBeNull();
		expect(unpackCanInputs({ ...ok, ltv: 1.5 })).toBeNull();
		expect(unpackCanInputs({ ...ok, mode: 'x' })).toBeNull();
		expect(unpackCanInputs({ ...ok, basis: 'x' })).toBeNull();
		expect(unpackCanInputs({ ...ok, payCap: undefined })).toBeNull();
		expect(unpackCanInputs({ ...ok, cost: NaN })).toBeNull();
	});
	it('readCanState: 입력이 있으면 함께 돌려주고, 없거나 깨졌으면 inputs는 null', () => {
		const now = new Date(2026, 11, 10, 9, 0).getTime();
		const at = now - 3600_000;
		const withP = readCanState(
			{ getItem: () => JSON.stringify({ at, ids: ['a'], p: packCanInputs(IN) }) },
			now
		);
		expect(withP.inputs).toEqual(IN);
		expect([...withP.ids]).toEqual(['a']);
		expect(
			readCanState({ getItem: () => JSON.stringify({ at, ids: ['a'] }) }, now).inputs
		).toBeNull();
		expect(
			readCanState({ getItem: () => JSON.stringify({ at, ids: ['a'], p: { own: 1 } }) }, now).inputs
		).toBeNull();
		expect(
			readCanState({ getItem: () => JSON.stringify({ at, ids: [], p: null }) }, now).inputs
		).toBeNull();
	});
	it('B10 F10: 계산 시각이 미래(1시간 넘게)면 쓰지 않고, 1시간 안의 시계 어긋남은 허용한다', () => {
		const now = 1_800_000_000_000;
		const at = (t: number) => ({
			getItem: () => JSON.stringify({ at: t, ids: ['a'] })
		});
		expect(readCanState(at(now + 3_600_001), now).at).toBeNull();
		expect(readCanState(at(now + 3_600_001), now).ids.size).toBe(0);
		expect(readCanState(at(now + 3_600_000), now).at).toBe(now + 3_600_000);
		expect(readCanState(at(now), now).ids.has('a')).toBe(true);
	});
	it('7일이 지난 값은 입력도 쓰지 않는다', () => {
		const now = new Date(2026, 11, 20, 9, 0).getTime();
		const at = now - 8 * 86_400_000;
		const st = readCanState(
			{ getItem: () => JSON.stringify({ at, ids: ['a'], p: packCanInputs(IN) }) },
			now
		);
		expect(st.inputs).toBeNull();
		expect(st.at).toBeNull();
	});
	it('라벨: 입력으로 다시 가른 표시는 "예산 입력 기준", 옛 방식은 "예산 탭 계산"', () => {
		const now = new Date(2026, 11, 10, 9, 0).getTime();
		const at = new Date(2026, 11, 8, 23, 0).getTime();
		expect(canAgeLabel(at, now, true)).toBe('2일 전 예산 입력 기준');
		expect(canAgeLabel(new Date(2026, 11, 10, 0, 5).getTime(), now, true)).toBe(
			'오늘 예산 입력 기준'
		);
		expect(canAgeLabel(at, now)).toBe('2일 전 예산 탭 계산');
		expect(canAgeLabel(null, now, true)).toBe('');
	});
});

describe('B10 비용(10ms CPU 한도 근처에도 안 가게)', () => {
	it('단지 5,000곳을 가르는 데 넉넉히 50ms 안(실제 관심 단지는 수십 곳)', () => {
		const many = Array.from({ length: 5000 }, (_, i) => ({
			id: `id-${i}`,
			medPrice: 20000 + (i % 100) * 1000,
			askPrice: 25000 + (i % 100) * 1000
		}));
		const t0 = performance.now();
		const ids = deriveCanIds(many, IN);
		const ms = performance.now() - t0;
		expect(ids.size).toBeGreaterThan(0);
		expect(ms).toBeLessThan(50);
	});
});
