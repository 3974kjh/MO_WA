/**
 * G8 — return_series 월말 수준값 → 원화 월 수익률 배열. 순수 함수.
 *
 * - 원화 시리즈: r_t = L_t / L_{t-1} − 1 (두 달 모두 값이 있을 때만, 빠진 달은 NaN — 보간하지 않는다).
 * - 달러 시리즈: 같은 달 USDKRW 수익률을 함께 곱한다 (1+r_usd)(1+r_fx) − 1 → 환율·주가의 같은 달 움직임(상관)을 그대로 둔다(R5).
 *   두 시리즈가 모두 있는 달만 쓴다.
 * - 결과는 첫 수익률 달부터 끝 달까지 촘촘한 배열(빈 달 NaN). 부트스트랩·구간 계산은 NaN이 낀 구간을 쓰지 않는다.
 */
import { monthAdd, monthDiff, monthlyReturns } from '../returnSeries';

export interface LevelSeries {
	series_key: string;
	currency: 'KRW' | 'USD';
	first_month: string;
	levels: readonly (number | null)[];
}

export interface MonthlyReturns {
	/** r[0]의 달(YYYY-MM) */
	first: string;
	/** 월 수익률(소수). 빈 달은 NaN */
	r: Float64Array;
}

function dense(m: Map<string, number>): MonthlyReturns | null {
	if (m.size === 0) return null;
	const keys = [...m.keys()].sort();
	const first = keys[0];
	const n = monthDiff(first, keys[keys.length - 1]) + 1;
	const r = new Float64Array(n).fill(Number.NaN);
	for (const [k, v] of m) r[monthDiff(first, k)] = v;
	return { first, r };
}

/** 원화 월 수익률. 달러 시리즈인데 환율이 없으면 null */
export function krwMonthlyReturns(s: LevelSeries, fx: LevelSeries | null): MonthlyReturns | null {
	const own = monthlyReturns(s.first_month, s.levels);
	if (s.currency === 'KRW') return dense(own);
	if (!fx) return null;
	const fxr = monthlyReturns(fx.first_month, fx.levels);
	const both = new Map<string, number>();
	for (const [m, v] of own) {
		const f = fxr.get(m);
		if (f !== undefined) both.set(m, (1 + v) * (1 + f) - 1);
	}
	return dense(both);
}

/** 값이 있는 달 수(판단 보류 '이력' 기준) */
export function historyMonthsOf(x: MonthlyReturns): number {
	let n = 0;
	for (const v of x.r) if (Number.isFinite(v)) n++;
	return n;
}

/**
 * 코어·위성: 같은 달끼리 묶어 매달 목표 비중으로 재조정한 포트폴리오 수익률.
 * 위성(개별 종목)에는 생존 편향 보정으로 연 할인폭을 매달 나눠 뺀다: (1+r)/(1+d)^(1/12) − 1 (D6).
 */
export function blendMonthly(
	core: MonthlyReturns,
	sat: MonthlyReturns,
	weight: number,
	annualDiscount: number
): MonthlyReturns | null {
	const first = core.first > sat.first ? core.first : sat.first;
	const coreEnd = monthAdd(core.first, core.r.length - 1);
	const satEnd = monthAdd(sat.first, sat.r.length - 1);
	const last = coreEnd < satEnd ? coreEnd : satEnd;
	const n = monthDiff(first, last) + 1;
	if (n < 1) return null;
	const drag = Math.pow(1 + annualDiscount, 1 / 12);
	const oc = monthDiff(core.first, first);
	const os = monthDiff(sat.first, first);
	const r = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		const a = core.r[oc + i];
		const b = sat.r[os + i];
		r[i] = (1 - weight) * a + weight * ((1 + b) / drag - 1);
	}
	return { first, r };
}
