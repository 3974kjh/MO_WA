/**
 * G8 — 어떤 과거 시리즈로 확률을 낼지 고르고(판단 보류 규칙 R5·N4), 엔진 요청을 만든다. 순수 함수(메인 스레드, 가볍다).
 *
 * 순서
 * 1. 보유 종목을 골랐으면 그 종목 시리즈(KRX:코드·US:티커), 아니면 자산 종류별 기준 지수(해외 IDX:SP500TR → US:SPY, 국내 IDX:KOSPI).
 * 2. 시리즈마다 판단 보류: 서버가 오늘(KST)로 계산한 hold(120개월 미만·표시 달 2% 초과·2개월 넘게 낡음) +
 *    원화로 바꾼 뒤의 이력으로 다시 확인(달러 자산은 환율과 겹치는 달만 남는다) + 보유 기간 H에 대해 독립 구간 floor(M/H) < 3.
 *    달러 자산은 환율 시리즈가 없거나 보류면 보류.
 * 3. 고른 종목이 보류면 기준 지수로 대체하고 이유를 함께 보여 준다. 지수까지 보류면 확률을 숨긴다(판단 보류).
 * 코어·위성: 코어 = 기준 지수, 위성 = 고른 종목(생존 편향 할인 적용). 둘 다 보류가 아닐 때만 과거 데이터로 계산한다.
 */
import {
	BENCHMARK_SERIES_KEYS,
	FX_SERIES_KEY,
	MIN_HISTORY_MONTHS,
	MIN_INDEPENDENT_WINDOWS,
	monthAdd,
	type HoldResult
} from '../returnSeries';
import type { PathProtection } from '../glidePath';
import type { HistoryRequest } from './engine';
import { BOOT_BLOCK } from './bootstrap';
import { blendMonthly, historyMonthsOf, krwMonthlyReturns, type MonthlyReturns } from './series';
import { windowStarts } from './windows';

/** /goal 서버가 넘기는 시리즈 한 개(값 포함 — 표가 있고 행이 있을 때만) */
export interface GoalSeries {
	series_key: string;
	name: string;
	asset_class: 'stock' | 'etf' | 'index' | 'fx';
	currency: 'KRW' | 'USD';
	basis: 'total_return' | 'price';
	dividends_included: boolean;
	first_month: string;
	last_month: string;
	levels: (number | null)[];
	fetchedAt: string;
	/** 출처 요약(화면 '?' 기록용) */
	primary: string;
	crossCheck: string | null;
	krxRegularClose: boolean;
	/** 해시 앞 8자리 */
	sha8: string;
	/** 서버가 오늘(KST)로 다시 계산한 판단 보류(보유 기간 미반영) */
	hold: HoldResult;
}

/** 표가 없거나(마이그레이션 전)·못 읽으면 unavailable, 표는 있는데 행이 없으면 empty → 화면은 '준비 중' 그대로 */
export type GoalSeriesState =
	| { status: 'unavailable' }
	| { status: 'empty' }
	| {
			status: 'ready';
			asOf: string;
			series: GoalSeries[];
			/** 표에 있지만 값은 아직 안 받은 보유 종목 키 — 그 종목을 고를 때만 /goal/series/[key]로 받는다(G8 L-3) */
			onRequest?: string[];
	  };

export type PlanHoldReason =
	| 'SHORT_HISTORY'
	| 'FLAGGED_OVER_2PCT'
	| 'STALE'
	| 'FEW_INDEPENDENT_WINDOWS'
	/** 빠진 달이 많아 연속 12개월 블록이나 목표 기간 길이의 연속 구간이 하나도 없다(G8 리뷰 L-1·I-2) */
	| 'GAPS'
	| 'FX_HOLD'
	| 'FX_MISSING'
	| 'NOT_LOADED';

export interface UsedSeries {
	key: string;
	name: string;
	/** 원화 수익률 기준 첫·끝 달 */
	from: string;
	to: string;
	historyMonths: number;
	/** 겹치지 않는 H개월 구간 수 */
	independent: number;
	dividendsIncluded: boolean;
	basis: 'total_return' | 'price';
	/** 달러 자산이라 같은 달 환율을 함께 썼는지 */
	withFx: boolean;
	fetchedAt: string;
	primary: string;
	crossCheck: string | null;
	krxRegularClose: boolean;
	sha8: string;
}

export interface TriedSeries {
	key: string;
	name: string;
	reasons: PlanHoldReason[];
}

export type CoresatPlan =
	| { status: 'ready'; core: UsedSeries; satellite: UsedSeries }
	| { status: 'blocked'; reason: string };

export type HistoryPlan =
	| { status: 'unavailable' }
	| { status: 'empty' }
	| { status: 'hold'; tried: TriedSeries[] }
	| {
			status: 'ready';
			request: HistoryRequest;
			used: UsedSeries;
			/** 고른 종목이 보류라 지수로 대체했으면 그 종목과 이유 */
			fallbackFrom: TriedSeries | null;
			coresat: CoresatPlan;
	  };

type Eval = { ok: true; used: UsedSeries; r: MonthlyReturns } | { ok: false; tried: TriedSeries };

export function benchmarksFor(assetClass: 'domestic_stock' | 'overseas_stock'): string[] {
	return assetClass === 'overseas_stock'
		? BENCHMARK_SERIES_KEYS.filter((k) => k !== 'IDX:KOSPI')
		: ['IDX:KOSPI'];
}

function evaluate(key: string, byKey: Map<string, GoalSeries>, months: number): Eval {
	const s = byKey.get(key);
	if (!s) return { ok: false, tried: { key, name: key, reasons: ['NOT_LOADED'] } };
	const reasons = new Set<PlanHoldReason>(
		s.hold.reasons.filter((x) => x !== 'FEW_INDEPENDENT_WINDOWS') as PlanHoldReason[]
	);
	let fx: GoalSeries | null = null;
	if (s.currency === 'USD') {
		fx = byKey.get(FX_SERIES_KEY) ?? null;
		if (!fx) reasons.add('FX_MISSING');
		else if (fx.hold.hold) reasons.add('FX_HOLD');
	}
	const r = krwMonthlyReturns(s, fx);
	const hist = r ? historyMonthsOf(r) : 0;
	if (hist < MIN_HISTORY_MONTHS) reasons.add('SHORT_HISTORY');
	const independent = Math.floor(hist / months);
	if (independent < MIN_INDEPENDENT_WINDOWS) reasons.add('FEW_INDEPENDENT_WINDOWS');
	// 부트스트랩은 연속 12개월 블록, 구간 방식은 연속 H개월이 있어야 결과가 나온다 → 없으면 '계산 중'에 멈추지 않게 보류
	if (r && (windowStarts(r.r, BOOT_BLOCK).length === 0 || windowStarts(r.r, months).length === 0))
		reasons.add('GAPS');
	if (reasons.size > 0 || !r)
		return { ok: false, tried: { key, name: s.name, reasons: [...reasons] } };
	return {
		ok: true,
		r,
		used: {
			key,
			name: s.name,
			from: r.first,
			to: monthAdd(r.first, r.r.length - 1),
			historyMonths: hist,
			independent,
			dividendsIncluded: s.dividends_included,
			basis: s.basis,
			withFx: s.currency === 'USD',
			fetchedAt: s.fetchedAt,
			primary: s.primary,
			crossCheck: s.crossCheck,
			krxRegularClose: s.krxRegularClose,
			sha8: s.sha8
		}
	};
}

/** G9: 가중치 조정(기대수익률·변동폭 %p)을 월 수익률 배열에 반영. 둘 다 0이면 호출하지 않는다 */
function shiftMonthlyReturns(mr: MonthlyReturns, returnPp: number, volPp: number): MonthlyReturns {
	const dm = returnPp / 100 / 12;
	const dv = volPp / 100;
	let scale = 1;
	let mean = 0;
	if (dv !== 0) {
		let sum = 0;
		let cnt = 0;
		for (let i = 0; i < mr.r.length; i++) {
			const x = mr.r[i];
			if (Number.isFinite(x)) {
				sum += x;
				cnt++;
			}
		}
		if (cnt > 1) {
			mean = sum / cnt;
			let ss = 0;
			for (let i = 0; i < mr.r.length; i++) {
				const x = mr.r[i];
				if (Number.isFinite(x)) ss += (x - mean) * (x - mean);
			}
			const annVol = Math.sqrt(ss / (cnt - 1)) * Math.sqrt(12);
			if (annVol > 0) scale = Math.max(0.1, (annVol + dv) / annVol);
		}
	}
	const out = new Float64Array(mr.r.length);
	for (let i = 0; i < mr.r.length; i++) {
		const x = mr.r[i];
		if (!Number.isFinite(x)) {
			out[i] = x;
			continue;
		}
		const next = (scale === 1 ? x : mean + (x - mean) * scale) + dm;
		out[i] = Math.max(-0.99, next);
	}
	return { first: mr.first, r: out };
}

export function planHistory(args: {
	state: GoalSeriesState;
	/** 고른 보유 종목의 시리즈 키(없으면 null) */
	holdingKey: string | null;
	assetClass: 'domestic_stock' | 'overseas_stock';
	months: number;
	start: number;
	monthly: number;
	/** 코어·위성 설정(위성 비중·종목 할인폭, 소수). 없으면 null */
	satellite: { weight: number; discount: number } | null;
	/** G9 가중치 조정(%p). null이거나 둘 다 0이면 G8과 비트 단위로 동일 */
	weightShift?: { returnPp: number; volPp: number } | null;
	/** G12 글라이드 패스 + 조기 달성 이익 실현(null이면 G8/G9과 비트 단위로 동일) */
	protection?: { active: PathProtection; keySuffix: string } | null;
}): HistoryPlan {
	const { state, months } = args;
	if (state.status !== 'ready') return { status: state.status };
	if (state.series.length === 0) return { status: 'empty' };
	const byKey = new Map(state.series.map((s) => [s.series_key, s]));
	const tried: TriedSeries[] = [];

	let holdingEval: Eval | null = null;
	if (args.holdingKey) {
		holdingEval = evaluate(args.holdingKey, byKey, months);
		if (!holdingEval.ok) tried.push(holdingEval.tried);
	}
	let bench: Extract<Eval, { ok: true }> | null = null;
	for (const k of benchmarksFor(args.assetClass)) {
		const e = evaluate(k, byKey, months);
		if (e.ok) {
			bench = e;
			break;
		}
		tried.push(e.tried);
	}
	const main = holdingEval?.ok ? holdingEval : bench;
	if (!main) return { status: 'hold', tried };

	let coresat: CoresatPlan;
	let coresatR: MonthlyReturns | null = null;
	if (!args.satellite) coresat = { status: 'blocked', reason: 'SETTINGS' };
	else if (!args.holdingKey) coresat = { status: 'blocked', reason: 'NO_HOLDING' };
	else if (!holdingEval?.ok) coresat = { status: 'blocked', reason: 'HOLDING_HOLD' };
	else if (!bench) coresat = { status: 'blocked', reason: 'CORE_HOLD' };
	else {
		coresatR = blendMonthly(bench.r, holdingEval.r, args.satellite.weight, args.satellite.discount);
		coresat = coresatR
			? { status: 'ready', core: bench.used, satellite: holdingEval.used }
			: { status: 'blocked', reason: 'NO_OVERLAP' };
	}

	const ws =
		args.weightShift && (args.weightShift.returnPp !== 0 || args.weightShift.volPp !== 0)
			? args.weightShift
			: null;
	const targetR = ws ? shiftMonthlyReturns(main.r, ws.returnPp, ws.volPp) : main.r;
	const adjCoresat =
		ws && coresatR ? shiftMonthlyReturns(coresatR, ws.returnPp, ws.volPp) : coresatR;
	const keyParts = [
		main.used.key,
		main.used.sha8,
		months,
		args.start,
		args.monthly,
		coresat.status === 'ready'
			? `${coresat.core.key}:${coresat.core.sha8}+${coresat.satellite.key}:${coresat.satellite.sha8}@${args.satellite?.weight}/${args.satellite?.discount}`
			: '-'
	];
	if (ws) keyParts.push(`w:${ws.returnPp.toFixed(2)}/${ws.volPp.toFixed(2)}`);
	if (args.protection) keyParts.push(args.protection.keySuffix);
	const key = keyParts.join('|');
	return {
		status: 'ready',
		request: {
			key,
			months,
			start: args.start,
			monthly: args.monthly,
			target: targetR,
			coresat: adjCoresat,
			...(args.protection ? { protection: args.protection.active } : {})
		},
		used: main.used,
		fallbackFrom: holdingEval && !holdingEval.ok ? holdingEval.tried : null,
		coresat
	};
}
