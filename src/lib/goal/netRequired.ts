/**
 * 비용·세금을 반영한 역산. G3.
 * 목표(세후·비용 후 손에 남는 돈)에 닿으려면 '세전'으로 연 몇 %를 벌어야 하는지, 월 얼마를 넣어야 하는지.
 * 판정(verdict)은 과거 분포(세전 수익률)와 견주므로 이 세전 필요 수익률을 쓴다.
 */
import { bisectIncreasing, RATE_SEARCH_MAX, RATE_SEARCH_MIN } from './math';
import { computeNet, type CostInputs, type NetPlan } from './cost';

export type RequiredGross =
	| { ok: true; rate: number; alreadyMet: boolean }
	| {
			ok: false;
			reason: 'MISSING_INPUTS' | 'INVALID' | 'UNREACHABLE' | 'TARGET_BELOW_RANGE';
			missing?: (keyof CostInputs)[];
			field?: string;
	  };

export function requiredGrossRate(args: {
	plan: Omit<NetPlan, 'grossAnnualRate'>;
	/** 세후·비용 후 손에 남아야 하는 원화 금액(명목) */
	targetNet: number;
}): RequiredGross {
	const { plan, targetNet } = args;
	if (!(Number.isFinite(targetNet) && targetNet > 0))
		return { ok: false, reason: 'INVALID', field: 'targetNet' };
	const state: { failure: RequiredGross | null } = { failure: null };
	const f = (r: number): number => {
		const res = computeNet({ ...plan, grossAnnualRate: r });
		if (res.status === 'ok') return res.netEnd;
		state.failure =
			res.status === 'missing_inputs'
				? { ok: false, reason: 'MISSING_INPUTS', missing: res.missing }
				: { ok: false, reason: 'INVALID', field: res.field };
		return Number.NaN;
	};
	const probe = f(0);
	if (state.failure) return state.failure;
	if (!Number.isFinite(probe)) return { ok: false, reason: 'INVALID' };
	const hit = bisectIncreasing(f, targetNet, RATE_SEARCH_MIN, RATE_SEARCH_MAX);
	if (hit.status === 'above') return { ok: false, reason: 'UNREACHABLE' };
	if (hit.status === 'below') return { ok: false, reason: 'TARGET_BELOW_RANGE' };
	return { ok: true, rate: hit.x, alreadyMet: hit.x <= 0 };
}

export type RequiredMonthlyNet =
	| { ok: true; monthly: number; alreadyMet: boolean }
	| {
			ok: false;
			reason: 'MISSING_INPUTS' | 'INVALID' | 'UNREACHABLE';
			missing?: (keyof CostInputs)[];
			field?: string;
	  };

/** 세전 수익률(plan.grossAnnualRate)을 가정할 때, 세후·비용 후 목표에 닿는 월 적립액 */
export function requiredMonthlyNet(args: {
	plan: Omit<NetPlan, 'monthly'>;
	targetNet: number;
}): RequiredMonthlyNet {
	const { plan, targetNet } = args;
	if (!(Number.isFinite(targetNet) && targetNet > 0))
		return { ok: false, reason: 'INVALID', field: 'targetNet' };
	const run = (m: number) => computeNet({ ...plan, monthly: m });
	const first = run(0);
	if (first.status === 'missing_inputs')
		return { ok: false, reason: 'MISSING_INPUTS', missing: first.missing };
	if (first.status === 'invalid') return { ok: false, reason: 'INVALID', field: first.field };
	if (first.netEnd >= targetNet) return { ok: true, monthly: 0, alreadyMet: true };
	const f = (m: number): number => {
		const r = run(m);
		return r.status === 'ok' ? r.netEnd : Number.NaN;
	};
	let hi = Math.max(1, targetNet / plan.months);
	for (let k = 0; k < 80 && f(hi) < targetNet; k++) hi *= 2;
	if (!(f(hi) >= targetNet)) return { ok: false, reason: 'UNREACHABLE' };
	const hit = bisectIncreasing(f, targetNet, 0, hi);
	return hit.status === 'ok'
		? { ok: true, monthly: hit.x, alreadyMet: false }
		: { ok: false, reason: 'UNREACHABLE' };
}
