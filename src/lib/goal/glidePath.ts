/**
 * G12 글라이드 패스(목표일까지 주식 비중 감소 경로) + 조기 달성 이익 실현(안전자산 전환) 순수 모듈.
 * - 기본값은 둘 다 off(꺼짐)이며, 둘 다 꺼진 상태에서는 G8/G9 계산과 비트 단위로 같다.
 * - 빈 입력은 임의 숫자로 채우지 않는다(null 유지 → 켜져 있는데 비어 있으면 '입력 필요'로 표시하고 미적용).
 * - 불변식: 모든 달에서 stockWeight + safeWeight === 1(100%), [0, 1] 범위, end <= start면 단조 비증가.
 * - 불변식: 조기 달성 이익 실현은 경로당 최대 1회만 발동한다(발동 후 다시 목표를 넘겨도 재발동 금지).
 */
import { annualToMonthly } from './math';

export type GlideMode = 'off' | 'linear' | 'step';

export interface GlidePathConfig {
	mode: GlideMode;
	/** 시작 시점 주식 비중(%, 0~100). 비어 있으면 null */
	startStockPct: number | null;
	/** 목표 시점 주식 비중(%, 0~100). 비어 있으면 null */
	endStockPct: number | null;
	/** 안전자산 연 기대수익률(%, -5~15). 비어 있으면 null */
	safeAnnualRatePct: number | null;
	/** 계단 모드 단계 수(2~10, 기본 4) */
	steps?: number;
}

export interface EarlyProfitConfig {
	enabled: boolean;
	/** 목표 대비 발동 기준(%, 50~200, 예: 100 = 목표 달성 시). 비어 있으면 null */
	triggerPct: number | null;
	/** 발동 시 안전자산으로 옮길 비중(%, 1~100). 비어 있으면 null */
	shiftPct: number | null;
}

export interface ProtectionConfig {
	glide: GlidePathConfig;
	earlyProfit: EarlyProfitConfig;
}

export const EMPTY_PROTECTION_CONFIG: ProtectionConfig = {
	glide: {
		mode: 'off',
		startStockPct: null,
		endStockPct: null,
		safeAnnualRatePct: null
	},
	earlyProfit: {
		enabled: false,
		triggerPct: null,
		shiftPct: null
	}
};

export interface GlidePoint {
	month: number;
	/** 주식 비중(0~1) */
	stockWeight: number;
	/** 안전자산 비중(0~1, = 1 - stockWeight) */
	safeWeight: number;
}

/** 시뮬레이션 엔진(paths.ts / assumption.ts)에 넘기는 정규화된 보호 규칙 */
export interface PathProtection {
	/** 월별 주식 비중(길이 months+1). 글라이드 패스가 꺼져 있으면 null(=100% 주식) */
	stockWeights: Float64Array | null;
	/** 안전자산 월 수익률(소수) */
	safeMonthlyRate: number;
	/** 조기 달성 이익 실현(꺼져 있으면 null) */
	earlyProfit: {
		triggerAmount: number;
		shiftRatio: number;
	} | null;
}

export interface ProtectionPlanResult {
	/** 실제로 시뮬레이션에 적용할 규칙(둘 다 꺼져 있거나 입력 미완료면 null) */
	active: PathProtection | null;
	/** 글라이드 패스 월별 경로(켜지고 입력이 완비됐을 때만) */
	schedule: GlidePoint[];
	/** 켜져 있지만 비어 있거나 잘못된 입력 안내 */
	missing: string[];
	/** 캐시 키 접미사(active가 null이면 빈 문자열 → G8과 키 동일) */
	keySuffix: string;
}

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const numIn = (v: unknown, lo: number, hi: number): number | null =>
	typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;

export function normalizeProtectionConfig(raw: unknown): ProtectionConfig {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return {
			glide: { ...EMPTY_PROTECTION_CONFIG.glide },
			earlyProfit: { ...EMPTY_PROTECTION_CONFIG.earlyProfit }
		};
	}
	const o = raw as Record<string, unknown>;
	const g =
		o.glide && typeof o.glide === 'object' && !Array.isArray(o.glide)
			? (o.glide as Record<string, unknown>)
			: {};
	const e =
		o.earlyProfit && typeof o.earlyProfit === 'object' && !Array.isArray(o.earlyProfit)
			? (o.earlyProfit as Record<string, unknown>)
			: {};
	const mode: GlideMode = g.mode === 'linear' || g.mode === 'step' ? g.mode : 'off';
	const stepsRaw = numIn(g.steps, 2, 10);
	const glide: GlidePathConfig = {
		mode,
		startStockPct: numIn(g.startStockPct, 0, 100),
		endStockPct: numIn(g.endStockPct, 0, 100),
		safeAnnualRatePct: numIn(g.safeAnnualRatePct, -5, 15),
		...(stepsRaw !== null ? { steps: Math.round(stepsRaw) } : {})
	};
	const earlyProfit: EarlyProfitConfig = {
		enabled: e.enabled === true,
		triggerPct: numIn(e.triggerPct, 50, 200),
		shiftPct: numIn(e.shiftPct, 1, 100)
	};
	return { glide, earlyProfit };
}

/**
 * 저장·잠금 검증용 보호 설정 완전성 검사.
 * 켜져 있는데 필수 값이 비었거나(null/NaN), 종료 주식 비중 > 시작 주식 비중이면 오류 문구를 반환한다.
 * resolveProtection()이 active: null로 떨어지는 불완전·역전 상태를 서버 400 및 잠금 검사에서 차단한다.
 */
export function validateProtectionConfig(c: ProtectionConfig): string | null {
	const g = c.glide;
	const ep = c.earlyProfit;
	const needSafe = g.mode !== 'off' || ep.enabled;
	if (needSafe && (g.safeAnnualRatePct === null || !Number.isFinite(g.safeAnnualRatePct))) {
		return '안전자산 연수익률(%)을 입력해 주세요.';
	}
	if (g.mode !== 'off') {
		if (
			g.startStockPct === null ||
			!Number.isFinite(g.startStockPct) ||
			g.endStockPct === null ||
			!Number.isFinite(g.endStockPct)
		) {
			return '글라이드 패스 시작·종료 주식 비중(%)을 모두 입력해 주세요.';
		}
		if (g.endStockPct > g.startStockPct) {
			return '종료 주식 비중은 시작 주식 비중 이하로 입력해 주세요.';
		}
	}
	if (ep.enabled) {
		if (
			ep.triggerPct === null ||
			!Number.isFinite(ep.triggerPct) ||
			ep.shiftPct === null ||
			!Number.isFinite(ep.shiftPct)
		) {
			return '조기 달성 이익 실현의 발동 기준(%)과 전환 비중(%)을 모두 입력해 주세요.';
		}
	}
	return null;
}

/** 글라이드 패스 또는 조기 이익 실현이 유효하게 켜져 있는지 */
export function isEffectiveProtection(c: ProtectionConfig): boolean {
	return (c.glide.mode !== 'off' || c.earlyProfit.enabled) && validateProtectionConfig(c) === null;
}

export function isDefaultProtectionConfig(cfg: ProtectionConfig | null | undefined): boolean {
	if (!cfg) return true;
	const g = cfg.glide;
	const e = cfg.earlyProfit;
	return (
		g.mode === 'off' &&
		g.startStockPct === null &&
		g.endStockPct === null &&
		g.safeAnnualRatePct === null &&
		g.steps === undefined &&
		!e.enabled &&
		e.triggerPct === null &&
		e.shiftPct === null
	);
}

/**
 * 월별 글라이드 패스 경로 생성(m = 0 .. months).
 * 모든 달에서 stockWeight + safeWeight === 1, [0, 1] 범위, endStockPct <= startStockPct면 단조 비증가.
 */
export function buildGlideSchedule(args: {
	months: number;
	mode: 'linear' | 'step';
	startStockPct: number;
	endStockPct: number;
	steps?: number;
}): GlidePoint[] {
	const months = Math.max(1, Math.floor(args.months));
	const s0 = clamp01(args.startStockPct / 100);
	const s1 = clamp01(args.endStockPct / 100);
	const k = Math.max(2, Math.min(10, Math.round(args.steps ?? 4)));
	const out: GlidePoint[] = [];
	for (let m = 0; m <= months; m++) {
		let t: number;
		if (args.mode === 'linear') {
			t = m / months;
		} else {
			const idx = m === months ? k - 1 : Math.min(k - 1, Math.floor((m * k) / months));
			t = idx / (k - 1);
		}
		const stockWeight = clamp01(s0 + (s1 - s0) * t);
		const safeWeight = 1 - stockWeight;
		out.push({ month: m, stockWeight, safeWeight });
	}
	return out;
}

/**
 * 계획(months, targetNominal)과 사용자 보호 규칙으로 시뮬레이션용 PathProtection을 만든다.
 * - 둘 다 off이면 active=null, keySuffix='' (G8/G9과 비트 단위로 동일).
 * - 켜져 있는데 필수 칸이 비어 있으면 빈 값을 지어내지 않고 missing을 반환한다.
 */
export function resolveProtection(args: {
	config: ProtectionConfig | null | undefined;
	months: number;
	targetNominal: number;
}): ProtectionPlanResult {
	const cfg = normalizeProtectionConfig(args.config);
	const glideOn = cfg.glide.mode !== 'off';
	const earlyOn = cfg.earlyProfit.enabled;
	if (!glideOn && !earlyOn) {
		return { active: null, schedule: [], missing: [], keySuffix: '' };
	}

	const missing: string[] = [];
	if (cfg.glide.safeAnnualRatePct === null) missing.push('안전자산 연수익률');

	let schedule: GlidePoint[] = [];
	let stockWeights: Float64Array | null = null;
	if (glideOn) {
		if (cfg.glide.startStockPct === null) missing.push('시작 주식 비중');
		if (cfg.glide.endStockPct === null) missing.push('종료 주식 비중');
		if (
			cfg.glide.startStockPct !== null &&
			cfg.glide.endStockPct !== null &&
			cfg.glide.endStockPct > cfg.glide.startStockPct
		) {
			missing.push('종료 주식 비중은 시작 비중 이하');
		}
	}
	if (earlyOn) {
		if (cfg.earlyProfit.triggerPct === null) missing.push('조기 달성 발동 기준');
		if (cfg.earlyProfit.shiftPct === null) missing.push('안전자산 전환 비중');
	}

	if (missing.length > 0 || args.months < 1) {
		return { active: null, schedule: [], missing, keySuffix: '' };
	}

	if (glideOn) {
		schedule = buildGlideSchedule({
			months: args.months,
			mode: cfg.glide.mode as 'linear' | 'step',
			startStockPct: cfg.glide.startStockPct as number,
			endStockPct: cfg.glide.endStockPct as number,
			steps: cfg.glide.steps
		});
		stockWeights = new Float64Array(schedule.length);
		for (let i = 0; i < schedule.length; i++) stockWeights[i] = schedule[i].stockWeight;
	}

	const safeMonthlyRate = annualToMonthly((cfg.glide.safeAnnualRatePct as number) / 100);
	const earlyProfit = earlyOn
		? {
				triggerAmount: args.targetNominal * ((cfg.earlyProfit.triggerPct as number) / 100),
				shiftRatio: clamp01((cfg.earlyProfit.shiftPct as number) / 100)
			}
		: null;

	const keyParts = [
		glideOn
			? 'gp:' +
				cfg.glide.mode +
				':' +
				cfg.glide.startStockPct +
				'->' +
				cfg.glide.endStockPct +
				':' +
				(cfg.glide.steps ?? 4)
			: 'gp:off',
		earlyOn ? 'ep:' + cfg.earlyProfit.triggerPct + '/' + cfg.earlyProfit.shiftPct : 'ep:off',
		'sr:' + cfg.glide.safeAnnualRatePct
	];

	return {
		active: { stockWeights, safeMonthlyRate, earlyProfit },
		schedule,
		missing: [],
		keySuffix: keyParts.join(',')
	};
}

/**
 * 단일 경로 시뮬레이션(조기 달성 트리거 최대 1회 발동 검증·테스트용 순수 함수).
 * paths.ts·assumption.ts와 동일한 월별 수익 적용 순서(성장 후 월말 적립).
 */
export function runProtectedPath(args: {
	returns: ArrayLike<number>;
	start: number;
	monthly: number;
	protection: PathProtection;
}): {
	finalValue: number;
	maxDrawdown: number;
	triggerCount: number;
	triggerMonth: number | null;
} {
	const { returns, start, monthly, protection } = args;
	let v = start;
	let nav = 1;
	let peak = 1;
	let worst = 0;
	let triggered = false;
	let triggerCount = 0;
	let triggerMonth: number | null = null;
	let safeFloor = 0;

	for (let m = 1; m <= returns.length; m++) {
		const schedStock = protection.stockWeights ? protection.stockWeights[m] : 1;
		const stockW = triggered ? Math.min(schedStock, 1 - safeFloor) : schedStock;
		const effG = stockW * (1 + returns[m - 1]) + (1 - stockW) * (1 + protection.safeMonthlyRate);
		v = v * effG + monthly;
		nav *= effG;
		if (nav > peak) peak = nav;
		else if (1 - nav / peak > worst) worst = 1 - nav / peak;
		if (!triggered && protection.earlyProfit && v >= protection.earlyProfit.triggerAmount) {
			triggered = true;
			triggerCount += 1;
			triggerMonth = m;
			safeFloor = protection.earlyProfit.shiftRatio;
		}
	}

	return { finalValue: v, maxDrawdown: worst, triggerCount, triggerMonth };
}
