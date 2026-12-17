/**
 * G11 스트레스 테스트(2000·2008·2022) 순수 계산 모듈.
 * - 세 급락장의 실제 월말 시계열(return_series)만 사용한다. 숫자를 지어내거나 빈 달을 보간하지 않는다.
 * - 고점·바닥·회복 시점은 각 위기 탐색 구간 안에서 시계열 값으로 직접 유도한다.
 * - 고른 종목의 이력이 짧으면 자산군 기준 지수로 대체하고 usedProxy=true("대체: 지수")를 표시한다.
 * - 해당 구간 안에 빈 달(null·0 이하·비유한)이 있으면 보간하지 않고 'insufficient_data'("데이터 부족")로 막는다.
 * - 국내 종목·지수는 가격 수익률 기준(배당 미포함, N3), 달러 자산은 FX:USDKRW(FRED 기준, N8)로 원화 환산한다.
 */
import { FX_SERIES_KEY, monthAdd, monthDiff } from './returnSeries';
import type { GoalSeries, GoalSeriesState } from './sim/plan';

export type StressEpisodeId = 'dotcom' | 'gfc' | 'y2022';

export interface StressEpisodeSpec {
	id: StressEpisodeId;
	label: string;
	/** 고점·바닥 탐색 구간(YYYY-MM, 포함) — 값은 시계열에서 직접 유도 */
	searchFrom: string;
	searchTo: string;
}

export const STRESS_EPISODES: readonly StressEpisodeSpec[] = [
	{ id: 'dotcom', label: '2000 닷컴 버블', searchFrom: '1999-06', searchTo: '2003-12' },
	{ id: 'gfc', label: '2008 금융위기', searchFrom: '2007-01', searchTo: '2009-12' },
	{ id: 'y2022', label: '2022 금리 급등', searchFrom: '2021-01', searchTo: '2023-12' }
] as const;

export type DerivedWindow =
	| {
			ok: true;
			peakIndex: number;
			troughIndex: number;
			recoveryIndex: number | null;
			peakMonth: string;
			troughMonth: string;
			recoveryMonth: string | null;
			/** 고점 대비 최대 낙폭(0~1) */
			drawdown: number;
			/** 고점→회복 개월 수(미회복이면 null) */
			recoveryMonths: number | null;
	  }
	| { ok: false; reason: 'too_short' | 'missing_month' | 'no_drop' };

const isValidLevel = (v: number | null | undefined): v is number =>
	typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * 시계열의 [searchFrom, searchTo] 구간에서 가장 깊은 고점→바닥과 회복 시점을 직접 유도한다.
 * 구간 안에 빠진 달이 하나라도 있으면 보간하지 않고 missing_month를 돌려준다.
 */
export function deriveEpisodeWindow(
	levels: readonly (number | null)[],
	firstMonth: string,
	searchFrom: string,
	searchTo: string
): DerivedWindow {
	if (levels.length === 0) return { ok: false, reason: 'too_short' };
	const i0 = monthDiff(firstMonth, searchFrom);
	const i1 = monthDiff(firstMonth, searchTo);
	if (i0 < 0 || i1 >= levels.length || i1 <= i0) return { ok: false, reason: 'too_short' };

	for (let i = i0; i <= i1; i++) {
		if (!isValidLevel(levels[i])) return { ok: false, reason: 'missing_month' };
	}

	let curPeak = i0;
	let bestPeak = i0;
	let bestTrough = i0;
	let bestDd = 0;

	for (let i = i0 + 1; i <= i1; i++) {
		const v = levels[i] as number;
		const pv = levels[curPeak] as number;
		if (v >= pv) {
			curPeak = i;
		} else {
			const dd = 1 - v / pv;
			if (dd > bestDd) {
				bestDd = dd;
				bestPeak = curPeak;
				bestTrough = i;
			}
		}
	}

	if (bestDd <= 0) return { ok: false, reason: 'no_drop' };

	const peakVal = levels[bestPeak] as number;
	let recoveryIndex: number | null = null;
	for (let i = bestTrough + 1; i < levels.length; i++) {
		const v = levels[i];
		if (!isValidLevel(v)) return { ok: false, reason: 'missing_month' };
		if (v >= peakVal) {
			recoveryIndex = i;
			break;
		}
	}

	return {
		ok: true,
		peakIndex: bestPeak,
		troughIndex: bestTrough,
		recoveryIndex,
		peakMonth: monthAdd(firstMonth, bestPeak),
		troughMonth: monthAdd(firstMonth, bestTrough),
		recoveryMonth: recoveryIndex === null ? null : monthAdd(firstMonth, recoveryIndex),
		drawdown: bestDd,
		recoveryMonths: recoveryIndex === null ? null : recoveryIndex - bestPeak
	};
}

/** 달러 시계열을 같은 달 FX:USDKRW(FRED 기준)로 원화 수준값 배열로 바꾼다(빈 달은 null 유지, 보간 금지) */
function toKrwLevels(
	s: GoalSeries,
	fx: GoalSeries | null
): { firstMonth: string; levels: (number | null)[] } | null {
	if (s.currency === 'KRW') return { firstMonth: s.first_month, levels: s.levels };
	if (!fx) return null;
	const off = monthDiff(fx.first_month, s.first_month);
	const levels: (number | null)[] = s.levels.map((v, i) => {
		const fi = off + i;
		if (fi < 0 || fi >= fx.levels.length) return null;
		const fv = fx.levels[fi];
		return isValidLevel(v) && isValidLevel(fv) ? v * fv : null;
	});
	return { firstMonth: s.first_month, levels };
}

export type StressEpisodeResult =
	| {
			id: StressEpisodeId;
			label: string;
			status: 'ok';
			seriesKey: string;
			seriesName: string;
			usedProxy: boolean;
			dividendExcluded: boolean;
			withFx: boolean;
			peakMonth: string;
			troughMonth: string;
			recoveryMonth: string | null;
			recoveryMonths: number | null;
			/** 기준가 최대 낙폭(0~1) */
			drawdown: number;
			/** 해당 급락 구간 중 최저 잔액(원) */
			lowestBalance: number;
			lowestMonth: string;
			/** 최저점 시점까지 넣은 돈(원) */
			principalAtLowest: number;
			/** 손실 한도 초과 여부(한도 미입력이면 null) */
			lossLimitBreached: boolean | null;
	  }
	| {
			id: StressEpisodeId;
			label: string;
			status: 'insufficient_data';
			reason: string;
			seriesKey: string | null;
			seriesName: string | null;
			usedProxy: boolean;
	  };

export interface StressTestResult {
	status: 'unavailable' | 'ready';
	episodes: StressEpisodeResult[];
}

const PROXIES: Record<'overseas_stock' | 'domestic_stock', readonly string[]> = {
	overseas_stock: ['IDX:SP500TR', 'US:SPY', 'IDX:SP500'],
	domestic_stock: ['IDX:KOSPI']
};

/**
 * 2000·2008·2022 세 급락장을 현재 계획(시작 금액·월 적립·손실 한도)에 대입한다.
 */
export function runStressTests(args: {
	series: GoalSeriesState;
	holdingKey: string | null;
	assetClass: 'domestic_stock' | 'overseas_stock';
	start: number;
	monthly: number;
	lossLimit: number | null;
}): StressTestResult {
	if (args.series.status !== 'ready' || args.series.series.length === 0) {
		return { status: 'unavailable', episodes: [] };
	}
	const byKey = new Map(args.series.series.map((s) => [s.series_key, s]));
	const fx = byKey.get(FX_SERIES_KEY) ?? null;
	const holding = args.holdingKey ? (byKey.get(args.holdingKey) ?? null) : null;
	const proxies = PROXIES[args.assetClass]
		.map((k) => byKey.get(k))
		.filter((s): s is GoalSeries => s !== undefined);

	const episodes: StressEpisodeResult[] = STRESS_EPISODES.map((ep) => {
		// 1. 보유 종목이 이 위기 기간을 덮으면 우선 사용(단, 기간 안에 빈 달이 있으면 보간·우회 없이 '데이터 부족')
		let chosen: GoalSeries | null = null;
		let usedProxy = false;

		if (holding) {
			const hStart = monthDiff(holding.first_month, ep.searchFrom);
			const hEnd = monthDiff(holding.first_month, ep.searchTo);
			if (hStart >= 0 && hEnd < holding.levels.length) {
				chosen = holding;
			}
		}

		// 2. 보유 종목이 없거나 이력이 짧으면 자산군 기준 지수로 대체("대체: 지수")
		if (!chosen) {
			for (const p of proxies) {
				const pStart = monthDiff(p.first_month, ep.searchFrom);
				const pEnd = monthDiff(p.first_month, ep.searchTo);
				if (pStart >= 0 && pEnd < p.levels.length) {
					chosen = p;
					usedProxy = args.holdingKey !== null;
					break;
				}
			}
		}

		if (!chosen) {
			return {
				id: ep.id,
				label: ep.label,
				status: 'insufficient_data',
				reason: '데이터 부족(이 구간을 덮는 시계열이 없어요)',
				seriesKey: null,
				seriesName: null,
				usedProxy: false
			};
		}

		const krw = toKrwLevels(chosen, fx);
		if (!krw) {
			return {
				id: ep.id,
				label: ep.label,
				status: 'insufficient_data',
				reason: '데이터 부족(환율 시계열이 없어요)',
				seriesKey: chosen.series_key,
				seriesName: chosen.name,
				usedProxy
			};
		}

		const win = deriveEpisodeWindow(krw.levels, krw.firstMonth, ep.searchFrom, ep.searchTo);
		if (!win.ok) {
			return {
				id: ep.id,
				label: ep.label,
				status: 'insufficient_data',
				reason:
					win.reason === 'missing_month'
						? '데이터 부족(구간 내 빠진 달이 있어 보간하지 않아요)'
						: '데이터 부족',
				seriesKey: chosen.series_key,
				seriesName: chosen.name,
				usedProxy
			};
		}

		// 평가금액 경로(sim/paths.ts와 동일: 월초 가치 × (1+r) + 월말 적립)
		const endIdx = win.recoveryIndex ?? krw.levels.length - 1;
		let v = args.start;
		let lowestBalance = v;
		let lowestIdx = win.peakIndex;
		for (let k = win.peakIndex + 1; k <= endIdx; k++) {
			const g = (krw.levels[k] as number) / (krw.levels[k - 1] as number);
			v = v * g + args.monthly;
			if (v < lowestBalance) {
				lowestBalance = v;
				lowestIdx = k;
			}
		}
		const principalAtLowest = args.start + args.monthly * (lowestIdx - win.peakIndex);
		const lossLimitBreached = args.lossLimit === null ? null : win.drawdown > args.lossLimit + 1e-9;

		return {
			id: ep.id,
			label: ep.label,
			status: 'ok',
			seriesKey: chosen.series_key,
			seriesName: chosen.name,
			usedProxy,
			dividendExcluded: !chosen.dividends_included || chosen.basis === 'price',
			withFx: chosen.currency === 'USD',
			peakMonth: win.peakMonth,
			troughMonth: win.troughMonth,
			recoveryMonth: win.recoveryMonth,
			recoveryMonths: win.recoveryMonths,
			drawdown: win.drawdown,
			lowestBalance: Math.round(lowestBalance),
			lowestMonth: monthAdd(krw.firstMonth, lowestIdx),
			principalAtLowest: Math.round(principalAtLowest),
			lossLimitBreached
		};
	});

	return { status: 'ready', episodes };
}
