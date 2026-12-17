/**
 * 목표 전략 화면에 보여 줄 값을 한 번에 만든다(G4). 순수 함수 — 입력 글자 → 화면 문구·숫자.
 * 계산은 G2(goal·verdict·warnings)·G3(cost·netRequired)·assumption을 이어 붙일 뿐이고, 여기서 새 숫자를 지어내지 않는다.
 * G8: 과거 데이터(return_series)가 준비되면 달성 확률(범위)·판정·경로 차트·하위 5%·전략 비교를 과거 분포(블록 부트스트랩·같은 길이 구간)로 바꾼다.
 *     표가 없거나 비었으면(승인·적용 전) 지금처럼 '과거 데이터 준비 중'과 가정 기준 그림 그대로다. 판단 보류면 확률을 숨기고 이유를 쓴다.
 *     무거운 계산(10,000경로)은 웹 워커가 하고(sim/client.ts), 이 함수는 결과(run)가 지금 요청과 같을 때만 쓴다(순수 함수 유지).
 */
import { formatWon } from '$lib/format/money';
import type { MissingInput } from './cost';
import { simulateAssumed, sampleMonths, type AssetAssumption, type FanPoint } from './assumption';
import {
	computeNet,
	missingNetInputs,
	TAX_RULES_2026,
	type AssetClass,
	type NetPlan,
	type NetResult
} from './cost';
import {
	EMPTY_FORM,
	parseGoalForm,
	type FieldErrors,
	type FieldKey,
	type GoalFormRaw,
	type ParsedGoal
} from './form';
import { analyzeGoal, type GoalAnalysis } from './goal';
import { futureValue, krwRateFromUsd, principalOf, requiredCagr, type Ymd } from './math';
import { FX_SERIES_KEY, seriesKeyForHolding } from './returnSeries';
import { resolveProtection, type GlidePoint, type ProtectionConfig } from './glidePath';
import {
	computeWeightAdjustment,
	fxInputFromLevels,
	type FactorInputs,
	type WeightAdjustment,
	type WeightConfig,
	type WeightRegistry
} from './weights';
import type { HistoryRequest, HistoryRun } from './sim/engine';
import { quantile, shareAtLeast } from './sim/paths';
import {
	planHistory,
	type GoalSeriesState,
	type HistoryPlan,
	type TriedSeries,
	type UsedSeries
} from './sim/plan';
import { requiredGrossRate, requiredMonthlyNet } from './netRequired';
import {
	breachShareOf,
	conservativeStockRate,
	judgeRequiredReturn,
	lossLimitCheck,
	LOSS_LIMIT_EXCLUDE_SHARE,
	type HistoricalDistribution,
	type Verdict
} from './verdict';
import { buildGoalWarnings, EMERGENCY_MIN_MONTHS, type GoalWarning } from './warnings';

export type { GoalSeriesState, HistoryPlan, UsedSeries, TriedSeries };

export interface HoldingChoice {
	id: string;
	name: string;
	ticker: string | null;
	currency: 'KRW' | 'USD';
	/** 최신가×수량(달러는 오늘 환율 반영). 가격이나 환율이 없으면 null */
	valueKrw: number | null;
}

export type KpiState = 'value' | 'need' | 'pending' | 'blocked';
export interface KpiCell {
	state: KpiState;
	text: string;
	foot: string;
	/** 값 색: 오름 빨강·내림 파랑 규칙. 해당 없으면 없음 */
	tone?: 'up' | 'down';
	/** 달성 확률 범위(0~1): 부트스트랩·구간 방식 값과 신뢰 범위 */
	range?: { lo: number; hi: number; boot: number; windows: number };
}

export type StrategyKey = 'lump' | 'dca' | 'coresat';
export type StrategyState = 'ok' | 'excluded' | 'unchecked' | 'needs_input';
export interface StrategyRow {
	key: StrategyKey;
	label: string;
	state: StrategyState;
	/** 낸 돈(원금) */
	principal: number | null;
	/** 가정 기준 중간 경로·나쁜 쪽(하위 5%) 만기 금액 */
	medianFinal: number | null;
	worstFinal: number | null;
	/** 중간 경로 세후·비용 후 금액(비용 입력이 모두 있을 때) */
	netFinal: number | null;
	/** 중간 경로가 목표 금액보다 얼마나 높은지(−면 모자람). 비율 */
	gapToTarget: number | null;
	breachShare: number | null;
	/** 회색 행이나 빈 칸의 이유 */
	reason: string | null;
}

export interface FanModel {
	points: FanPoint[];
	/** 월별 낸 돈(점선) — points와 같은 달 */
	principal: number[];
	target: number;
	months: number;
	/** assumed = 사용자 가정, history = 과거 데이터(블록 부트스트랩) */
	basis: 'assumed' | 'history';
}

export type GoalViewStatus = 'empty' | 'incomplete' | 'error' | 'ok';

export interface GoalView {
	status: GoalViewStatus;
	errors: FieldErrors;
	/** 아직 안 넣은 필수 칸(이름) */
	missing: string[];
	/** 분석이 실패한 이유 문구 */
	problem: string | null;
	assetClass: AssetClass;
	horizonText: string | null;
	months: number | null;
	targetText: string | null;
	kpi: { required: KpiCell; probability: KpiCell; worst: KpiCell };
	verdict: Verdict | null;
	/** 과거 데이터 선택·판단 보류 결과(출처 기록·보류 이유 표시용) */
	history: HistoryPlan;
	/** 워커에 보낼 계산 요청(준비됐을 때만). 결과는 다음 호출의 run으로 들어온다 */
	historyRequest: HistoryRequest | null;
	fan: FanModel | null;
	fanNeed: string | null;
	strategies: StrategyRow[];
	waterfall: Extract<NetResult, { status: 'ok' }> | null;
	costsNeed: MissingInput[];
	monthlyNeed: { text: string; foot: string } | null;
	warnings: GoalWarning[];
	/** G9 가중치 조정·기여도 */
	weights: WeightAdjustment;
	/** G12 글라이드 패스 + 조기 달성 이익 실현 요약 */
	protection: {
		active: boolean;
		schedule: GlidePoint[];
		missing: string[];
		earlyTriggerShare: number | null;
	};
}

const MINUS = '\u2212';

export function krwText(n: number): string {
	const f = formatWon(n);
	return f.abbreviated && f.unit === '원' ? f.text + ' 원' : f.text + f.unit;
}

export function pctText(r: number, digits = 1): string {
	const v = Math.round(r * 100 * 10 ** digits) / 10 ** digits;
	const s = Math.abs(v)
		.toFixed(digits)
		.replace(/\.0+$/, '')
		.replace(/(\.\d*?)0+$/, '$1');
	return (v < 0 ? MINUS : '') + s + '%';
}

function horizonLabel(months: number): string {
	const y = Math.floor(months / 12);
	const m = months % 12;
	return [y > 0 ? y + '년' : '', m > 0 ? m + '개월' : ''].filter(Boolean).join(' ');
}

const PROBLEM: Record<string, string> = {
	INVALID_DATE: '목표일 형식이 맞지 않아요.',
	NOT_FUTURE: '목표일은 오늘보다 뒤여야 해요.',
	UNDER_ONE_MONTH: '목표일은 한 달 이상 뒤여야 해요.',
	INVALID_INPUT: '입력한 값을 다시 확인해 주세요.',
	INFLATION_MISSING:
		'오늘 구매력 기준 목표는 물가 상승률이 필요해요. 한국 물가는 직접 넣어 주세요.',
	NO_CAPITAL: '시작 금액이나 월 적립 중 하나는 0보다 커야 해요.'
};

const NEED: KpiCell = { state: 'need', text: '입력 필요', foot: '' };

const PENDING_PROB: KpiCell = {
	state: 'pending',
	text: '과거 데이터 준비 중',
	foot: '과거 수익률 데이터가 들어오면 범위로 보여 드려요'
};

const CALC_PROB: KpiCell = {
	state: 'pending',
	text: '계산 중',
	foot: '과거 데이터로 경로를 계산하고 있어요'
};

/** 판단 보류 이유 문구(N4·R5) */
export const HOLD_REASON_TEXT: Record<string, string> = {
	SHORT_HISTORY: '과거 기간이 10년보다 짧아요',
	FLAGGED_OVER_2PCT: '출처 간 값 차이가 큰 달이 2%를 넘어요',
	STALE: '데이터가 2개월 넘게 갱신되지 않았어요',
	FEW_INDEPENDENT_WINDOWS: '목표 기간에 비해 겹치지 않는 과거 구간이 3개보다 적어요',
	FX_HOLD: '환율 데이터가 판단 보류예요',
	FX_MISSING: '환율 데이터가 아직 없어요',
	NOT_LOADED: '과거 데이터가 아직 없어요',
	GAPS: '빠진 달이 많아 연속된 과거 구간을 만들 수 없어요'
};

const CORESAT_BLOCKED: Record<string, string> = {
	SETTINGS: '위성 비중·종목 할인폭을 넣으면 과거 데이터로 계산돼요',
	NO_HOLDING: '대상 종목(위성)을 고르면 과거 데이터로 계산돼요',
	HOLDING_HOLD: '고른 종목의 과거 데이터가 판단 보류라 계산하지 않아요',
	CORE_HOLD: '기준 지수의 과거 데이터가 판단 보류라 계산하지 않아요',
	NO_OVERLAP: '지수와 종목의 과거 기간이 겹치지 않아요'
};

function holdKpi(tried: readonly TriedSeries[]): KpiCell {
	const first = tried[0];
	const why = first ? (HOLD_REASON_TEXT[first.reasons[0]] ?? '') : '';
	return {
		state: 'blocked',
		text: '판단 보류',
		foot: (why ? why + ' · ' : '') + '기준 지수로도 판단할 수 없어 확률을 숨겼어요'
	};
}

/** 0~1 범위를 정수 %로. 양끝이 같으면 하나로 */
export function rangeText(lo: number, hi: number): string {
	const a = Math.round(lo * 100);
	const b = Math.round(hi * 100);
	return a === b ? '약 ' + a + '%' : a + '~' + b + '%';
}

function probFoot(used: UsedSeries, fallbackFrom: TriedSeries | null, costs: boolean): string {
	const parts = [
		used.name + ' ' + used.from + '~' + used.to + '(' + used.historyMonths + '개월)',
		costs ? '수수료·세금 반영' : '수수료·세금을 넣기 전'
	];
	if (!used.dividendsIncluded) parts.push('배당 미포함');
	if (fallbackFrom)
		parts.unshift(
			'대체: 지수 기준(' +
				fallbackFrom.name +
				' — ' +
				(HOLD_REASON_TEXT[fallbackFrom.reasons[0]] ?? '판단 보류') +
				')'
		);
	return parts.join(' · ');
}

const EMPTY_KPI = {
	required: { ...NEED, foot: '목표일·목표·시작 금액·월 적립을 넣으면 계산돼요' },
	probability: PENDING_PROB,
	worst: { ...NEED, foot: '기대 연수익률과 변동성 가정을 넣으면 보여 드려요' }
} as const;

const CORE_LABELS: Record<string, string> = {
	targetDate: '목표일',
	target: '목표',
	start: '시작 금액',
	monthly: '월 적립'
};

export function buildGoalView(args: {
	raw: GoalFormRaw;
	today: Ymd;
	holdings: readonly HoldingChoice[];
	/** /goal 서버가 넘긴 과거 시리즈(없으면 unavailable → 준비 중) */
	series?: GoalSeriesState;
	/** 워커가 돌려준 계산 결과(지금 요청과 key가 같을 때만 쓴다) */
	run?: HistoryRun | null;
	/** 고른 종목의 시계열을 받아 오는 중이면 그 키(G8 L-3: 종목 시계열은 고를 때만 받는다) */
	seriesLoading?: string | null;
	/** G9 가중치 설정·레지스트리·지표 입력(전부 기본이면 G8과 동일) */
	weights?: WeightConfig | null;
	weightRegistry?: WeightRegistry;
	factorInputs?: FactorInputs;
	/** G12 글라이드 패스 + 조기 달성 이익 실현(기본 off면 G8/G9과 동일) */
	protection?: ProtectionConfig | null;
}): GoalView {
	const { raw, today, holdings } = args;
	const series: GoalSeriesState = args.series ?? { status: 'unavailable' };
	const run = args.run ?? null;
	const { parsed: p, errors } = parseGoalForm(raw);
	const holding = holdings.find((h) => h.id === raw.holdingId) ?? null;
	const assetClass: AssetClass = holding
		? holding.currency === 'USD'
			? 'overseas_stock'
			: 'domestic_stock'
		: raw.assetClass;

	// G9: 기대수익률(원화 기준)·변동성에 가중치 조정 적용(모두 0이면 기준값 그대로)
	const fxChangeMissing = assetClass === 'overseas_stock' && p.fxChange === null;
	const baseKrwRate =
		p.expectedRate === null
			? null
			: assetClass === 'overseas_stock'
				? p.fxChange === null
					? null
					: krwRateFromUsd(p.expectedRate, p.fxChange)
				: p.expectedRate;
	const mergedInputs: FactorInputs = { ...(args.factorInputs ?? {}) };
	if (mergedInputs.fx === undefined && series.status === 'ready') {
		const fxS = series.series.find((s) => s.series_key === FX_SERIES_KEY);
		if (fxS) mergedInputs.fx = fxInputFromLevels(fxS.levels, fxS.last_month);
	}
	const weightAdj = computeWeightAdjustment({
		baseReturn: baseKrwRate,
		baseVolatility: p.volatility,
		registry: args.weightRegistry,
		config: args.weights,
		inputs: mergedInputs
	});
	const krwRate = weightAdj.adjustedReturn;
	const effVol = weightAdj.adjustedVolatility;

	const base: GoalView = {
		status: 'empty',
		errors,
		missing: [],
		problem: null,
		assetClass,
		horizonText: null,
		months: null,
		targetText: null,
		kpi: { ...EMPTY_KPI },
		verdict: null,
		history: { status: series.status === 'ready' ? 'empty' : series.status },
		historyRequest: null,
		fan: null,
		fanNeed: null,
		strategies: [],
		waterfall: null,
		costsNeed: [],
		monthlyNeed: null,
		warnings: [],
		weights: weightAdj,
		protection: { active: false, schedule: [], missing: [], earlyTriggerShare: null }
	};

	const coreMissing = (['targetDate', 'target', 'start', 'monthly'] as const).filter(
		(k) => p[k] === null
	);
	const anyCore = coreMissing.length < 4 || raw.targetValue !== '' || raw.targetDate !== '';
	if (!anyCore && Object.keys(errors).length === 0) return base;

	if (coreMissing.length > 0) {
		return {
			...base,
			status: 'incomplete',
			missing: coreMissing.map((k) => CORE_LABELS[k]),
			kpi: {
				...EMPTY_KPI,
				required: {
					...NEED,
					foot: coreMissing.map((k) => CORE_LABELS[k]).join('·') + '을(를) 넣어 주세요'
				}
			}
		};
	}

	const start = p.start as number;
	const monthly = p.monthly as number;
	const targetDate = p.targetDate as string;
	const target = p.target as NonNullable<ParsedGoal['target']>;

	// krwRate·fxChangeMissing은 위에서 G9 가중치 조정과 함께 계산했다(가중치 0이면 기준값 그대로).

	const analysis: GoalAnalysis = analyzeGoal({
		asOf: today,
		targetDate,
		start,
		monthly,
		target,
		inflation: p.inflation,
		assumedAnnualRate: krwRate
	});

	const fxMissing = holding !== null && holding.currency === 'USD' && holding.valueKrw === null;
	const inflationMissing = target.real === true && p.inflation === null;

	if (!analysis.ok) {
		const problem = PROBLEM[analysis.reason] ?? PROBLEM.INVALID_INPUT;
		return {
			...base,
			status: 'error',
			problem,
			kpi: {
				...EMPTY_KPI,
				required: { state: 'blocked', text: '계산할 수 없어요', foot: problem }
			},
			warnings: buildGoalWarnings({
				horizonMonths: null,
				fundsNeededWithin3y: p.needsWithin3y,
				emergency: { cash: p.cash, monthlyExpense: p.monthlyExpense },
				emergencyMinMonths: p.emergencyMinMonths ?? EMERGENCY_MIN_MONTHS,
				fxMissing,
				inflationMissing
			})
		};
	}

	const months = analysis.months;
	const startMonth = Number(today.slice(5, 7));
	const planBase = {
		startMonth,
		dividendOrigin: p.dividendOrigin,
		otherDividendRate: p.otherDividendRate,
		start,
		monthly,
		months,
		dividendYield: p.dividendYield,
		assetClass,
		sellYears: p.sellYears,
		otherRealizedByYear: p.otherRealizedByYear,
		otherFinancialIncomeAnnual: p.otherFinancialIncome,
		costs: p.costs,
		rules: TAX_RULES_2026
	};
	const costMissing = missingNetInputs(planBase);
	const costsComplete = costMissing.length === 0;
	const netAt = (over: Partial<NetPlan> & { grossAnnualRate: number }): NetResult =>
		computeNet({ ...planBase, ...over });
	/**
	 * 세후·비용 후 금액은 화면에 보이는 '중간 경로'(시뮬레이션 중앙값)에서 계산한다(M-1).
	 * 중앙값 금액에 정확히 닿는 일정한 연 수익률을 찾아 같은 세금·비용 계산에 넣는다.
	 * 그래서 세전 값(waterfall 첫 줄·grossEnd) = 표에 보이는 중간 경로이고, 비용·세금이 0 이상이면 세후 ≤ 중간 경로다.
	 */
	const netAtMedian = (s: number, m: number, medianFinal: number): NetResult | null => {
		const eq = requiredCagr({ start: s, monthly: m, months, target: medianFinal });
		if (!eq.ok) return null;
		return netAt({ start: s, monthly: m, grossAnnualRate: eq.rate });
	};

	// 필요 수익률 KPI + 판정 입력
	let requiredGross: number | null = null;
	let requiredKpi: KpiCell;
	const realNote =
		analysis.requiredRealCagr !== null && analysis.requiredNominalCagr !== null
			? ' · 물가를 뺀 실질 ' + pctText(analysis.requiredRealCagr)
			: '';
	if (analysis.unreachable) {
		requiredKpi = {
			state: 'blocked',
			text: '연 1000% 이상',
			foot: '이 기간·금액으로는 닿기 어려워요. 목표나 적립을 다시 확인해 주세요'
		};
	} else if (costsComplete) {
		const g = requiredGrossRate({ plan: planBase, targetNet: analysis.targetNominal });
		if (g.ok) {
			requiredGross = g.rate;
			requiredKpi = {
				state: 'value',
				text: g.alreadyMet ? '연 0% 이하' : '연 ' + pctText(g.rate),
				foot: '수수료·세금을 뺀 뒤 목표에 닿으려면 세전으로 필요한 수익률' + realNote
			};
		} else {
			requiredKpi = {
				state: 'blocked',
				text: g.reason === 'UNREACHABLE' ? '연 1000% 이상' : '계산할 수 없어요',
				foot: '비용·세금을 넣은 계산이 닿지 않아요. 입력을 확인해 주세요'
			};
		}
	} else {
		requiredGross = analysis.requiredNominalCagr;
		requiredKpi = {
			state: 'value',
			text:
				analysis.requiredNominalCagr === null
					? '계산할 수 없어요'
					: analysis.alreadyMet
						? '연 0% 이하'
						: '연 ' + pctText(analysis.requiredNominalCagr),
			foot: '수수료·세금을 넣기 전 값이에요. 넣으면 더 높아져요' + realNote
		};
	}

	// 과거 데이터(G8) — 어떤 시리즈로 볼지 고르고(판단 보류 R5), 엔진 결과가 지금 요청과 같을 때만 쓴다
	const holdingKey = holding ? seriesKeyForHolding(holding) : null;
	const satellite =
		p.satelliteWeight !== null && p.stockDiscount !== null
			? { weight: p.satelliteWeight, discount: p.stockDiscount }
			: null;
	const protPlan = resolveProtection({
		config: args.protection,
		months,
		targetNominal: analysis.targetNominal
	});
	const plan = planHistory({
		state: series,
		holdingKey,
		assetClass,
		months,
		start,
		monthly,
		satellite,
		weightShift: weightAdj.active
			? { returnPp: weightAdj.totalReturnPp, volPp: weightAdj.totalVolPp }
			: null,
		protection: protPlan.active ? { active: protPlan.active, keySuffix: protPlan.keySuffix } : null
	});
	// 고른 종목 시계열을 받는 중이면 지수 대체 결과를 잠깐 보여 주지 않는다(깜빡임·오해 방지)
	const loadingHolding = holdingKey !== null && args.seriesLoading === holdingKey;
	const matched =
		!loadingHolding && plan.status === 'ready' && run && run.key === plan.request.key ? run : null;
	const histRun = matched?.boot ? matched : null;
	// 엔진이 경로를 하나도 못 만들었으면(연속 구간 없음) '계산 중'에 멈추지 않고 보류로 보인다(G8 L-1 안전망)
	const emptyRun = matched !== null && !matched.boot;
	const historyRequest = plan.status === 'ready' && !loadingHolding ? plan.request : null;

	let distribution: HistoricalDistribution | null = null;
	if (emptyRun)
		distribution = {
			p50: Number.NaN,
			p75: Number.NaN,
			windows: 0,
			hold: { hold: true, reasons: ['GAPS'] }
		};
	else if (plan.status === 'hold') {
		const reasons = [...new Set(plan.tried.flatMap((t) => t.reasons))];
		distribution = { p50: Number.NaN, p75: Number.NaN, windows: 0, hold: { hold: true, reasons } };
	} else if (histRun?.windows) {
		distribution = {
			p50: quantile(histRun.windows.cagrSorted, 0.5),
			p75: quantile(histRun.windows.cagrSorted, 0.75),
			windows: histRun.windows.n
		};
	}
	const verdict = judgeRequiredReturn({
		required: requiredGross,
		distribution,
		manual: null,
		costsIncluded: costsComplete
	});

	// 달성 확률(범위): 세후 목표에 닿는 세전 만기 금액(G*) 이상인 경로 비율.
	// 세후 금액은 같은 계획에서 만기 금액이 클수록 커지므로 이 비율 = 모든 경로에 비용·세금을 넣은 뒤 목표에 닿는 비율(M-1과 같은 대응).
	let probabilityKpi: KpiCell = PENDING_PROB;
	if (loadingHolding) probabilityKpi = CALC_PROB;
	else if (emptyRun)
		probabilityKpi = {
			state: 'blocked',
			text: '판단 보류',
			foot: HOLD_REASON_TEXT.GAPS + ' · 확률을 숨겼어요'
		};
	else if (plan.status === 'hold') probabilityKpi = holdKpi(plan.tried);
	else if (plan.status === 'ready' && !histRun) probabilityKpi = CALC_PROB;
	else if (plan.status === 'ready' && histRun?.boot) {
		if (requiredGross === null)
			probabilityKpi = {
				state: 'blocked',
				text: '계산할 수 없어요',
				foot: '목표에 필요한 수익률을 계산할 수 없어 확률을 낼 수 없어요'
			};
		else {
			const gStar = futureValue({ start, monthly, annualRate: requiredGross, months });
			const pb = shareAtLeast(histRun.boot.dcaSorted, gStar);
			const pw = histRun.windows ? shareAtLeast(histRun.windows.dcaSorted, gStar) : pb;
			const hw = 1.96 * Math.sqrt((pb * (1 - pb)) / plan.used.independent);
			const lo = Math.max(0, Math.min(pb, pw) - hw);
			const hi = Math.min(1, Math.max(pb, pw) + hw);
			probabilityKpi = {
				state: 'value',
				text: rangeText(lo, hi),
				foot: probFoot(plan.used, plan.fallbackFrom, costsComplete),
				range: { lo, hi, boot: pb, windows: pw }
			};
		}
	}

	// 필요 월 적립(내 가정 수익률일 때)
	let monthlyNeed: GoalView['monthlyNeed'] = null;
	if (krwRate !== null && !analysis.unreachable) {
		if (costsComplete) {
			const noMonthly: Omit<NetPlan, 'monthly' | 'grossAnnualRate'> = planBase;
			const m = requiredMonthlyNet({
				plan: { ...noMonthly, grossAnnualRate: krwRate },
				targetNet: analysis.targetNominal
			});
			if (m.ok)
				monthlyNeed = {
					text: m.alreadyMet ? '0원' : krwText(m.monthly),
					foot: '연 ' + pctText(krwRate) + ' 가정, 수수료·세금을 뺀 뒤 목표에 닿는 월 적립액'
				};
		} else if (analysis.requiredMonthlyAtAssumed !== null) {
			monthlyNeed = {
				text: krwText(analysis.requiredMonthlyAtAssumed),
				foot: '연 ' + pctText(krwRate) + ' 가정, 수수료·세금을 넣기 전 값'
			};
		}
	}

	// 경로와 전략 비교: 과거 데이터가 준비됐으면 과거 분포(블록 부트스트랩), 아니면 사용자 가정
	const needAssump: string[] = [];
	if (p.expectedRate === null) needAssump.push('기대 연수익률');
	if (p.volatility === null) needAssump.push('연 변동성');
	if (fxChangeMissing) needAssump.push('환율 연 변화');
	const strategies: StrategyRow[] = [];
	let earlyTriggerShare: number | null = histRun?.boot?.earlyTriggerShare ?? null;
	let fan: FanModel | null = null;
	let fanNeed: string | null = null;
	let worstKpi: KpiCell = {
		...NEED,
		foot: needAssump.join('·') + ' 가정을 넣으면 보여 드려요'
	};
	let waterfall: GoalView['waterfall'] = null;
	const limit = p.lossLimit;
	const target$ = analysis.targetNominal;

	const rowOf = (
		key: StrategyKey,
		label: string,
		s: number,
		m: number,
		median: number,
		worst: number,
		drawdowns: ArrayLike<number>
	): StrategyRow => {
		const share = limit === null ? null : breachShareOf(Array.from(drawdowns), limit);
		const check = lossLimitCheck(share);
		let state: StrategyState = 'unchecked';
		let reason: string | null = limit === null ? '최대 손실 한도를 넣으면 확인해 드려요' : null;
		if (check.status === 'excluded') {
			state = 'excluded';
			reason =
				'손실 한도(' +
				pctText(limit as number, 0) +
				')를 넘는 경로가 ' +
				pctText(check.breachShare, 0) +
				'예요(기준 ' +
				pctText(LOSS_LIMIT_EXCLUDE_SHARE, 0) +
				')';
		} else if (check.status === 'ok') state = 'ok';
		let netFinal: number | null = null;
		if (costsComplete) {
			const n = netAtMedian(s, m, median);
			if (n && n.status === 'ok') netFinal = n.netEnd;
		}
		return {
			key,
			label,
			state,
			principal: principalOf(s, m, months),
			medianFinal: median,
			worstFinal: worst,
			netFinal,
			gapToTarget: median / target$ - 1,
			breachShare: share,
			reason
		};
	};
	const blank = (key: StrategyKey, label: string, reason: string): StrategyRow => ({
		key,
		label,
		state: 'needs_input',
		principal: null,
		medianFinal: null,
		worstFinal: null,
		netFinal: null,
		gapToTarget: null,
		breachShare: null,
		reason
	});
	const prin = principalOf(start, monthly, months);
	const fanFrom = (points: FanPoint[], basis: FanModel['basis']): FanModel => ({
		points,
		principal: sampleMonths(months).map((mm) => principalOf(start, monthly, mm)),
		target: target$,
		months,
		basis
	});

	const historyMode = !!histRun?.boot && plan.status === 'ready';
	if (histRun?.boot && plan.status === 'ready') {
		const b = histRun.boot;
		const lumpRow =
			start > 0
				? rowOf(
						'lump',
						'거치식',
						start,
						0,
						quantile(b.lumpSorted, 0.5),
						quantile(b.lumpSorted, 0.05),
						b.drawdowns
					)
				: blank('lump', '거치식', '시작 금액이 있어야 계산돼요');
		const dcaRow = rowOf('dca', '적립식', start, monthly, b.final.p50, b.final.p5, b.drawdowns);
		const cs = histRun.coresat?.boot;
		const coreRow =
			plan.coresat.status === 'ready' && cs
				? rowOf('coresat', '코어·위성', start, monthly, cs.final.p50, cs.final.p5, cs.drawdowns)
				: blank(
						'coresat',
						'코어·위성',
						CORESAT_BLOCKED[plan.coresat.status === 'blocked' ? plan.coresat.reason : 'SETTINGS'] ??
							CORESAT_BLOCKED.SETTINGS
					);
		strategies.push(lumpRow, dcaRow, coreRow);
		fan = fanFrom(b.points, 'history');
		worstKpi = {
			state: 'value',
			text: krwText(b.final.p5),
			foot: '과거 데이터 기준 하위 5% 경로 · 낸 돈 ' + krwText(prin),
			tone: b.final.p5 < prin ? 'down' : undefined
		};
		if (costsComplete) {
			const n = netAtMedian(start, monthly, b.final.p50);
			if (n && n.status === 'ok') waterfall = n;
		}
	} else if (needAssump.length === 0 && krwRate !== null && effVol !== null) {
		const idx: AssetAssumption = { weight: 1, annualRate: krwRate, volatility: effVol };
		const mkRow = (
			key: StrategyKey,
			label: string,
			s: number,
			m: number,
			assets: AssetAssumption[]
		): StrategyRow => {
			const sim = simulateAssumed({
				start: s,
				monthly: m,
				months,
				assets,
				protection: protPlan.active
			});
			if (!sim.ok) return blank(key, label, '가정 값을 다시 확인해 주세요');
			return rowOf(key, label, s, m, sim.run.final.p50, sim.run.final.p5, sim.run.drawdowns);
		};
		const lump =
			start > 0
				? mkRow('lump', '거치식', start, 0, [idx])
				: blank('lump', '거치식', '시작 금액이 있어야 계산돼요');
		const dca = mkRow('dca', '적립식', start, monthly, [idx]);

		let core: StrategyRow;
		const w = p.satelliteWeight;
		const stockRate =
			p.stockDiscount === null ? null : conservativeStockRate(krwRate, p.stockDiscount);
		if (w === null || p.stockVol === null || stockRate === null) {
			const need: string[] = [];
			if (p.stockDiscount === null || stockRate === null) need.push('종목 할인폭');
			if (p.stockVol === null) need.push('종목 변동성');
			if (w === null) need.push('위성 비중');
			core = blank('coresat', '코어·위성', need.join('·') + '을(를) 넣으면 계산돼요');
		} else {
			core = mkRow('coresat', '코어·위성', start, monthly, [
				{ weight: 1 - w, annualRate: krwRate, volatility: effVol },
				{ weight: w, annualRate: stockRate, volatility: p.stockVol }
			]);
		}
		strategies.push(lump, dca, core);

		// 경로 차트와 KPI는 사용자의 계획(적립식)
		const sim = simulateAssumed({
			start,
			monthly,
			months,
			assets: [idx],
			protection: protPlan.active
		});
		if (sim.ok) {
			if (earlyTriggerShare === null && sim.run.earlyTriggerShare !== undefined)
				earlyTriggerShare = sim.run.earlyTriggerShare;
			fan = fanFrom(sim.run.points, 'assumed');
			const worst = sim.run.final.p5;
			worstKpi = {
				state: 'value',
				text: krwText(worst),
				foot: '가정 기준 하위 5% 경로 · 낸 돈 ' + krwText(prin),
				tone: worst < prin ? 'down' : undefined
			};
			// 손에 남는 돈: 경로 차트·적립식 행과 같은 시뮬레이션 중앙값에서 시작한다
			if (costsComplete) {
				const n = netAtMedian(start, monthly, sim.run.final.p50);
				if (n && n.status === 'ok') waterfall = n;
			}
		}
	} else {
		fanNeed = needAssump.join('·') + ' 가정을 넣으면 경로가 그려져요';
	}

	const warnings = buildGoalWarnings({
		horizonMonths: months,
		fundsNeededWithin3y: p.needsWithin3y,
		emergency: { cash: p.cash, monthlyExpense: p.monthlyExpense },
		emergencyMinMonths: p.emergencyMinMonths ?? EMERGENCY_MIN_MONTHS,
		unreachable: analysis.unreachable,
		alreadyMet: analysis.alreadyMet,
		fxMissing,
		inflationMissing,
		costsMissing: !costsComplete,
		comprehensiveTaxRisk: waterfall?.comprehensiveTaxRisk ?? false,
		// 과거 데이터 모드에서는 같은 달 환율이 이미 들어 있어 '환율 연 변화' 가정 안내가 필요 없다(G8 N-2)
		fxChangeMissing: fxChangeMissing && !historyMode
	});

	return {
		...base,
		status: 'ok',
		horizonText: horizonLabel(months),
		months,
		targetText: krwText(analysis.targetNominal),
		kpi: { required: requiredKpi, probability: probabilityKpi, worst: worstKpi },
		verdict,
		history: plan,
		historyRequest,
		fan,
		fanNeed,
		strategies,
		waterfall,
		costsNeed: fxChangeMissing && !historyMode ? [...costMissing, 'fx_change'] : costMissing,
		monthlyNeed,
		warnings,
		protection: {
			active: protPlan.active !== null,
			schedule: protPlan.schedule,
			missing: protPlan.missing,
			earlyTriggerShare
		}
	};
}

export { EMPTY_FORM };
export type { FieldKey };
