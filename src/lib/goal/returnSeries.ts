/**
 * 과거 월말 시계열(return_series) 순수 도우미 — G7b. 브라우저(G8 Web Worker)와 서버가 같이 쓴다(zod 없음 → 번들 작음).
 * 입력 검증(zod)은 서버 전용 `$lib/server/mcp/tools/returnSeriesSchema.ts`. 파이썬 배치(fdr_batch/core.py)와 같은 규칙 — 바꾸면 양쪽 테스트를 같이 고친다.
 * 값은 박스 배치가 올린 월말 수준값(빠진 달 null, 보간 금지). 국내 종목·ETF는 KRX 정규장 종가·배당 미포함(N3).
 */
export const CONTRACT_VERSION = 1 as const;
export const MIN_HISTORY_MONTHS = 120;
export const MAX_FLAGGED_RATIO = 0.02;
export const MAX_STALE_LAG_MONTHS = 2;
export const MIN_INDEPENDENT_WINDOWS = 3;
export const MAX_LEVELS_JSON_BYTES = 16384;
export const NXT_START_MONTH = '2025-03';
/** 화면이 읽는 환율·기준 지수 시리즈 키 */
export const FX_SERIES_KEY = 'FX:USDKRW';
export const BENCHMARK_SERIES_KEYS = ['IDX:SP500TR', 'US:SPY', 'IDX:KOSPI'] as const;

export type YearMonth = string; // YYYY-MM
export interface DiffMonth {
	month: YearMonth;
	diff_pp: number;
}
export interface ReturnSeriesQuality {
	flagged_months: DiffMonth[];
	nxt_diff_months: DiffMonth[];
	/** N8: 판단 보류 계산에 넣지 않고 기록만 하는 차이 */
	record_only_months: DiffMonth[];
	cross_check_coverage: { compared_months: number; from: YearMonth | null; to: YearMonth | null };
	missing_months: YearMonth[];
	dropped_rows: { nonpositive: number; nan: number };
	flag_threshold_pp: number;
}
export interface ReturnSeriesSource {
	primary: string;
	primary_column: string;
	fallback_used: boolean;
	cross_check: string | null;
	krx_regular_close: boolean;
	nxt_excluded: boolean;
	dividends: boolean;
	month_end_rule: string;
	fdr_version: string;
	pandas_version: string;
	batch_version: string;
	fetched_at: string;
}
export interface ReturnSeriesRecord {
	series_key: string;
	name: string;
	asset_class: 'stock' | 'etf' | 'index' | 'fx';
	market: string;
	currency: 'KRW' | 'USD';
	basis: 'total_return' | 'price';
	dividends_included: boolean;
	first_month: YearMonth;
	last_month: YearMonth;
	levels: (number | null)[];
	source: ReturnSeriesSource;
	quality: ReturnSeriesQuality;
	sha256: string;
}

export function monthAdd(m: string, k: number): string {
	const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + k;
	return String(Math.floor(t / 12)).padStart(4, '0') + '-' + String((t % 12) + 1).padStart(2, '0');
}
export function monthDiff(a: string, b: string): number {
	return (
		Number(b.slice(0, 4)) * 12 +
		Number(b.slice(5, 7)) -
		(Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7)))
	);
}
/** KST 날짜(YYYY-MM-DD) 기준 마지막 완결 월 */
export function lastCompletedMonth(asOfKst: string): string {
	return monthAdd(asOfKst.slice(0, 7), -1);
}
export function monthlyReturns(
	first: string,
	levels: readonly (number | null)[]
): Map<string, number> {
	const out = new Map<string, number>();
	for (let i = 1; i < levels.length; i++) {
		const a = levels[i - 1];
		const b = levels[i];
		if (a !== null && b !== null && a > 0) out.set(monthAdd(first, i), b / a - 1);
	}
	return out;
}

/**
 * 보유 종목 → 시리즈 키. 국내(원화)는 KRX:코드, 달러는 US:티커. 키 모양에 안 맞으면 null(읽지 않는다).
 */
export function seriesKeyForHolding(h: {
	ticker: string | null;
	currency: 'KRW' | 'USD';
}): string | null {
	const t = h.ticker?.trim().toUpperCase();
	if (!t) return null;
	const key = (h.currency === 'KRW' ? 'KRX:' : 'US:') + t;
	return SERIES_KEY_RE.test(key) ? key : null;
}
export const SERIES_KEY_RE = /^(KRX|US|IDX|FX):[A-Z0-9^.-]{1,20}$/;

export type HoldReason =
	| 'SHORT_HISTORY'
	| 'FLAGGED_OVER_2PCT'
	| 'STALE'
	| 'FEW_INDEPENDENT_WINDOWS';
export interface HoldResult {
	hold: boolean;
	reasons: HoldReason[];
	historyMonths: number;
	flaggedRatio: number;
	staleLagMonths: number;
	independentWindows: number | null;
}
const EPS = 1e-9;
/** N4 판단 보류. 읽는 쪽이 오늘(KST)로 다시 계산한다(저장된 값을 믿지 않는다). */
export function assessHold(
	s: Pick<ReturnSeriesRecord, 'first_month' | 'last_month' | 'levels'> & {
		quality: Pick<ReturnSeriesQuality, 'flagged_months'>;
	},
	asOfKst: string,
	horizonMonths?: number
): HoldResult {
	const history = monthlyReturns(s.first_month, s.levels).size;
	const flaggedRatio = history > 0 ? s.quality.flagged_months.length / history : 0;
	const lag = monthDiff(s.last_month, lastCompletedMonth(asOfKst));
	const reasons: HoldReason[] = [];
	if (history < MIN_HISTORY_MONTHS) reasons.push('SHORT_HISTORY');
	if (flaggedRatio > MAX_FLAGGED_RATIO + EPS) reasons.push('FLAGGED_OVER_2PCT');
	if (lag > MAX_STALE_LAG_MONTHS) reasons.push('STALE');
	let windows: number | null = null;
	if (horizonMonths !== undefined) {
		if (!(horizonMonths > 0)) throw new RangeError('horizonMonths must be > 0');
		windows = Math.floor(history / horizonMonths);
		if (windows < MIN_INDEPENDENT_WINDOWS) reasons.push('FEW_INDEPENDENT_WINDOWS');
	}
	return {
		hold: reasons.length > 0,
		reasons,
		historyMonths: history,
		flaggedRatio,
		staleLagMonths: lag,
		independentWindows: windows
	};
}
