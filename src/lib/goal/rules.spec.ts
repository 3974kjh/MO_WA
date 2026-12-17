import { describe, expect, it } from 'vitest';
import {
	decideMonth,
	EMPTY_RULES,
	parseRules,
	simulateRules,
	type GoalRules,
	type RulesRaw
} from './rules';

const R = (o: Partial<RulesRaw>): RulesRaw => ({ ...EMPTY_RULES, ...o });
const rules = (o: Partial<RulesRaw>): GoalRules => {
	const r = parseRules(R(o));
	if (!r.rules) throw new Error(JSON.stringify(r.errors));
	return r.rules;
};
const TIERS = [
	{ drop: '10', extra: '50' },
	{ drop: '20', extra: '100' }
];
const ctx = { monthly: 1_000_000, price: 100, weight: 0.1, aiShare: 0.1, targetAi: false };

describe('parseRules — 빈 칸은 규칙 없음, 범위 밖은 오류', () => {
	it('전부 비우면 규칙 없음(0으로 채우지 않는다)', () => {
		expect(parseRules(EMPTY_RULES).rules).toEqual({
			refPrice: null,
			tiers: [],
			extraMonthlyCap: null,
			cashBufferTarget: null,
			cashBuffer: null,
			maxWeightPct: null,
			maxAiPct: null
		});
	});
	it('구간은 하락 % 오름차순으로 정렬, 빈 줄 무시', () => {
		const r = rules({ refPrice: '100', tiers: [TIERS[1], { drop: '', extra: '' }, TIERS[0]] });
		expect(r.tiers).toEqual([
			{ dropPct: 10, extraPct: 50 },
			{ dropPct: 20, extraPct: 100 }
		]);
	});
	it('구간이 있는데 기준가가 없으면 오류', () => {
		expect(parseRules(R({ tiers: TIERS })).errors.refPrice).toContain('기준가');
	});
	it('범위 밖·글자·한쪽만 넣은 구간·같은 구간·6개 이상은 오류', () => {
		expect(parseRules(R({ refPrice: '0' })).errors.refPrice).toBeTruthy();
		expect(parseRules(R({ maxWeight: '120' })).errors.maxWeight).toBeTruthy();
		expect(parseRules(R({ maxAi: '0' })).errors.maxAi).toBeTruthy();
		expect(parseRules(R({ extraCap: '-1' })).errors.extraCap).toBeTruthy();
		expect(parseRules(R({ buffer: '1억' })).errors.buffer).toBeTruthy();
		expect(
			parseRules(R({ refPrice: '100', tiers: [{ drop: '10', extra: '' }] })).errors.tier0
		).toBeTruthy();
		expect(
			parseRules(R({ refPrice: '100', tiers: [{ drop: '100', extra: '10' }] })).errors.tier0
		).toBeTruthy();
		// 목록 전체 오류는 tiers(1구간 탓이 아님 — G6 L-3)
		const dup = parseRules(R({ refPrice: '100', tiers: [TIERS[0], TIERS[0]] })).errors;
		expect(dup.tiers).toContain('같은');
		expect(dup.tier0).toBeUndefined();
		expect(
			parseRules(
				R({
					refPrice: '100',
					tiers: Array.from({ length: 6 }, (_, i) => ({ drop: String(i + 1), extra: '10' }))
				})
			).errors.tiers
		).toContain('5개');
		expect(parseRules(R({ refPrice: '1,000', extraCap: '500,000원' })).rules?.extraMonthlyCap).toBe(
			500_000
		);
	});
});

describe('decideMonth — 규칙 표', () => {
	const r = rules({ refPrice: '100', tiers: TIERS });
	it('기준가 이상(올랐거나 같음)이면 추가 0, 기본 매수는 그대로', () => {
		for (const price of [100, 120, 95])
			expect(decideMonth(r, { ...ctx, price })).toMatchObject({
				base: 1_000_000,
				extra: 0,
				tier: null
			});
		expect(decideMonth(r, { ...ctx, price: 120 }).notes).toEqual(['ABOVE_TIERS']);
	});
	it('가장 깊은 구간 하나만: −10%면 50%, −25%면 100%', () => {
		expect(decideMonth(r, { ...ctx, price: 90 })).toMatchObject({ extra: 500_000, tier: 0 });
		expect(decideMonth(r, { ...ctx, price: 75 })).toMatchObject({
			extra: 1_000_000,
			tier: 1,
			total: 2_000_000
		});
	});
	it('규칙이 없거나 현재가를 모르면 추가 0 + 이유', () => {
		expect(decideMonth(rules({}), { ...ctx, price: 50 }).notes).toEqual(['NO_TIERS']);
		expect(decideMonth(r, { ...ctx, price: null }).notes).toEqual(['NO_PRICE']);
	});
	it('월 상한: 넘으면 상한까지, 이미 쓴 만큼 줄어든다', () => {
		const c = rules({ refPrice: '100', tiers: TIERS, extraCap: '300000' });
		expect(decideMonth(c, { ...ctx, price: 75 })).toMatchObject({ extra: 300_000, notes: ['CAP'] });
		expect(decideMonth(c, { ...ctx, price: 75, extraSpent: 300_000 }).extra).toBe(0);
	});
	it('현금 버퍼: 잔액까지만, 목표보다 낮아지면 알림', () => {
		const b = rules({ refPrice: '100', tiers: TIERS, buffer: '400000', bufferTarget: '200000' });
		const d = decideMonth(b, { ...ctx, price: 75 });
		expect(d).toMatchObject({ extra: 400_000, bufferAfter: 0 });
		expect(d.notes).toEqual(['BUFFER_LIMIT', 'BUFFER_LOW']);
		expect(decideMonth(b, { ...ctx, price: 120 })).toMatchObject({
			extra: 0,
			bufferAfter: 400_000
		});
	});
	it('비중 상한 이상이면 추가 매수 중지(기본은 유지), 비중을 모르면 보수적으로 중지', () => {
		const w = rules({ refPrice: '100', tiers: TIERS, maxWeight: '30' });
		expect(decideMonth(w, { ...ctx, price: 75, weight: 0.3 })).toMatchObject({
			extra: 0,
			base: 1_000_000,
			notes: ['WEIGHT_CAP']
		});
		expect(decideMonth(w, { ...ctx, price: 75, weight: 0.29 }).extra).toBe(1_000_000);
		expect(decideMonth(w, { ...ctx, price: 75, weight: null }).notes).toEqual(['WEIGHT_UNKNOWN']);
	});
	it('AI 노출 상한: AI 관련 종목일 때만, 상한 이상이면 중지', () => {
		const a = rules({ refPrice: '100', tiers: TIERS, maxAi: '40' });
		expect(decideMonth(a, { ...ctx, price: 75, targetAi: true, aiShare: 0.45 }).notes).toEqual([
			'AI_CAP'
		]);
		expect(decideMonth(a, { ...ctx, price: 75, targetAi: false, aiShare: 0.45 }).extra).toBe(
			1_000_000
		);
		expect(decideMonth(a, { ...ctx, price: 75, targetAi: true, aiShare: null }).notes).toEqual([
			'AI_UNKNOWN'
		]);
	});
});

describe('simulateRules — 경로 재생', () => {
	const r = rules({ refPrice: '100', tiers: TIERS });
	it('계속 오르면 추가 매수 0회, 기본만', () => {
		const s = simulateRules({ rules: r, monthly: 100, prices: [100, 105, 110, 120, 130] });
		expect(s.extraMonths).toBe(0);
		expect(s.extraTotal).toBe(0);
		expect(s.baseTotal).toBe(500);
	});
	it('떨어지면 구간대로 추가, 수량·평가금액 누적', () => {
		const s = simulateRules({ rules: r, monthly: 100, prices: [100, 90, 80, 100] });
		expect(s.rows.map((x) => x.extra)).toEqual([0, 50, 100, 0]);
		expect(s.extraMonths).toBe(2);
		const units = 100 / 100 + 150 / 90 + 200 / 80 + 100 / 100;
		expect(s.finalValue).toBeCloseTo(units * 100, 9);
	});
	it('버퍼가 바닥나면 추가 매수가 멈춘다', () => {
		const b = rules({ refPrice: '100', tiers: TIERS, buffer: '150' });
		const s = simulateRules({ rules: b, monthly: 100, prices: [80, 80, 80, 80] });
		expect(s.rows.map((x) => x.extra)).toEqual([100, 50, 0, 0]);
		expect(s.rows.at(-1)?.bufferAfter).toBe(0);
	});
	it('비중 상한에 닿으면 그 뒤로 추가 매수 정지', () => {
		const w = rules({ refPrice: '100', tiers: TIERS, maxWeight: '50' });
		const s = simulateRules({
			rules: w,
			monthly: 100,
			prices: [80, 80, 80, 80, 80],
			otherValue: 300
		});
		expect(s.rows.map((x) => x.extra)).toEqual([100, 100, 0, 0, 0]);
		expect(s.stoppedMonths).toBe(3);
	});
});
