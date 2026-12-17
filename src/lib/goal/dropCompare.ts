/**
 * G10 급락 비교: "급락 때 팔았다면 vs 규칙대로 샀다면"(순수 계산, 화면 전용).
 * - 실제 월말 시계열(levels, GET /goal/series/[key] 또는 서버가 준 기준 지수)만 쓴다. 빈 달(null)을 메우지 않는다:
 *   빈 달이 있으면 그 앞뒤를 다른 구간으로 나눠 구간 안에서만 급락을 찾는다.
 * - 급락 = 고점 대비 minDepthPct% 이상 내린 구간(고점 → 바닥 → 고점 회복, 회복 전이면 진행 중).
 * - 시작(고점 달) = 100으로 맞춘다. 두 길에 매달 같은 돈이 들어온다(월 적립 + 규칙의 추가 매수액):
 *   · 규칙대로: 계속 보유 + 매달 적립 + 고점 대비 하락 구간에 따라 추가 매수(가장 깊은 구간 하나, 월 상한).
 *   · 팔았다면: 하락이 triggerPct%에 닿은 달에 전부 팔고 현금(이자 0 — 실제 이자는 넣지 않는다).
 *     이후 들어오는 돈도 현금. 예전 고점을 회복한 달에 다시 전부 산다(늦은 재진입). 회복이 없으면 끝까지 현금.
 * - 세금·수수료·환율은 넣지 않는다(화면에 적는다).
 */
import { monthAdd } from './returnSeries';
import type { GoalRules } from './rules';

export interface DropEpisode {
	peakIndex: number;
	troughIndex: number;
	/** 고점 회복 달(없으면 진행 중) */
	recoveryIndex: number | null;
	/** 마지막 이어진 달(이 구간이 끝나는 곳) */
	runEnd: number;
	depthPct: number;
	peakMonth: string;
	troughMonth: string;
	recoveryMonth: string | null;
}

export function findDrawdowns(
	levels: readonly (number | null)[],
	firstMonth: string,
	minDepthPct = 15
): DropEpisode[] {
	const out: DropEpisode[] = [];
	let i = 0;
	while (i < levels.length) {
		const ok = (k: number) => {
			const v = levels[k];
			return typeof v === 'number' && Number.isFinite(v) && v > 0;
		};
		if (!ok(i)) {
			i++;
			continue;
		}
		let end = i;
		while (end + 1 < levels.length && ok(end + 1)) end++;
		// [i, end] 이어진 구간
		let peak = i;
		let trough = i;
		let inDraw = false;
		const close = (rec: number | null) => {
			const depth = (1 - (levels[trough] as number) / (levels[peak] as number)) * 100;
			if (depth + EPS >= minDepthPct)
				out.push({
					peakIndex: peak,
					troughIndex: trough,
					recoveryIndex: rec,
					runEnd: end,
					depthPct: Math.round(depth * 10) / 10,
					peakMonth: monthAdd(firstMonth, peak),
					troughMonth: monthAdd(firstMonth, trough),
					recoveryMonth: rec === null ? null : monthAdd(firstMonth, rec)
				});
		};
		for (let k = i + 1; k <= end; k++) {
			const v = levels[k] as number;
			if (v >= (levels[peak] as number)) {
				if (inDraw) close(k);
				inDraw = false;
				peak = k;
				trough = k;
			} else {
				inDraw = true;
				if (v < (levels[trough] as number)) trough = k;
			}
		}
		if (inDraw) close(null);
		i = end + 1;
	}
	return out;
}

export interface DropCompareInput {
	levels: readonly (number | null)[];
	firstMonth: string;
	episode: DropEpisode;
	/** 팔았다면: 고점 대비 이만큼(%) 내린 달에 판다 */
	triggerPct: number;
	/** 월 적립 / 시작 금액(둘 다 있을 때만, 없으면 0 = 적립 없이 보유만) */
	monthlyRatio: number;
	/** 계획의 적립 규칙(구간은 고점 대비 하락으로 적용). 없으면 추가 매수 없음 */
	rules: GoalRules | null;
	/** 추가 매수 월 상한 / 시작 금액(없으면 상한 없음) */
	extraCapRatio: number | null;
	/** 회복 뒤 더 보여 줄 달 수 */
	afterMonths?: number;
}

export interface DropCompareResult {
	months: string[];
	/** 규칙대로(보유 유지 + 적립 + 추가 매수) 평가액, 시작 = 100 */
	hold: number[];
	/** 급락 때 판 길 평가액(현금 포함) */
	sell: number[];
	/** 넣은 돈 누계 */
	principal: number[];
	sellMonth: string | null;
	reentryMonth: string | null;
	final: { hold: number; sell: number; principal: number };
}

/** 부동소수 오차(1 - 80/100 = 0.1999…)로 경계가 빠지지 않게 */
const EPS = 1e-9;

/** 고점 대비 하락(0~1)에 걸린 가장 깊은 구간의 추가 % */
function extraPct(rules: GoalRules | null, draw: number): number {
	if (!rules) return 0;
	let best: { d: number; e: number } | null = null;
	for (const t of rules.tiers)
		if (draw * 100 + EPS >= t.dropPct && (best === null || t.dropPct > best.d))
			best = { d: t.dropPct, e: t.extraPct };
	return best ? best.e : 0;
}

export function compareDrop(input: DropCompareInput): DropCompareResult {
	const { levels, episode: ep } = input;
	const after = input.afterMonths ?? 12;
	const end = Math.min(ep.runEnd, (ep.recoveryIndex ?? ep.runEnd) + after);
	const p0 = levels[ep.peakIndex] as number;
	const c = Math.max(0, input.monthlyRatio) * 100;
	let holdUnits = 100 / p0;
	let sellUnits = 100 / p0;
	let cash = 0;
	let principal = 100;
	let sold = false;
	let back = false;
	let sellMonth: string | null = null;
	let reentryMonth: string | null = null;
	const months = [monthAdd(input.firstMonth, ep.peakIndex)];
	const hold = [100];
	const sell = [100];
	const princ = [100];
	for (let k = ep.peakIndex + 1; k <= end; k++) {
		const p = levels[k] as number;
		const draw = 1 - p / p0;
		let extra = c > 0 ? (c * extraPct(input.rules, draw)) / 100 : 0;
		if (input.extraCapRatio !== null) extra = Math.min(extra, input.extraCapRatio * 100);
		const inflow = c + extra;
		principal += inflow;
		holdUnits += inflow / p;
		if (!sold && draw * 100 + EPS >= input.triggerPct) {
			sold = true;
			cash += sellUnits * p;
			sellUnits = 0;
			sellMonth = monthAdd(input.firstMonth, k);
		}
		if (sold && !back && p >= p0 && k > ep.peakIndex) {
			back = true;
			sellUnits += cash / p;
			cash = 0;
			reentryMonth = monthAdd(input.firstMonth, k);
		}
		if (sold && !back) cash += inflow;
		else sellUnits += inflow / p;
		months.push(monthAdd(input.firstMonth, k));
		hold.push(holdUnits * p);
		sell.push(sellUnits * p + cash);
		princ.push(principal);
	}
	const r1 = (x: number) => Math.round(x * 10) / 10;
	return {
		months,
		hold: hold.map(r1),
		sell: sell.map(r1),
		principal: princ.map(r1),
		sellMonth,
		reentryMonth,
		final: { hold: r1(hold.at(-1)!), sell: r1(sell.at(-1)!), principal: r1(princ.at(-1)!) }
	};
}
