import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMPTY_FORM } from './form';
import { EMPTY_RULES } from './rules';
import { checkPlanDraft, draftFromColumns } from './savedPlan';
import { noisy, ready, synthSeries } from './sim/testSeries';
import { buildGoalView } from './view';
import { parseDraft } from '$lib/server/goal/planSchema';
import {
	computeWeightAdjustment,
	DEFAULT_WEIGHT_REGISTRY,
	EMPTY_WEIGHT_CONFIG,
	FACTOR_IDS,
	fxInputFromLevels,
	isDefaultWeightConfig,
	normalizeWeightConfig,
	type WeightRegistry
} from './weights';
import { parseWeightRegistry } from './weightRegistry';

const v1Json = JSON.parse(
	readFileSync(new URL('../../../static/data/weights/v1.json', import.meta.url), 'utf8')
);

describe('static/data/weights/v1.json (D4 검증 레지스트리)', () => {
	it('7개 항목(종목 3 + 경제 4)이 모두 미검증(verified=false, defaultWeight=0)이고 조작된 지표가 없다', () => {
		const reg = parseWeightRegistry(v1Json);
		expect(reg.version).toBe('v1');
		expect(reg.factors.map((f) => f.id)).toEqual([...FACTOR_IDS]);
		expect(reg.factors.filter((f) => f.group === 'stock')).toHaveLength(3);
		expect(reg.factors.filter((f) => f.group === 'macro')).toHaveLength(4);
		for (const f of reg.factors) {
			expect(f.verified).toBe(false);
			expect(f.status).toBe('unverified');
			expect(f.defaultWeight).toBe(0);
			expect(f.brierImprovementPct).toBeNull();
			expect(f.independentWindows).toBeLessThan(8);
			expect(f.signConsistent).toBeNull();
		}
	});
	it('깨진 JSON이어도 기본 레지스트리(전부 미검증·0)로 안전하게 떨어진다', () => {
		expect(parseWeightRegistry(null)).toEqual(DEFAULT_WEIGHT_REGISTRY);
		expect(parseWeightRegistry({ version: 'v1', factors: 'bad' })).toEqual(DEFAULT_WEIGHT_REGISTRY);
	});
});

describe('computeWeightAdjustment — 4대 불변식', () => {
	it('불변식 1: 모든 가중치가 0(기본 미검증)이면 조정 후 수익률·변동성이 기준과 비트 단위로 같다', () => {
		const baseR = 0.07123456789;
		const baseV = 0.163456789;
		const r = computeWeightAdjustment({
			baseReturn: baseR,
			baseVolatility: baseV,
			registry: parseWeightRegistry(v1Json),
			config: EMPTY_WEIGHT_CONFIG,
			inputs: {
				fx: { signal: 0.8, display: '12개월 +12.0%' },
				rate: { signal: -0.5, display: '4.2%' }
			}
		});
		expect(r.active).toBe(false);
		expect(r.hasUserOverride).toBe(false);
		expect(r.totalReturnPp).toBe(0);
		expect(r.totalVolPp).toBe(0);
		expect(Object.is(r.adjustedReturn, baseR)).toBe(true);
		expect(Object.is(r.adjustedVolatility, baseV)).toBe(true);
		expect(r.contributions.every((c) => c.returnPp === 0 && c.volPp === 0)).toBe(true);
	});

	it('불변식 2: 항목별 기여도 합 === (조정 후 기대수익률 - 조정 전 기대수익률) × 100', () => {
		const baseR = 0.08;
		const baseV = 0.18;
		const r = computeWeightAdjustment({
			baseReturn: baseR,
			baseVolatility: baseV,
			config: {
				valuationMode: 'conservative',
				overrides: {
					fx: { retPp: 1.5, volPp: 0.5 },
					rate: { retPp: -2.0, volPp: 1.0 },
					vix: { retPp: -0.5, volPp: 2.0 }
				}
			},
			inputs: {
				valuation: { signal: 0.6, display: 'PER 28' },
				fx: { signal: 0.5, display: '+7.5%' },
				rate: { signal: 0.4, display: '4.5%' },
				vix: { signal: 0.5, display: '22' }
			}
		});
		const sumRet = r.contributions.reduce((s, c) => s + c.returnPp, 0);
		const sumVol = r.contributions.reduce((s, c) => s + c.volPp, 0);
		expect(Math.abs(sumRet - r.totalReturnPp)).toBeLessThan(1e-9);
		expect(Math.abs(sumVol - r.totalVolPp)).toBeLessThan(1e-9);
		expect(Math.abs((r.adjustedReturn! - baseR) * 100 - sumRet)).toBeLessThan(1e-9);
		expect(Math.abs((r.adjustedVolatility! - baseV) * 100 - sumVol)).toBeLessThan(1e-9);
		expect(r.active).toBe(true);
		expect(r.hasUserOverride).toBe(true);
	});

	it('불변식 3: 미검증 항목은 레지스트리에 defaultWeight가 들어있어도 자동 적용되지 않는다', () => {
		const badReg: WeightRegistry = {
			...DEFAULT_WEIGHT_REGISTRY,
			factors: DEFAULT_WEIGHT_REGISTRY.factors.map((f) =>
				f.id === 'rate' ? { ...f, verified: false, status: 'unverified', defaultWeight: 3.5 } : f
			)
		};
		const r = computeWeightAdjustment({
			baseReturn: 0.07,
			baseVolatility: 0.15,
			registry: badReg,
			config: EMPTY_WEIGHT_CONFIG,
			inputs: { rate: { signal: 1, display: '5%' } }
		});
		expect(r.active).toBe(false);
		expect(r.totalReturnPp).toBe(0);
		expect(Object.is(r.adjustedReturn, 0.07)).toBe(true);
	});

	it('불변식 4: 지표 입력이 null/없음이면 가중치를 설정해도 기여도는 0이고 "데이터 없음"을 표시한다', () => {
		const r = computeWeightAdjustment({
			baseReturn: 0.07,
			baseVolatility: 0.15,
			config: {
				valuationMode: 'custom',
				overrides: {
					valuation: { retPp: -2.0 },
					earnings_rev: { retPp: 3.0, volPp: 1.0 }
				}
			},
			inputs: { valuation: null }
		});
		expect(r.active).toBe(false);
		expect(r.totalReturnPp).toBe(0);
		expect(Object.is(r.adjustedReturn, 0.07)).toBe(true);
		const val = r.contributions.find((c) => c.id === 'valuation')!;
		expect(val.hasData).toBe(false);
		expect(val.dataDisplay).toBe('데이터 없음');
		expect(val.returnPp).toBe(0);
		expect(val.userAdjusted).toBe(true);
	});

	it('normalizeWeightConfig: 범위 클램프(±5%p), 0·모르는 키 제거, isDefaultWeightConfig', () => {
		const c = normalizeWeightConfig({
			valuationMode: 'custom',
			overrides: {
				fx: { retPp: 10, volPp: 0 },
				rate: { retPp: -99 },
				unknown: { retPp: 1 }
			}
		});
		expect(c).toEqual({
			valuationMode: 'custom',
			overrides: { fx: { retPp: 5 }, rate: { retPp: -5 } }
		});
		expect(isDefaultWeightConfig(c)).toBe(false);
		expect(
			isDefaultWeightConfig(
				normalizeWeightConfig({ valuationMode: 'off', overrides: { fx: { retPp: 0 } } })
			)
		).toBe(true);
	});

	it('fxInputFromLevels: 실제 12개월 변화만 신호로 계산, 빈 달·짧은 배열은 null', () => {
		expect(fxInputFromLevels([1300, 1350], '2026-11')).toBeNull();
		const lv: (number | null)[] = Array.from({ length: 13 }, (_, i) =>
			i === 0 ? 1300 : i === 12 ? 1397.5 : 1320
		);
		const inp = fxInputFromLevels(lv, '2026-11');
		expect(inp).toEqual({ signal: 0.5, display: '12개월 +7.5%', asOf: '2026-11' });
		lv[12] = null;
		expect(fxInputFromLevels(lv, '2026-11')).toBeNull();
	});
});

describe('G9 통합: buildGoalView(G8 동일성) + assumptions 저장·zod 검증', () => {
	const raw = {
		...EMPTY_FORM,
		assetClass: 'domestic_stock' as const,
		targetDate: '2030-12-31',
		targetValue: '100000000',
		start: '10000000',
		monthly: '1000000',
		expectedRatePct: '7',
		volatilityPct: '15'
	};
	const series = ready([
		synthSeries({ key: 'IDX:KOSPI', n: 400, ret: noisy(7, 0.006, 0.04), last: '2026-11' })
	]);

	it('가중치 전부 0(기본)이면 buildGoalView와 historyRequest가 G8과 비트 단위로 같다', () => {
		const a = buildGoalView({ raw, today: '2026-12-18', holdings: [], series });
		const b = buildGoalView({
			raw,
			today: '2026-12-18',
			holdings: [],
			series,
			weights: EMPTY_WEIGHT_CONFIG,
			registry: parseWeightRegistry(v1Json)
		} as Parameters<typeof buildGoalView>[0]);
		expect(b.historyRequest?.key).toBe(a.historyRequest?.key);
		expect(b.historyRequest?.target.r).toEqual(a.historyRequest?.target.r);
		expect(b.kpi).toEqual(a.kpi);
		expect(b.strategies).toEqual(a.strategies);
		expect(b.fan).toEqual(a.fan);
	});

	it('사용자 가중치 + 지표 입력이 있으면 기대수익률·historyRequest에 반영된다', () => {
		const base = buildGoalView({ raw, today: '2026-12-18', holdings: [], series });
		const adj = buildGoalView({
			raw,
			today: '2026-12-18',
			holdings: [],
			series,
			weights: { valuationMode: 'off', overrides: { rate: { retPp: 2.0, volPp: 1.0 } } },
			factorInputs: { rate: { signal: 0.5, display: '4.5%' } }
		});
		expect(adj.weights.active).toBe(true);
		expect(adj.weights.totalReturnPp).toBe(1);
		expect(adj.weights.totalVolPp).toBe(0.5);
		expect(adj.historyRequest?.key).toContain('w:1.00/0.50');
		expect(adj.historyRequest?.target.r[0]).not.toBe(base.historyRequest?.target.r[0]);
	});

	it('assumptions JSONB 저장·복원 및 zod 검증(범위 초과·모르는 키 거절)', () => {
		const draft = {
			title: '가중치 계획',
			form: raw,
			rules: EMPTY_RULES,
			instruments: [],
			weights: {
				valuationMode: 'conservative' as const,
				overrides: { fx: { retPp: -1.5, volPp: 0.5 } }
			}
		};
		expect(parseDraft(draft)).not.toBeNull();
		const chk = checkPlanDraft(draft);
		expect(chk.ok).toBe(true);
		if (chk.ok) {
			expect(chk.columns.assumptions.valuationMode).toBe('conservative');
			expect(chk.columns.assumptions.weightOverrides).toEqual({ fx: { retPp: -1.5, volPp: 0.5 } });
			const back = draftFromColumns(chk.columns);
			expect(back.weights).toEqual(draft.weights);
		}
		// 범위 초과(±5%p 초과)·모르는 키는 서버 zod가 거절
		expect(
			parseDraft({
				...draft,
				weights: { valuationMode: 'custom', overrides: { fx: { retPp: 6 } } }
			})
		).toBeNull();
		expect(
			parseDraft({
				...draft,
				weights: { valuationMode: 'off', overrides: { bad_key: { retPp: 1 } } }
			})
		).toBeNull();
	});
});
