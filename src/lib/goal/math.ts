/**
 * 목표 기반 전략 — 계산 기초(순수 함수, 서버·브라우저·Web Worker 공용). G2.
 *
 * 약속
 * - 금액은 원화(KRW) 숫자, 수익률은 소수(0.07 = 연 7%), 날짜는 KST 'YYYY-MM-DD' 문자열.
 * - 적립은 매월 말에 들어가고(첫 적립 = 1개월 뒤), 시작 금액은 오늘 들어간다.
 * - 입력이 잘못되면 던지지 않고 { ok: false, reason }을 돌려준다 — 화면은 숫자 대신 이유를 보여 준다.
 * - 근거 없는 값을 채우지 않는다: 모르는 값(물가 등)은 null로 받고, null이면 그 값이 필요한 결과는 만들지 않는다.
 */

export type Ymd = string;

const MS_PER_HOUR = 3_600_000;
const KST_OFFSET_HOURS = 9;

/** 필요 수익률 탐색 범위: 연 -99% ~ +1000%. 밖이면 도달 불가·사실상 이미 달성으로 본다. */
/** 입력 금액 상한(원). 10조원 — 이보다 큰 값은 오입력으로 보고 계산하지 않는다(부동소수 정밀도 보호) */
export const MAX_AMOUNT_KRW = 1e13;
/** 목표 금액 상한(원). 100조원 */
export const MAX_TARGET_KRW = 1e14;

export const RATE_SEARCH_MIN = -0.99;
export const RATE_SEARCH_MAX = 10;

function daysInMonth(y: number, m: number): number {
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseYmd(s: string): { y: number; m: number; d: number } | null {
	const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
	if (!hit) return null;
	const y = Number(hit[1]);
	const m = Number(hit[2]);
	const d = Number(hit[3]);
	if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
	return { y, m, d };
}

/** 기준일은 항상 오늘 — 서버·브라우저 시계가 달라도 KST 날짜 하나로 맞춘다. */
export function kstDateOf(now: Date): Ymd {
	return new Date(now.getTime() + KST_OFFSET_HOURS * MS_PER_HOUR).toISOString().slice(0, 10);
}

export type Horizon =
	| { ok: true; months: number; years: number }
	| { ok: false; reason: 'INVALID_DATE' | 'NOT_FUTURE' | 'UNDER_ONE_MONTH' };

/**
 * 기준일 → 목표일의 '꽉 찬 달' 수. 목표일의 일(日)이 기준일보다 앞서면 한 달을 덜 센다.
 * 단 목표일이 그 달의 마지막 날이면 채운 것으로 본다(1/31 → 2/28 = 1개월).
 */
export function horizonMonths(asOf: Ymd, targetDate: Ymd): Horizon {
	const a = parseYmd(asOf);
	const t = parseYmd(targetDate);
	if (!a || !t) return { ok: false, reason: 'INVALID_DATE' };
	if (asOf >= targetDate) return { ok: false, reason: 'NOT_FUTURE' };
	let months = (t.y - a.y) * 12 + (t.m - a.m);
	const reached = t.d >= a.d || t.d === daysInMonth(t.y, t.m);
	if (!reached) months -= 1;
	if (months < 1) return { ok: false, reason: 'UNDER_ONE_MONTH' };
	return { ok: true, months, years: months / 12 };
}

// ---------- 수익률 변환 ----------

function validRate(r: number): boolean {
	return Number.isFinite(r) && r > -1;
}

/** 연 수익률 → 월 수익률 (1+월)^12 = 1+연 */
export function annualToMonthly(annual: number): number {
	if (!validRate(annual)) throw new RangeError('annual rate must be a finite number > -1');
	return Math.expm1(Math.log1p(annual) / 12);
}

export function monthlyToAnnual(monthly: number): number {
	if (!validRate(monthly)) throw new RangeError('monthly rate must be a finite number > -1');
	return Math.expm1(Math.log1p(monthly) * 12);
}

/** 총 수익률 → 연환산(CAGR). years > 0, total > -1 */
export function cagrFromTotal(total: number, years: number): number | null {
	if (!validRate(total) || !(years > 0) || !Number.isFinite(years)) return null;
	return Math.expm1(Math.log1p(total) / years);
}

export function totalFromCagr(cagr: number, years: number): number | null {
	if (!validRate(cagr) || !(years > 0) || !Number.isFinite(years)) return null;
	return Math.expm1(Math.log1p(cagr) * years);
}

/** (1+연 수익률)^(개월/12) */
export function growthFactor(annual: number, months: number): number {
	return Math.exp((Math.log1p(annual) * months) / 12);
}

/** 매월 말 1원씩 n번 적립했을 때 끝 값 = ((1+i)^n − 1) / i. i = 0이면 n. */
export function annuityFactor(annual: number, months: number): number {
	const i = annualToMonthly(annual);
	if (Math.abs(i) < 1e-12) return months;
	return Math.expm1((Math.log1p(annual) * months) / 12) / i;
}

/** 시작 금액 + 월 적립의 만기 가치(세금·수수료 전). */
export function futureValue(args: {
	start: number;
	monthly: number;
	annualRate: number;
	months: number;
}): number {
	const { start, monthly, annualRate, months } = args;
	return start * growthFactor(annualRate, months) + monthly * annuityFactor(annualRate, months);
}

/** 낸 돈(원금) 합계 = 시작 + 월 적립 × 개월 */
export function principalOf(start: number, monthly: number, months: number): number {
	return start + monthly * months;
}

// ---------- 이분법 ----------

export type Bisect = { status: 'ok'; x: number } | { status: 'below' } | { status: 'above' };

/**
 * 증가 함수 f에서 f(x) = target인 x를 [lo, hi]에서 찾는다.
 * below: f(lo)가 이미 target보다 크다(답이 범위 아래), above: f(hi)가 target보다 작다(범위 위).
 */
export function bisectIncreasing(
	f: (x: number) => number,
	target: number,
	lo: number,
	hi: number
): Bisect {
	if (f(lo) > target) return { status: 'below' };
	if (f(hi) < target) return { status: 'above' };
	let a = lo;
	let b = hi;
	for (let k = 0; k < 200; k++) {
		const mid = (a + b) / 2;
		if (f(mid) < target) a = mid;
		else b = mid;
		if (b - a < 1e-15 * Math.max(1, Math.abs(mid))) break;
	}
	return { status: 'ok', x: (a + b) / 2 };
}

// ---------- 필요 수익률 · 필요 월 적립 ----------

export type RequiredRate =
	| { ok: true; rate: number; alreadyMet: boolean }
	| {
			ok: false;
			reason: 'INVALID_INPUT' | 'NO_CAPITAL' | 'UNREACHABLE' | 'TARGET_BELOW_RANGE';
	  };

/**
 * 목표 금액(명목)에 닿는 필요 연 수익률(세금·수수료 전).
 * alreadyMet: 수익률 0%만으로도 닿는다(필요 수익률 ≤ 0).
 */
export function requiredCagr(args: {
	start: number;
	monthly: number;
	months: number;
	target: number;
}): RequiredRate {
	const { start, monthly, months, target } = args;
	if (
		![start, monthly, months, target].every(Number.isFinite) ||
		start < 0 ||
		monthly < 0 ||
		months < 1 ||
		!(target > 0)
	)
		return { ok: false, reason: 'INVALID_INPUT' };
	if (start === 0 && monthly === 0) return { ok: false, reason: 'NO_CAPITAL' };
	const f = (r: number) => futureValue({ start, monthly, annualRate: r, months });
	const hit = bisectIncreasing(f, target, RATE_SEARCH_MIN, RATE_SEARCH_MAX);
	if (hit.status === 'above') return { ok: false, reason: 'UNREACHABLE' };
	if (hit.status === 'below') return { ok: false, reason: 'TARGET_BELOW_RANGE' };
	return { ok: true, rate: hit.x, alreadyMet: hit.x <= 0 };
}

export type RequiredMonthly =
	| { ok: true; monthly: number; alreadyMet: boolean }
	| { ok: false; reason: 'INVALID_INPUT' };

/** 연 수익률을 가정했을 때 목표에 닿는 필요 월 적립액(닫힌 식). 이미 닿으면 0. */
export function requiredMonthly(args: {
	start: number;
	annualRate: number;
	months: number;
	target: number;
}): RequiredMonthly {
	const { start, annualRate, months, target } = args;
	if (
		![start, annualRate, months, target].every(Number.isFinite) ||
		start < 0 ||
		annualRate <= -1 ||
		months < 1 ||
		!(target > 0)
	)
		return { ok: false, reason: 'INVALID_INPUT' };
	const p = (target - start * growthFactor(annualRate, months)) / annuityFactor(annualRate, months);
	if (p <= 0) return { ok: true, monthly: 0, alreadyMet: true };
	return { ok: true, monthly: p, alreadyMet: false };
}

// ---------- 목표 · 물가 ----------

export type GoalTarget =
	| { kind: 'amount'; amount: number; real?: boolean }
	| { kind: 'annualReturn'; rate: number; real?: boolean }
	| { kind: 'totalReturn'; rate: number; real?: boolean };

export type ResolvedTarget =
	| { ok: true; nominalAmount: number }
	| { ok: false; reason: 'INVALID_INPUT' | 'INFLATION_MISSING' };

/** 실질(오늘 구매력) 값 ↔ 명목 값. 물가 상승률은 사용자 입력(연, 소수). */
export function toNominal(real: number, inflation: number, years: number): number {
	return real * growthFactor(inflation, years * 12);
}

export function toReal(nominal: number, inflation: number, years: number): number {
	return nominal / growthFactor(inflation, years * 12);
}

/**
 * 목표를 '명목 목표 금액'으로 바꾼다.
 * - amount: 그 금액. real이면 오늘 구매력 기준이라 물가만큼 키운다.
 * - annualReturn: 시작·적립을 그 연 수익률로 굴린 만기 금액. real이면 (1+실질)(1+물가) − 1을 명목 수익률로 쓴다.
 * - totalReturn: 원금(시작 + 적립 합계) × (1 + 총 수익률). real이면 끝 금액만 물가로 키운다.
 */
export function resolveTargetAmount(args: {
	start: number;
	monthly: number;
	months: number;
	target: GoalTarget;
	inflation: number | null;
}): ResolvedTarget {
	const { start, monthly, months, target, inflation } = args;
	if (
		![start, monthly, months].every(Number.isFinite) ||
		start < 0 ||
		monthly < 0 ||
		months < 1 ||
		(inflation !== null && !(Number.isFinite(inflation) && inflation > -0.5 && inflation < 1))
	)
		return { ok: false, reason: 'INVALID_INPUT' };
	const years = months / 12;
	const real = target.real === true;
	if (real && inflation === null) return { ok: false, reason: 'INFLATION_MISSING' };
	switch (target.kind) {
		case 'amount': {
			if (!(Number.isFinite(target.amount) && target.amount > 0))
				return { ok: false, reason: 'INVALID_INPUT' };
			return {
				ok: true,
				nominalAmount:
					real && inflation !== null ? toNominal(target.amount, inflation, years) : target.amount
			};
		}
		case 'annualReturn': {
			if (!validRate(target.rate)) return { ok: false, reason: 'INVALID_INPUT' };
			const nominalRate =
				real && inflation !== null ? (1 + target.rate) * (1 + inflation) - 1 : target.rate;
			return {
				ok: true,
				nominalAmount: futureValue({ start, monthly, annualRate: nominalRate, months })
			};
		}
		case 'totalReturn': {
			if (!validRate(target.rate)) return { ok: false, reason: 'INVALID_INPUT' };
			const base = principalOf(start, monthly, months) * (1 + target.rate);
			return {
				ok: true,
				nominalAmount: real && inflation !== null ? toNominal(base, inflation, years) : base
			};
		}
	}
}

// ---------- 달러 자산 · 환율 시나리오 ----------

export type FxResult = { ok: true; value: number } | { ok: false; reason: 'FX_MISSING' };

/** 달러 금액을 원화로. 환율이 없거나 0 이하면 숫자를 만들지 않는다. */
export function usdToKrw(usd: number, fx: number | null): FxResult {
	if (fx === null || !Number.isFinite(fx) || !(fx > 0) || !Number.isFinite(usd))
		return { ok: false, reason: 'FX_MISSING' };
	return { ok: true, value: usd * fx };
}

/** 달러 자산 수익률과 연 환율 변화를 합친 원화 수익률: (1+달러)(1+환율) − 1 */
export function krwRateFromUsd(usdRate: number, fxAnnualChange: number): number {
	return (1 + usdRate) * (1 + fxAnnualChange) - 1;
}

/** 원화로 필요한 수익률을 달러 자산이 내야 하는 수익률로: (1+원화)/(1+환율) − 1 */
export function requiredUsdRate(krwRate: number, fxAnnualChange: number): number | null {
	if (!validRate(krwRate) || !validRate(fxAnnualChange)) return null;
	return (1 + krwRate) / (1 + fxAnnualChange) - 1;
}

/** 사용자가 '목표일 환율 = X원'이라고 정한 시나리오를 연 환율 변화로 */
export function fxAnnualChangeFromLevel(
	spot: number,
	endLevel: number,
	years: number
): number | null {
	if (!(spot > 0) || !(endLevel > 0) || !(years > 0)) return null;
	if (![spot, endLevel, years].every(Number.isFinite)) return null;
	return Math.pow(endLevel / spot, 1 / years) - 1;
}

export interface FxScenarioRow {
	fxAnnualChange: number;
	/** 달러 자산이 내야 하는 연 수익률 */
	requiredUsdRate: number;
}

/** 필요 원화 수익률을 환율 시나리오(사용자 입력 연 환율 변화 목록)별 달러 필요 수익률로 */
export function fxScenarioTable(krwRate: number, fxChanges: readonly number[]): FxScenarioRow[] {
	const rows: FxScenarioRow[] = [];
	for (const c of fxChanges) {
		const r = requiredUsdRate(krwRate, c);
		if (r !== null) rows.push({ fxAnnualChange: c, requiredUsdRate: r });
	}
	return rows;
}

// ---------- 분포 도우미 ----------

/** 선형 보간 백분위(0~1). 오름차순 정렬된 값. 빈 배열이면 null. */
export function percentile(sortedAsc: readonly number[], p: number): number | null {
	const n = sortedAsc.length;
	if (n === 0 || !(p >= 0 && p <= 1)) return null;
	if (n === 1) return sortedAsc[0];
	const pos = p * (n - 1);
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
}

/**
 * 최대 낙폭(0~1, 고점 대비 최대 하락 비율). 수익률 지수(적립 제외) 경로에 쓴다 —
 * 적립이 섞인 평가금액에 쓰면 낙폭이 줄어 보인다.
 */
export function maxDrawdown(path: readonly number[]): number | null {
	if (path.length === 0 || path.some((v) => !Number.isFinite(v) || v <= 0)) return null;
	let peak = path[0];
	let worst = 0;
	for (const v of path) {
		if (v > peak) peak = v;
		const dd = 1 - v / peak;
		if (dd > worst) worst = dd;
	}
	return worst;
}
