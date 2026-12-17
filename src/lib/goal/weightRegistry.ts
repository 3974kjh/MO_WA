/**
 * static/data/weights/v1.json 파서(지연 로드용 — /goal 초기 번들에서 분리).
 */
import {
	DEFAULT_FACTORS,
	DEFAULT_WEIGHT_REGISTRY,
	FACTOR_IDS,
	WEIGHT_MAX_PP,
	WEIGHT_MIN_PP,
	type FactorId,
	type WeightFactorSpec,
	type WeightRegistry
} from './weights';

const round2 = (x: number): number => {
	const r = Math.round(x * 100) / 100;
	return Object.is(r, -0) ? 0 : r;
};

/** static/data/weights/v1.json 모양 검증(깨진 JSON이면 기본 레지스트리 반환) */
export function parseWeightRegistry(raw: unknown): WeightRegistry {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_WEIGHT_REGISTRY;
	const o = raw as Record<string, unknown>;
	if (typeof o.version !== 'string' || !Array.isArray(o.factors)) return DEFAULT_WEIGHT_REGISTRY;
	const byId = new Map<FactorId, WeightFactorSpec>();
	for (const f of o.factors) {
		if (!f || typeof f !== 'object' || Array.isArray(f)) continue;
		const r = f as Record<string, unknown>;
		const id = r.id as FactorId;
		if (!(FACTOR_IDS as readonly string[]).includes(id)) continue;
		const verified = r.verified === true && r.status === 'verified';
		const dw =
			verified && typeof r.defaultWeight === 'number' && Number.isFinite(r.defaultWeight)
				? Math.max(WEIGHT_MIN_PP, Math.min(WEIGHT_MAX_PP, round2(r.defaultWeight)))
				: 0;
		byId.set(id, {
			id,
			group: r.group === 'macro' ? 'macro' : 'stock',
			label: typeof r.label === 'string' && r.label.length > 0 ? r.label : id,
			verified,
			defaultWeight: dw,
			status: verified ? 'verified' : 'unverified',
			brierImprovementPct:
				typeof r.brierImprovementPct === 'number' && Number.isFinite(r.brierImprovementPct)
					? r.brierImprovementPct
					: null,
			independentWindows:
				typeof r.independentWindows === 'number' && Number.isFinite(r.independentWindows)
					? r.independentWindows
					: 0,
			signConsistent: typeof r.signConsistent === 'boolean' ? r.signConsistent : null,
			source: typeof r.source === 'string' ? r.source : '',
			period: typeof r.period === 'string' ? r.period : null,
			reason: typeof r.reason === 'string' ? r.reason : ''
		});
	}
	const factors = DEFAULT_FACTORS.map((d) => byId.get(d.id) ?? d);
	const pr =
		o.passRule && typeof o.passRule === 'object' ? (o.passRule as Record<string, unknown>) : {};
	return {
		version: o.version,
		passRule: {
			minBrierImprovementPct:
				typeof pr.minBrierImprovementPct === 'number' ? pr.minBrierImprovementPct : 5,
			minIndependentWindows:
				typeof pr.minIndependentWindows === 'number' ? pr.minIndependentWindows : 8,
			requireSignConsistent:
				typeof pr.requireSignConsistent === 'boolean' ? pr.requireSignConsistent : true
		},
		factors
	};
}
