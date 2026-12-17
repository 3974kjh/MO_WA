import { describe, expect, it } from 'vitest';
import { compareDrop, findDrawdowns } from './dropCompare';
import type { GoalRules } from './rules';

const L = [100, 90, 80, 70, 80, 100, 110];
const noRules = null;

describe('findDrawdowns', () => {
	it('고점→바닥→회복을 찾고 깊이 15% 미만은 뺀다', () => {
		const eps = findDrawdowns([100, 95, 100, ...L.slice(1)], '2020-01');
		expect(eps).toHaveLength(1);
		expect(eps[0]).toMatchObject({
			peakIndex: 2,
			troughIndex: 5,
			recoveryIndex: 7,
			depthPct: 30,
			peakMonth: '2020-03',
			troughMonth: '2020-06',
			recoveryMonth: '2020-08'
		});
	});
	it('회복 전이면 진행 중(recovery null), 빈 달은 메우지 않고 구간을 나눈다', () => {
		const eps = findDrawdowns([100, 70, null, 60, 50], '2021-01', 15);
		// [100, 70] 구간: 30% 진행 중 / [60, 50] 구간: 16.7% 진행 중
		expect(
			eps.map((e) => [e.peakIndex, e.troughIndex, e.recoveryIndex, e.runEnd, e.depthPct])
		).toEqual([
			[0, 1, null, 1, 30],
			[3, 4, null, 4, 16.7]
		]);
		expect(findDrawdowns([null, null], '2021-01')).toEqual([]);
		expect(
			findDrawdowns([100, 0, 50], '2021-01').every((e) => e.peakIndex !== 0 || e.runEnd === 0)
		).toBe(true);
	});
});

describe('compareDrop', () => {
	const ep = findDrawdowns(L, '2020-01')[0];
	it('적립 없음: 규칙대로 보유 110, 20%에 판 뒤 고점 회복 때 다시 산 길 88(시작 100)', () => {
		const r = compareDrop({
			levels: L,
			firstMonth: '2020-01',
			episode: ep,
			triggerPct: 20,
			monthlyRatio: 0,
			rules: noRules,
			extraCapRatio: null
		});
		expect(r.months).toEqual([
			'2020-01',
			'2020-02',
			'2020-03',
			'2020-04',
			'2020-05',
			'2020-06',
			'2020-07'
		]);
		expect(r.hold).toEqual([100, 90, 80, 70, 80, 100, 110]);
		expect(r.sell).toEqual([100, 90, 80, 80, 80, 80, 88]);
		expect(r.sellMonth).toBe('2020-03');
		expect(r.reentryMonth).toBe('2020-06');
		expect(r.final).toEqual({ hold: 110, sell: 88, principal: 100 });
	});
	it('적립·구간 추가 매수: 두 길에 같은 돈이 들어가고(원금 같음), 판 길은 그 돈도 현금', () => {
		const rules: GoalRules = {
			refPrice: 1,
			tiers: [{ dropPct: 25, extraPct: 100 }],
			extraMonthlyCap: null,
			cashBufferTarget: null,
			cashBuffer: null,
			maxWeightPct: null,
			maxAiPct: null
		};
		const r = compareDrop({
			levels: L,
			firstMonth: '2020-01',
			episode: ep,
			triggerPct: 20,
			monthlyRatio: 0.1,
			rules,
			extraCapRatio: null
		});
		// 원금: 100 + 10×6 + 추가(70인 달 하락 30% ≥ 25% → +10) = 170
		expect(r.final.principal).toBe(170);
		expect(r.principal.at(-1)).toBe(r.final.principal);
		expect(r.final.hold).toBeGreaterThan(r.final.sell);
		// 상한 5(시작 대비 5%)면 추가는 5만
		const capped = compareDrop({
			levels: L,
			firstMonth: '2020-01',
			episode: ep,
			triggerPct: 20,
			monthlyRatio: 0.1,
			rules,
			extraCapRatio: 0.05
		});
		expect(capped.final.principal).toBe(165);
	});
	it('회복이 없으면 판 길은 끝까지 현금(재진입 없음), 창은 구간 끝까지', () => {
		const lv = [100, 80, 60, 70];
		const e = findDrawdowns(lv, '2022-01')[0];
		const r = compareDrop({
			levels: lv,
			firstMonth: '2022-01',
			episode: e,
			triggerPct: 15,
			monthlyRatio: 0,
			rules: null,
			extraCapRatio: null
		});
		expect(r.reentryMonth).toBeNull();
		expect(r.sell).toEqual([100, 80, 80, 80]);
		expect(r.hold).toEqual([100, 80, 60, 70]);
	});
	it('하락이 기준에 못 닿으면 팔지 않아 두 길이 같다', () => {
		const r = compareDrop({
			levels: L,
			firstMonth: '2020-01',
			episode: ep,
			triggerPct: 40,
			monthlyRatio: 0,
			rules: null,
			extraCapRatio: null
		});
		expect(r.sellMonth).toBeNull();
		expect(r.sell).toEqual(r.hold);
	});
});
