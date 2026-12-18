import { describe, expect, it } from 'vitest';
import {
	buildGlideSchedule,
	EMPTY_PROTECTION_CONFIG,
	isDefaultProtectionConfig,
	normalizeProtectionConfig,
	resolveProtection,
	runProtectedPath,
	type ProtectionConfig
} from './glidePath';
import { simulateAssumed } from './assumption';
import { runHistory } from './sim/engine';
import { buildGoalView } from './view';
import { checkPlanDraft, draftFromColumns, type PlanDraft } from './savedPlan';
import { classifyPlanChange, decidePlanSave, listPlanChanges, type LockPlan } from './lock';
import { EMPTY_FORM, type GoalFormRaw } from './form';
import { EMPTY_RULES } from './rules';
import { draftSchema, protectionSchema } from '$lib/server/goal/planSchema';

const FILLED_FORM: GoalFormRaw = {
	...EMPTY_FORM,
	targetValue: '200,000,000',
	start: '50,000,000',
	monthly: '1,000,000',
	targetDate: '2031-12-18',
	assetClass: 'overseas_stock',
	expectedRatePct: '8',
	volatilityPct: '16',
	inflationPct: '2.5',
	buyFeePct: '0.25',
	sellFeePct: '0.25',
	lossLimitPct: '25'
};

describe('G12 buildGlideSchedule', () => {
	it('linear: weights sum to 100%, stay in [0,1], and are monotonically non-increasing', () => {
		const pts = buildGlideSchedule({
			mode: 'linear',
			months: 60,
			startStockPct: 80,
			endStockPct: 30
		});
		expect(pts).toHaveLength(61);
		expect(pts[0].stockWeight).toBeCloseTo(0.8, 12);
		expect(pts[60].stockWeight).toBeCloseTo(0.3, 12);
		for (let i = 0; i < pts.length; i++) {
			expect(pts[i].stockWeight).toBeGreaterThanOrEqual(0);
			expect(pts[i].stockWeight).toBeLessThanOrEqual(1);
			expect(pts[i].safeWeight).toBeGreaterThanOrEqual(0);
			expect(pts[i].safeWeight).toBeLessThanOrEqual(1);
			expect(Math.abs(pts[i].stockWeight + pts[i].safeWeight - 1)).toBeLessThanOrEqual(1e-12);
			if (i > 0) expect(pts[i].stockWeight).toBeLessThanOrEqual(pts[i - 1].stockWeight + 1e-12);
		}
	});

	it('step: weights sum to 100%, stay in [0,1], and decrease in discrete plateaus', () => {
		const pts = buildGlideSchedule({
			mode: 'step',
			months: 48,
			startStockPct: 90,
			endStockPct: 30,
			steps: 4
		});
		expect(pts).toHaveLength(49);
		expect(pts[0].stockWeight).toBeCloseTo(0.9, 12);
		expect(pts[48].stockWeight).toBeCloseTo(0.3, 12);
		const distinct = new Set(pts.map((p) => Number(p.stockWeight.toFixed(6))));
		expect(distinct.size).toBe(4);
		for (let i = 0; i < pts.length; i++) {
			expect(Math.abs(pts[i].stockWeight + pts[i].safeWeight - 1)).toBeLessThanOrEqual(1e-12);
			if (i > 0) expect(pts[i].stockWeight).toBeLessThanOrEqual(pts[i - 1].stockWeight + 1e-12);
		}
	});
});

describe('G12 resolveProtection', () => {
	it('returns inactive when both glide and earlyProfit are off', () => {
		const res = resolveProtection({
			config: EMPTY_PROTECTION_CONFIG,
			months: 60,
			targetNominal: 200_000_000
		});
		expect(res.active).toBeNull();
		expect(res.keySuffix).toBe('');
		expect(res.missing).toEqual([]);
	});

	it('does not fabricate defaults when enabled with blank inputs', () => {
		const res = resolveProtection({
			config: {
				glide: { mode: 'linear', startStockPct: null, endStockPct: null, safeAnnualRatePct: null },
				earlyProfit: { enabled: true, triggerPct: null, shiftPct: null }
			},
			months: 60,
			targetNominal: 200_000_000
		});
		expect(res.active).toBeNull();
		expect(res.missing.length).toBeGreaterThanOrEqual(4);
	});

	it('rejects endStockPct > startStockPct', () => {
		const res = resolveProtection({
			config: {
				glide: { mode: 'linear', startStockPct: 40, endStockPct: 70, safeAnnualRatePct: 3 },
				earlyProfit: { enabled: false, triggerPct: null, shiftPct: null }
			},
			months: 60,
			targetNominal: 200_000_000
		});
		expect(res.active).toBeNull();
		expect(res.missing.some((m) => m.includes('종료 주식 비중'))).toBe(true);
	});
});

describe('G12 early-achievement profit-taking invariant', () => {
	it('fires at most once per simulated path even after dipping below target and recrossing', () => {
		// Path: rises past 100, drops below 100, surges past 100 again
		const returns = [0.25, -0.35, 0.5, 0.2, -0.2, 0.4];
		const res = runProtectedPath({
			start: 90,
			monthly: 0,
			returns,
			protection: {
				stockWeights: null,
				safeMonthlyRate: 0.002,
				earlyProfit: { triggerAmount: 100, shiftRatio: 0.5 }
			}
		});
		expect(res.triggerCount).toBe(1);
		expect(res.triggerMonth).toBe(1);
	});
});

describe('G12 bit-for-bit identity when off', () => {
	it('simulateAssumed and buildGoalView are bit-for-bit identical when protection is off', () => {
		const baseSim = simulateAssumed({
			start: 50_000_000,
			monthly: 1_000_000,
			months: 60,
			assets: [{ weight: 1, annualRate: 0.08, volatility: 0.16 }]
		});
		const offSim = simulateAssumed({
			start: 50_000_000,
			monthly: 1_000_000,
			months: 60,
			assets: [{ weight: 1, annualRate: 0.08, volatility: 0.16 }],
			protection: null
		});
		expect(baseSim.ok && offSim.ok).toBe(true);
		if (baseSim.ok && offSim.ok) {
			expect(offSim.run.final).toEqual(baseSim.run.final);
			expect(Array.from(offSim.run.drawdowns)).toEqual(Array.from(baseSim.run.drawdowns));
		}

		const vBase = buildGoalView({
			raw: FILLED_FORM,
			today: '2026-12-18',
			holdings: [],
			series: { status: 'unavailable' },
			run: null
		});
		const vOff = buildGoalView({
			raw: FILLED_FORM,
			today: '2026-12-18',
			holdings: [],
			series: { status: 'unavailable' },
			run: null,
			protection: EMPTY_PROTECTION_CONFIG
		});
		expect(vOff.kpi).toEqual(vBase.kpi);
		expect(vOff.fan).toEqual(vBase.fan);
		expect(vOff.strategies).toEqual(vBase.strategies);
	});

	it('runHistory is bit-for-bit identical when protection is omitted and reduces drawdown when glide path is on', () => {
		const r = new Float64Array(120);
		for (let i = 0; i < r.length; i++) r[i] = i % 7 === 0 ? -0.09 : 0.025;
		const req = {
			key: 'test',
			months: 36,
			start: 50_000_000,
			monthly: 1_000_000,
			target: { r, first: '2015-01' },
			coresat: null,
			paths: 400,
			seed: 42
		};
		const base = runHistory(req);
		const same = runHistory({ ...req, protection: null });
		expect(same.boot?.final).toEqual(base.boot?.final);
		expect(Array.from(same.boot?.drawdowns ?? [])).toEqual(Array.from(base.boot?.drawdowns ?? []));

		const protPlan = resolveProtection({
			config: {
				glide: { mode: 'linear', startStockPct: 80, endStockPct: 20, safeAnnualRatePct: 3 },
				earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
			},
			months: 36,
			targetNominal: 100_000_000
		});
		expect(protPlan.active).not.toBeNull();
		const protectedRun = runHistory({ ...req, protection: protPlan.active });
		expect(protectedRun.boot?.earlyTriggerShare).toBeGreaterThanOrEqual(0);
		expect(protectedRun.boot?.earlyTriggerShare).toBeLessThanOrEqual(1);
		const avgDd = (arr: Float64Array) => arr.reduce((a, b) => a + b, 0) / arr.length;
		expect(avgDd(protectedRun.boot!.drawdowns)).toBeLessThan(avgDd(base.boot!.drawdowns));
	});
});

describe('G12 zod validation & assumptions persistence roundtrip', () => {
	it('accepts valid protection config and rejects NaN, Infinity, and out-of-range values', () => {
		const valid: ProtectionConfig = {
			glide: { mode: 'step', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3, steps: 4 },
			earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
		};
		expect(protectionSchema.safeParse(valid).success).toBe(true);

		const badCases: unknown[] = [
			{ ...valid, glide: { ...valid.glide, startStockPct: Number.NaN } },
			{ ...valid, glide: { ...valid.glide, endStockPct: Number.POSITIVE_INFINITY } },
			{ ...valid, glide: { ...valid.glide, startStockPct: 101 } },
			{ ...valid, glide: { ...valid.glide, safeAnnualRatePct: 20 } },
			{ ...valid, glide: { ...valid.glide, steps: 1 } },
			{ ...valid, glide: { ...valid.glide, steps: 2.5 } },
			{ ...valid, earlyProfit: { ...valid.earlyProfit, triggerPct: 40 } },
			{ ...valid, earlyProfit: { ...valid.earlyProfit, shiftPct: 0 } },
			{ ...valid, extra: true }
		];
		for (const c of badCases) {
			expect(protectionSchema.safeParse(c).success).toBe(false);
		}

		const fullDraft: PlanDraft = {
			title: '테스트 계획',
			form: FILLED_FORM,
			rules: EMPTY_RULES,
			instruments: [],
			protection: valid
		};
		expect(draftSchema.safeParse(fullDraft).success).toBe(true);
	});

	it('roundtrips protection via assumptions JSONB and omits default off config', () => {
		const activeProt: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 85, endStockPct: 35, safeAnnualRatePct: 3.2 },
			earlyProfit: { enabled: true, triggerPct: 105, shiftPct: 40 }
		};
		const draft: PlanDraft = {
			title: '글라이드 테스트',
			form: FILLED_FORM,
			rules: EMPTY_RULES,
			instruments: [],
			protection: activeProt
		};
		const chk = checkPlanDraft(draft);
		expect(chk.ok).toBe(true);
		if (!chk.ok) return;
		const cols = chk.columns;
		expect(cols.assumptions.protection).toEqual(activeProt);
		const restored = draftFromColumns({
			title: cols.title,
			assumptions: cols.assumptions,
			cost_profile: cols.cost_profile,
			rules: cols.rules,
			instruments: cols.instruments
		});
		expect(restored.protection).toEqual(activeProt);

		const offChk = checkPlanDraft({ ...draft, protection: EMPTY_PROTECTION_CONFIG });
		expect(offChk.ok).toBe(true);
		if (offChk.ok) expect(offChk.columns.assumptions.protection).toBeUndefined();
		expect(isDefaultProtectionConfig(normalizeProtectionConfig(undefined))).toBe(true);
	});
});

describe('G12 lock classification (D7c)', () => {
	const basePlan = (protection?: ProtectionConfig): LockPlan => ({
		title: '계획',
		form: FILLED_FORM,
		rules: EMPTY_RULES,
		instruments: [],
		protection
	});

	it('classifies turning glide path or early profit ON / making stricter as conservative', () => {
		const onLinear: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: false, triggerPct: null, shiftPct: null }
		};
		expect(classifyPlanChange(basePlan(), basePlan(onLinear))).toBe('conservative');

		const lowerEnd: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 20, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: false, triggerPct: null, shiftPct: null }
		};
		expect(classifyPlanChange(basePlan(onLinear), basePlan(lowerEnd))).toBe('conservative');

		const earlyOn: ProtectionConfig = {
			...onLinear,
			earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
		};
		expect(classifyPlanChange(basePlan(onLinear), basePlan(earlyOn))).toBe('conservative');
	});

	it('classifies turning off, raising stock weight, switching mode, or loosening early profit as strategy_change', () => {
		const onLinear: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
		};
		expect(classifyPlanChange(basePlan(onLinear), basePlan())).toBe('strategy_change');
		expect(
			classifyPlanChange(
				basePlan(onLinear),
				basePlan({ ...onLinear, glide: { ...onLinear.glide, endStockPct: 50 } })
			)
		).toBe('strategy_change');
		expect(
			classifyPlanChange(
				basePlan(onLinear),
				basePlan({ ...onLinear, glide: { ...onLinear.glide, mode: 'step', steps: 4 } })
			)
		).toBe('strategy_change');
		expect(
			classifyPlanChange(
				basePlan(onLinear),
				basePlan({ ...onLinear, earlyProfit: { enabled: true, triggerPct: 120, shiftPct: 50 } })
			)
		).toBe('strategy_change');
	});

	it('classifies changing safeAnnualRatePct alone as metadata_only', () => {
		const a: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: false, triggerPct: null, shiftPct: null }
		};
		const b: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3.5 },
			earlyProfit: { enabled: false, triggerPct: null, shiftPct: null }
		};
		expect(classifyPlanChange(basePlan(a), basePlan(b))).toBe('metadata_only');
		expect(listPlanChanges(basePlan(a), basePlan(b)).map((c) => c.dir)).toEqual(['neutral']);
	});

	it('M-1 regression: blocks all 3 incomplete/inverted bypass payloads at schema, checkPlanDraft, and lock (423)', () => {
		const active: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 40, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
		};
		const active100: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 100, endStockPct: 40, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: false, triggerPct: null, shiftPct: null }
		};
		const bypassCases: { name: string; prev: ProtectionConfig; next: ProtectionConfig }[] = [
			{
				name: 'safeAnnualRatePct 3 -> null',
				prev: active,
				next: { ...active, glide: { ...active.glide, safeAnnualRatePct: null } }
			},
			{
				name: 'startStockPct 80 -> 20, endStockPct 40 (end > start)',
				prev: active,
				next: { ...active, glide: { ...active.glide, startStockPct: 20, endStockPct: 40 } }
			},
			{
				name: 'startStockPct 100 -> null',
				prev: active100,
				next: { ...active100, glide: { ...active100.glide, startStockPct: null } }
			},
			{
				name: 'earlyProfit enabled with null trigger/shift',
				prev: active,
				next: {
					glide: { mode: 'off', startStockPct: null, endStockPct: null, safeAnnualRatePct: 3 },
					earlyProfit: { enabled: true, triggerPct: null, shiftPct: 50 }
				}
			},
			{
				name: 'earlyProfit enabled with null safeAnnualRatePct',
				prev: active,
				next: {
					glide: { mode: 'off', startStockPct: null, endStockPct: null, safeAnnualRatePct: null },
					earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
				}
			}
		];

		for (const c of bypassCases) {
			// Layer 1: zod schema rejects (400)
			expect(protectionSchema.safeParse(c.next).success, c.name).toBe(false);
			// Layer 2: checkPlanDraft rejects (400)
			const draft: PlanDraft = {
				title: '잠금 회귀 테스트',
				form: FILLED_FORM,
				rules: EMPTY_RULES,
				instruments: [],
				protection: c.next
			};
			expect(checkPlanDraft(draft).ok, c.name).toBe(false);
			// Layer 3: lock.ts classifies as strategy_change and returns 423 while locked
			expect(classifyPlanChange(basePlan(c.prev), basePlan(c.next)), c.name).toBe(
				'strategy_change'
			);
			const decision = decidePlanSave({
				prev: basePlan(c.prev),
				next: basePlan(c.next),
				prevLockedUntil: '2027-03-31',
				today: '2026-12-18',
				reason: ''
			});
			expect(decision.ok, c.name).toBe(false);
			if (!decision.ok) expect(decision.status, c.name).toBe(423);
		}
	});
});
