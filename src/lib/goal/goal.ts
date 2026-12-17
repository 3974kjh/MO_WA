/**
 * 목표 분석 한 번에 — 기준일 → 목표일 → 명목 목표 금액 → 필요 연 수익률(세금·수수료 전). G2.
 * 비용·세금을 반영한 '세전 필요 수익률'은 netRequired.ts(G3).
 */
import {
	horizonMonths,
	principalOf,
	requiredCagr,
	requiredMonthly,
	resolveTargetAmount,
	toReal,
	type GoalTarget,
	type Ymd
} from './math';

export interface GoalInput {
	/** 항상 오늘(KST). 호출하는 쪽이 kstDateOf(new Date())로 넣는다. */
	asOf: Ymd;
	targetDate: Ymd;
	start: number;
	monthly: number;
	target: GoalTarget;
	/** 연 물가 상승률(소수). 한국 물가는 사용자가 입력하므로 모르면 null. */
	inflation: number | null;
	/** 사용자가 가정한 연 수익률. 있을 때만 '그 수익률이면 월 얼마' 역산을 낸다. */
	assumedAnnualRate?: number | null;
}

export type GoalAnalysis =
	| {
			ok: true;
			months: number;
			years: number;
			principal: number;
			targetNominal: number;
			/** 세금·수수료 전 필요 연 수익률(명목). 닿을 수 없으면 null */
			requiredNominalCagr: number | null;
			/** 물가를 뺀 필요 실질 수익률. 물가 입력이 없으면 null */
			requiredRealCagr: number | null;
			alreadyMet: boolean;
			unreachable: boolean;
			/** 목표 금액을 오늘 구매력으로 환산한 값(물가 입력이 있을 때) */
			targetReal: number | null;
			requiredMonthlyAtAssumed: number | null;
	  }
	| {
			ok: false;
			reason:
				| 'INVALID_DATE'
				| 'NOT_FUTURE'
				| 'UNDER_ONE_MONTH'
				| 'INVALID_INPUT'
				| 'INFLATION_MISSING'
				| 'NO_CAPITAL';
	  };

export function analyzeGoal(input: GoalInput): GoalAnalysis {
	const h = horizonMonths(input.asOf, input.targetDate);
	if (!h.ok) return { ok: false, reason: h.reason };
	const { start, monthly, inflation } = input;
	const t = resolveTargetAmount({
		start,
		monthly,
		months: h.months,
		target: input.target,
		inflation
	});
	if (!t.ok) return { ok: false, reason: t.reason };
	const req = requiredCagr({ start, monthly, months: h.months, target: t.nominalAmount });
	if (!req.ok && (req.reason === 'INVALID_INPUT' || req.reason === 'NO_CAPITAL'))
		return { ok: false, reason: req.reason };
	const nominal = req.ok ? req.rate : null;
	const real = nominal !== null && inflation !== null ? (1 + nominal) / (1 + inflation) - 1 : null;
	let monthlyAtAssumed: number | null = null;
	const assumed = input.assumedAnnualRate ?? null;
	if (assumed !== null) {
		const m = requiredMonthly({
			start,
			annualRate: assumed,
			months: h.months,
			target: t.nominalAmount
		});
		monthlyAtAssumed = m.ok ? m.monthly : null;
	}
	return {
		ok: true,
		months: h.months,
		years: h.years,
		principal: principalOf(start, monthly, h.months),
		targetNominal: t.nominalAmount,
		requiredNominalCagr: nominal,
		requiredRealCagr: real,
		alreadyMet: req.ok ? req.alreadyMet : req.reason === 'TARGET_BELOW_RANGE',
		unreachable: !req.ok && req.reason === 'UNREACHABLE',
		targetReal: inflation !== null ? toReal(t.nominalAmount, inflation, h.years) : null,
		requiredMonthlyAtAssumed: monthlyAtAssumed
	};
}
