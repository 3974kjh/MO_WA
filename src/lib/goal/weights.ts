/**
 * G9 가중치 조정 레이어 + 기여도 계산(순수 모듈, D4).
 * - 미검증 항목은 기본 가중치가 항상 0이며 자동 적용되지 않는다(사용자가 직접 조정했을 때만 적용).
 * - 지표 입력이 null(데이터 없음)이면 가중치가 있어도 기여도는 0이다(보간·기본값 채움 금지).
 * - 모든 가중치가 0이면 조정 후 기대수익률·변동성은 조정 전과 비트 단위로 같다.
 * - 항목별 기여도 합 = (조정 후 기대수익률 − 조정 전 기대수익률) × 100 (%p).
 */

export const FACTOR_IDS = [
	'valuation',
	'earnings_rev',
	'profit_margin',
	'rate',
	'fx',
	'economy',
	'vix'
] as const;

export type FactorId = (typeof FACTOR_IDS)[number];
export type FactorGroup = 'stock' | 'macro';
export type ValuationMode = 'off' | 'conservative' | 'custom';

/** 사용자 가중치 조정 한도(%p) */
export const WEIGHT_MIN_PP = -5;
export const WEIGHT_MAX_PP = 5;
/** 보수적 밸류에이션 모드 기본 조정(%p, 지표가 있을 때만 적용) */
export const VALUATION_CONSERVATIVE_PP = -1;

export interface WeightFactorSpec {
	id: FactorId;
	group: FactorGroup;
	label: string;
	verified: boolean;
	defaultWeight: number;
	status: 'unverified' | 'verified';
	brierImprovementPct: number | null;
	independentWindows: number;
	signConsistent: boolean | null;
	source: string;
	period: string | null;
	reason: string;
}

export interface WeightRegistry {
	version: string;
	passRule: {
		minBrierImprovementPct: number;
		minIndependentWindows: number;
		requireSignConsistent: boolean;
	};
	factors: readonly WeightFactorSpec[];
}

export interface FactorOverride {
	/** 기대수익률 조정 가중치(%p, -5~+5) */
	retPp?: number;
	/** 변동폭 조정 가중치(%p, -5~+5) */
	volPp?: number;
}

export interface WeightConfig {
	valuationMode: ValuationMode;
	overrides: Partial<Record<FactorId, FactorOverride>>;
}

export interface FactorInput {
	/** 정규화된 지표 신호(-1 ~ +1 범위 권장, 유한수) */
	signal: number;
	/** 화면 표시용 값(예: "12개월 +4.2%") */
	display: string;
	asOf?: string;
}

export type FactorInputs = Partial<Record<FactorId, FactorInput | null>>;

export interface FactorContribution {
	id: FactorId;
	group: FactorGroup;
	label: string;
	verified: boolean;
	userAdjusted: boolean;
	hasData: boolean;
	dataDisplay: string;
	retWeightPp: number;
	volWeightPp: number;
	/** 기대수익률 기여(%p, 소수 2자리) */
	returnPp: number;
	/** 변동폭 기여(%p, 소수 2자리) */
	volPp: number;
	reason: string;
}

export interface WeightAdjustment {
	/** 하나라도 0이 아닌 조정이 실제로 적용됐는지 */
	active: boolean;
	/** 사용자가 기본값에서 바꾼 항목이 있는지 */
	hasUserOverride: boolean;
	/** 기대수익률 총 조정(%p, = contributions returnPp 합) */
	totalReturnPp: number;
	/** 변동폭 총 조정(%p, = contributions volPp 합) */
	totalVolPp: number;
	/** 소수 기대수익률(예: 0.07). 총 조정이 0이면 baseReturn 그대로 */
	adjustedReturn: number | null;
	/** 소수 변동성(예: 0.16). 총 조정이 0이면 baseVolatility 그대로 */
	adjustedVolatility: number | null;
	contributions: FactorContribution[];
}

export const EMPTY_WEIGHT_CONFIG: WeightConfig = { valuationMode: 'off', overrides: {} };

/** 기본 레지스트리(정적 JSON을 불러오기 전/오프라인 대체 — 전부 미검증·0, D4) */
export const DEFAULT_FACTORS: readonly WeightFactorSpec[] = [
	['valuation', 'stock', '밸류에이션(PER·PBR)'],
	['earnings_rev', 'stock', '실적 추정치 변화'],
	['profit_margin', 'stock', '이익률'],
	['rate', 'macro', '금리'],
	['fx', 'macro', '환율'],
	['economy', 'macro', '경기'],
	['vix', 'macro', 'VIX']
].map(([id, group, label]) => ({
	id: id as FactorId,
	group: group as FactorGroup,
	label,
	verified: false,
	defaultWeight: 0,
	status: 'unverified',
	brierImprovementPct: null,
	independentWindows: 0,
	signConsistent: null,
	source: '미검증',
	period: null,
	reason: '장기 검증 데이터 부족(독립 구간 8개 미만) — 기본 0'
}));

export const DEFAULT_WEIGHT_REGISTRY: WeightRegistry = {
	version: 'v1',
	passRule: { minBrierImprovementPct: 5, minIndependentWindows: 8, requireSignConsistent: true },
	factors: DEFAULT_FACTORS
};

const round2 = (x: number): number => {
	const r = Math.round(x * 100) / 100;
	return Object.is(r, -0) ? 0 : r;
};

const clampWeight = (v: unknown): number | undefined => {
	if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
	const c = Math.max(WEIGHT_MIN_PP, Math.min(WEIGHT_MAX_PP, round2(v)));
	return c === 0 ? undefined : c;
};

/** 저장·읽기용 정규화: 0·잘못된 값·모르는 키는 버린다 */
export function normalizeWeightConfig(raw: unknown): WeightConfig {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		return { valuationMode: 'off', overrides: {} };
	const o = raw as Record<string, unknown>;
	const valuationMode: ValuationMode =
		o.valuationMode === 'conservative' || o.valuationMode === 'custom' ? o.valuationMode : 'off';
	const overrides: Partial<Record<FactorId, FactorOverride>> = {};
	const src =
		o.overrides && typeof o.overrides === 'object' && !Array.isArray(o.overrides)
			? (o.overrides as Record<string, unknown>)
			: {};
	for (const id of FACTOR_IDS) {
		const item = src[id];
		if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
		const rec = item as Record<string, unknown>;
		const retPp = clampWeight(rec.retPp);
		const volPp = clampWeight(rec.volPp);
		if (retPp !== undefined || volPp !== undefined) {
			const clean: FactorOverride = {};
			if (retPp !== undefined) clean.retPp = retPp;
			if (volPp !== undefined) clean.volPp = volPp;
			overrides[id] = clean;
		}
	}
	return { valuationMode, overrides };
}

export function isDefaultWeightConfig(cfg: WeightConfig | null | undefined): boolean {
	if (!cfg) return true;
	return cfg.valuationMode === 'off' && Object.keys(cfg.overrides).length === 0;
}

/**
 * 가중치 조정 및 항목별 기여도(%p) 계산.
 * - baseReturn / baseVolatility: 소수(예: 0.07 = 연 7%). 없으면 null.
 * - 미검증 항목은 defaultWeight를 무시하고 항상 0(사용자가 직접 override한 경우에만 반영).
 * - 지표 입력이 null이면 기여도는 항상 0이고 dataDisplay = '데이터 없음'.
 */
export function computeWeightAdjustment(args: {
	baseReturn: number | null;
	baseVolatility: number | null;
	registry?: WeightRegistry;
	config?: WeightConfig | null;
	inputs?: FactorInputs;
}): WeightAdjustment {
	const reg = args.registry ?? DEFAULT_WEIGHT_REGISTRY;
	const cfg = normalizeWeightConfig(args.config ?? EMPTY_WEIGHT_CONFIG);
	const inputs = args.inputs ?? {};

	let hasUserOverride = cfg.valuationMode !== 'off';
	let totalReturnPp = 0;
	let totalVolPp = 0;
	const contributions: FactorContribution[] = [];

	for (const f of reg.factors) {
		const ov = cfg.overrides[f.id];
		const baseDefault = f.verified ? f.defaultWeight : 0;

		let retWeightPp = baseDefault;
		let volWeightPp = 0;
		let userAdjusted = false;

		if (f.id === 'valuation') {
			if (cfg.valuationMode === 'off') {
				retWeightPp = baseDefault;
				volWeightPp = 0;
			} else if (cfg.valuationMode === 'conservative') {
				retWeightPp = VALUATION_CONSERVATIVE_PP;
				volWeightPp = ov?.volPp ?? 0;
				userAdjusted = true;
			} else {
				// custom
				if (ov?.retPp !== undefined) {
					retWeightPp = ov.retPp;
					userAdjusted = true;
				}
				if (ov?.volPp !== undefined) {
					volWeightPp = ov.volPp;
					userAdjusted = true;
				}
			}
		} else {
			if (ov?.retPp !== undefined) {
				retWeightPp = ov.retPp;
				userAdjusted = true;
			}
			if (ov?.volPp !== undefined) {
				volWeightPp = ov.volPp;
				userAdjusted = true;
			}
		}
		if (userAdjusted) hasUserOverride = true;

		const inp = inputs[f.id];
		const hasData = inp != null && typeof inp.signal === 'number' && Number.isFinite(inp.signal);
		const returnPp = hasData && retWeightPp !== 0 ? round2(retWeightPp * inp.signal) : 0;
		const volPp = hasData && volWeightPp !== 0 ? round2(volWeightPp * inp.signal) : 0;

		totalReturnPp = round2(totalReturnPp + returnPp);
		totalVolPp = round2(totalVolPp + volPp);

		contributions.push({
			id: f.id,
			group: f.group,
			label: f.label,
			verified: f.verified,
			userAdjusted,
			hasData,
			dataDisplay: hasData ? inp.display : '데이터 없음',
			retWeightPp,
			volWeightPp,
			returnPp,
			volPp,
			reason: f.reason
		});
	}

	const active = totalReturnPp !== 0 || totalVolPp !== 0;
	// 불변식 1: 총 조정이 0이면 기준값을 비트 단위로 그대로 반환
	const adjustedReturn =
		args.baseReturn === null
			? null
			: totalReturnPp === 0
				? args.baseReturn
				: args.baseReturn + totalReturnPp / 100;
	const adjustedVolatility =
		args.baseVolatility === null
			? null
			: totalVolPp === 0
				? args.baseVolatility
				: Math.max(0.01, args.baseVolatility + totalVolPp / 100);

	return {
		active,
		hasUserOverride,
		totalReturnPp,
		totalVolPp,
		adjustedReturn,
		adjustedVolatility,
		contributions
	};
}

/**
 * 이미 /goal에 실려 있는 FX:USDKRW 실제 월말 시계열에서 최근 12개월 환율 변화 신호 추출(보간 없음).
 * 값이 부족하거나 null이면 null('데이터 없음').
 */
export function fxInputFromLevels(
	levels: readonly (number | null)[],
	lastMonth: string
): FactorInput | null {
	if (levels.length < 13) return null;
	const cur = levels[levels.length - 1];
	const prev = levels[levels.length - 13];
	if (
		typeof cur !== 'number' ||
		typeof prev !== 'number' ||
		!Number.isFinite(cur) ||
		!Number.isFinite(prev) ||
		cur <= 0 ||
		prev <= 0
	)
		return null;
	const chg = cur / prev - 1;
	// ±15% 변화를 ±1.0 신호로 정규화(범위 제한)
	const signal = Math.max(-1, Math.min(1, round2(chg / 0.15)));
	const pct = Math.round(chg * 1000) / 10;
	return {
		signal,
		display: '12개월 ' + (pct > 0 ? '+' : '') + pct.toFixed(1) + '%',
		asOf: lastMonth
	};
}
