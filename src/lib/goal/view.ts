/**
 * 목표 전략 화면에 보여 줄 값을 한 번에 만든다(G4). 순수 함수 — 입력 글자 → 화면 문구·숫자.
 * 계산은 G2(goal·verdict·warnings)·G3(cost·netRequired)·assumption을 이어 붙일 뿐이고, 여기서 새 숫자를 지어내지 않는다.
 * 과거 데이터(G7b return_series)가 아직 없으므로 달성 확률 칸은 '과거 데이터 준비 중'이고, 판정은 분포가 들어오면(returns.ready) 켜진다.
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
import { krwRateFromUsd, principalOf, requiredCagr, type Ymd } from './math';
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

/** G7b(return_series) 계약 자리. 지금은 항상 unavailable — 분포가 들어오면 판정이 켜진다. */
export type ReturnDataState =
	| { status: 'unavailable' }
	| { status: 'ready'; distribution: HistoricalDistribution };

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
	fan: FanModel | null;
	fanNeed: string | null;
	strategies: StrategyRow[];
	waterfall: Extract<NetResult, { status: 'ok' }> | null;
	costsNeed: MissingInput[];
	monthlyNeed: { text: string; foot: string } | null;
	warnings: GoalWarning[];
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
	returns: ReturnDataState;
}): GoalView {
	const { raw, today, holdings, returns } = args;
	const { parsed: p, errors } = parseGoalForm(raw);
	const holding = holdings.find((h) => h.id === raw.holdingId) ?? null;
	const assetClass: AssetClass = holding
		? holding.currency === 'USD'
			? 'overseas_stock'
			: 'domestic_stock'
		: raw.assetClass;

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
		fan: null,
		fanNeed: null,
		strategies: [],
		waterfall: null,
		costsNeed: [],
		monthlyNeed: null,
		warnings: []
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

	// 기대수익률을 원화 기준으로: 달러 자산은 환율 연 변화를 사용자가 직접 정해야 한다(비우면 숫자를 만들지 않는다 — 0%도 직접 골라야 한다).
	const fxChangeMissing = assetClass === 'overseas_stock' && p.fxChange === null;
	const krwRate =
		p.expectedRate === null
			? null
			: assetClass === 'overseas_stock'
				? p.fxChange === null
					? null
					: krwRateFromUsd(p.expectedRate, p.fxChange)
				: p.expectedRate;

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

	const verdict = judgeRequiredReturn({
		required: requiredGross,
		distribution: returns.status === 'ready' ? returns.distribution : null,
		manual: null,
		costsIncluded: costsComplete
	});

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

	// 가정 기반 경로와 전략 비교
	const needAssump: string[] = [];
	if (p.expectedRate === null) needAssump.push('기대 연수익률');
	if (p.volatility === null) needAssump.push('연 변동성');
	if (fxChangeMissing) needAssump.push('환율 연 변화');
	const strategies: StrategyRow[] = [];
	let fan: FanModel | null = null;
	let fanNeed: string | null = null;
	let worstKpi: KpiCell = {
		...NEED,
		foot: needAssump.join('·') + ' 가정을 넣으면 보여 드려요'
	};
	let waterfall: GoalView['waterfall'] = null;

	if (needAssump.length === 0 && krwRate !== null && p.volatility !== null) {
		const idx: AssetAssumption = { weight: 1, annualRate: krwRate, volatility: p.volatility };
		const limit = p.lossLimit;
		const target$ = analysis.targetNominal;

		const mkRow = (
			key: StrategyKey,
			label: string,
			s: number,
			m: number,
			assets: AssetAssumption[]
		): StrategyRow => {
			const sim = simulateAssumed({ start: s, monthly: m, months, assets });
			if (!sim.ok)
				return {
					key,
					label,
					state: 'needs_input',
					principal: null,
					medianFinal: null,
					worstFinal: null,
					netFinal: null,
					gapToTarget: null,
					breachShare: null,
					reason: '가정 값을 다시 확인해 주세요'
				};
			const run = sim.run;
			const share = limit === null ? null : breachShareOf(Array.from(run.drawdowns), limit);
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
				const n = netAtMedian(s, m, run.final.p50);
				if (n && n.status === 'ok') netFinal = n.netEnd;
			}
			return {
				key,
				label,
				state,
				principal: principalOf(s, m, months),
				medianFinal: run.final.p50,
				worstFinal: run.final.p5,
				netFinal,
				gapToTarget: run.final.p50 / target$ - 1,
				breachShare: share,
				reason
			};
		};

		const lump =
			start > 0
				? mkRow('lump', '거치식', start, 0, [idx])
				: ({
						key: 'lump',
						label: '거치식',
						state: 'needs_input',
						principal: null,
						medianFinal: null,
						worstFinal: null,
						netFinal: null,
						gapToTarget: null,
						breachShare: null,
						reason: '시작 금액이 있어야 계산돼요'
					} satisfies StrategyRow);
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
			core = {
				key: 'coresat',
				label: '코어·위성',
				state: 'needs_input',
				principal: null,
				medianFinal: null,
				worstFinal: null,
				netFinal: null,
				gapToTarget: null,
				breachShare: null,
				reason: need.join('·') + '을(를) 넣으면 계산돼요'
			};
		} else {
			core = mkRow('coresat', '코어·위성', start, monthly, [
				{ weight: 1 - w, annualRate: krwRate, volatility: p.volatility },
				{ weight: w, annualRate: stockRate, volatility: p.stockVol }
			]);
		}
		strategies.push(lump, dca, core);

		// 경로 차트와 KPI는 사용자의 계획(적립식)
		const run = simulateAssumed({ start, monthly, months, assets: [idx] });
		if (run.ok) {
			const sm = sampleMonths(months);
			fan = {
				points: run.run.points,
				principal: sm.map((m) => principalOf(start, monthly, m)),
				target: target$,
				months
			};
			const worst = run.run.final.p5;
			const prin = principalOf(start, monthly, months);
			worstKpi = {
				state: 'value',
				text: krwText(worst),
				foot: '가정 기준 하위 5% 경로 · 낸 돈 ' + krwText(prin),
				tone: worst < prin ? 'down' : undefined
			};
		}
		// 손에 남는 돈: 경로 차트·적립식 행과 같은 시뮬레이션 중앙값에서 시작한다
		if (costsComplete && run.ok) {
			const n = netAtMedian(start, monthly, run.run.final.p50);
			if (n && n.status === 'ok') waterfall = n;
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
		fxChangeMissing
	});

	return {
		...base,
		status: 'ok',
		horizonText: horizonLabel(months),
		months,
		targetText: krwText(analysis.targetNominal),
		kpi: { required: requiredKpi, probability: PENDING_PROB, worst: worstKpi },
		verdict,
		fan,
		fanNeed,
		strategies,
		waterfall,
		costsNeed: fxChangeMissing ? [...costMissing, 'fx_change'] : costMissing,
		monthlyNeed,
		warnings
	};
}

export { EMPTY_FORM };
export type { FieldKey };
