/**
 * G5 goal_plans 행 → 화면용 SavedPlan. DB 제약이 모양(객체·배열·크기)을 보장하고, 여기서는 칸별로 너그럽게 읽는다:
 * 모르는 칸·타입이 틀린 칸은 빈 값으로(저장된 다른 칸은 살린다). 숫자를 만들어 넣지 않는다.
 */
import type { GoalPlanRow } from '$lib/server/repo';
import {
	draftFromColumns,
	normalizePlanStatus,
	type PlanColumns,
	type SavedPlan
} from '$lib/goal/savedPlan';
import type { RulesRaw } from '$lib/goal/rules';
import { instrumentDbSchema } from './planSchema';

const obj = (x: unknown): Record<string, unknown> =>
	x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};

export function rowToSaved(row: GoalPlanRow): SavedPlan {
	const instruments = (Array.isArray(row.instruments) ? row.instruments : []).flatMap((i) => {
		const r = instrumentDbSchema.safeParse(i);
		return r.success ? [r.data as PlanColumns['instruments'][number]] : [];
	});
	const cost: Record<string, string> = {};
	for (const [k, v] of Object.entries(obj(row.cost_profile)))
		if (typeof v === 'string') cost[k] = v;
	const rules = obj(row.rules);
	const tiers = (Array.isArray(rules.tiers) ? rules.tiers : []).flatMap((t) => {
		const o = obj(t);
		return typeof o.drop === 'string' && typeof o.extra === 'string'
			? [{ drop: o.drop, extra: o.extra }]
			: [];
	});
	const assump = obj(row.assumptions);
	const draft = draftFromColumns({
		title: row.title,
		instruments,
		cost_profile: cost,
		rules: { ...(rules as Partial<RulesRaw>), tiers },
		assumptions: {
			form: obj(assump.form),
			weightOverrides: assump.weightOverrides,
			valuationMode: assump.valuationMode,
			protection: assump.protection
		}
	});
	return {
		...draft,
		id: row.id,
		version: row.version,
		updatedAt: row.updated_at,
		lockedUntil: row.locked_until,
		status: normalizePlanStatus(row.status),
		aiReviewedVersion: row.ai_reviewed_version ?? null
	};
}
