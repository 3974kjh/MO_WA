/**
 * 사용자가 넣은 기대수익률·변동성 '가정'으로 그린 경로 분포. G4(1단계). 순수 함수.
 *
 * 이 값은 과거 데이터가 아니라 가정의 결과다. 화면은 반드시 '가정'이라고 표시하고, 달성 확률로 부르지 않는다(확률은 G8에서 과거 데이터로).
 *
 * 모델
 * - 월별 로그정규: 한 달 수익 = g × exp(σm·z − σm²/2) − 1, g = (1+연 기대수익률)^(1/12), σm = 연 변동성/√12. 기댓값이 g가 되도록 −σm²/2를 둔다.
 * - 여러 자산(코어·위성)은 같은 충격 z를 공유한다(상관 1). 분산 효과를 인정하지 않는 보수적 가정이다. 매달 목표 비중으로 재조정.
 * - 적립은 월말, 마지막에 성장 먼저(math.futureValue와 같은 순서). 변동성 0이면 futureValue와 정확히 같다.
 * - 낙폭은 적립을 뺀 '수익률 지수(기준가)'로 잰다 — 적립이 섞인 평가금액으로 재면 낙폭이 줄어 보인다.
 * - 난수는 고정 시드(mulberry32 + Box–Muller)라 같은 입력은 같은 결과다(화면이 입력할 때마다 흔들리지 않는다).
 */
import type { PathProtection } from './glidePath';
import { annualToMonthly, percentile } from './math';

export const ASSUMPTION_SEED = 20261218;
export const DEFAULT_PATHS = 1000;
export const MAX_SAMPLE_POINTS = 61;
export const MAX_MONTHS = 600;

export interface AssetAssumption {
	/** 포트폴리오 안 비중(합 1) */
	weight: number;
	/** 연 기대수익률(소수, 원화 기준으로 사용자가 넣은 값) */
	annualRate: number;
	/** 연 변동성(소수) */
	volatility: number;
}

export interface FanPoint {
	month: number;
	p10: number;
	p50: number;
	p90: number;
}

export interface AssumedRun {
	months: number;
	paths: number;
	points: FanPoint[];
	/** 만기 금액 분포(원, 적립 포함) */
	final: { p5: number; p10: number; p50: number; p90: number };
	/** 경로별 최대 낙폭(0~1) */
	drawdowns: Float64Array;
	/** G12: 조기 달성 이익 실현 발동 비율(0~1) */
	earlyTriggerShare?: number;
}

export type AssumedResult = { ok: true; run: AssumedRun } | { ok: false; reason: 'INVALID_INPUT' };

/** 고정 시드 난수(0~1). 과거 데이터 부트스트랩(sim/bootstrap.ts)도 같은 생성기를 쓴다 */
export function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** 표시할 달: 0과 마지막 달을 포함해 최대 MAX_SAMPLE_POINTS개, 간격은 같게(마지막만 짧을 수 있다) */
export function sampleMonths(months: number, maxPoints: number = MAX_SAMPLE_POINTS): number[] {
	if (!Number.isInteger(months) || months < 1) return [];
	if (months + 1 <= maxPoints) return Array.from({ length: months + 1 }, (_, i) => i);
	const step = Math.ceil(months / (maxPoints - 1));
	const out: number[] = [];
	for (let m = 0; m < months; m += step) out.push(m);
	out.push(months);
	return out;
}

export function simulateAssumed(args: {
	start: number;
	monthly: number;
	months: number;
	assets: readonly AssetAssumption[];
	paths?: number;
	seed?: number;
	protection?: PathProtection | null;
}): AssumedResult {
	const { start, monthly, months, assets } = args;
	const paths = args.paths ?? DEFAULT_PATHS;
	const bad = { ok: false, reason: 'INVALID_INPUT' } as const;
	if (
		!(Number.isInteger(months) && months >= 1 && months <= MAX_MONTHS) ||
		!Number.isInteger(paths) ||
		paths < 10 ||
		![start, monthly].every((v) => Number.isFinite(v) && v >= 0) ||
		assets.length === 0
	)
		return bad;
	let wsum = 0;
	for (const a of assets) {
		if (
			![a.weight, a.annualRate, a.volatility].every(Number.isFinite) ||
			a.weight < 0 ||
			!(a.annualRate > -1) ||
			a.volatility < 0 ||
			a.volatility > 5
		)
			return bad;
		wsum += a.weight;
	}
	if (Math.abs(wsum - 1) > 1e-9) return bad;

	const g = assets.map((a) => 1 + annualToMonthly(a.annualRate));
	const sm = assets.map((a) => a.volatility / Math.sqrt(12));
	const half = sm.map((s) => (s * s) / 2);
	const w = assets.map((a) => a.weight);
	const flat = assets.every((a) => a.volatility === 0);

	const sample = sampleMonths(months);
	const col = new Map<number, number>();
	sample.forEach((m, i) => col.set(m, i));
	const S = sample.length;
	const values = new Float64Array(paths * S);
	const drawdowns = new Float64Array(paths);
	const rnd = mulberry32(args.seed ?? ASSUMPTION_SEED);
	let spare: number | null = null;
	const normal = (): number => {
		if (spare !== null) {
			const s = spare;
			spare = null;
			return s;
		}
		let u = 0;
		while (u === 0) u = rnd();
		const v = rnd();
		const r = Math.sqrt(-2 * Math.log(u));
		spare = r * Math.sin(2 * Math.PI * v);
		return r * Math.cos(2 * Math.PI * v);
	};

	const prot = args.protection ?? null;
	let earlyTriggers = 0;
	for (let p = 0; p < paths; p++) {
		let value = start;
		let nav = 1;
		let peak = 1;
		let worst = 0;
		let triggered = false;
		let safeFloor = 0;
		values[p * S + 0] = value;
		for (let m = 1; m <= months; m++) {
			const z = flat ? 0 : normal();
			let growth = 0;
			for (let k = 0; k < g.length; k++) growth += w[k] * g[k] * Math.exp(sm[k] * z - half[k]);
			if (prot) {
				const sched = prot.stockWeights ? prot.stockWeights[m] : 1;
				const stockW = triggered ? Math.min(sched, 1 - safeFloor) : sched;
				growth = stockW * growth + (1 - stockW) * (1 + prot.safeMonthlyRate);
			}
			value = value * growth + monthly;
			nav *= growth;
			if (nav > peak) peak = nav;
			else {
				const dd = 1 - nav / peak;
				if (dd > worst) worst = dd;
			}
			if (prot?.earlyProfit && !triggered && value >= prot.earlyProfit.triggerAmount) {
				triggered = true;
				safeFloor = prot.earlyProfit.shiftRatio;
				earlyTriggers++;
			}
			const c = col.get(m);
			if (c !== undefined) values[p * S + c] = value;
		}
		drawdowns[p] = worst;
	}

	const points: FanPoint[] = [];
	const tmp = new Float64Array(paths);
	let final = { p5: 0, p10: 0, p50: 0, p90: 0 };
	for (let c = 0; c < S; c++) {
		for (let p = 0; p < paths; p++) tmp[p] = values[p * S + c];
		tmp.sort();
		const arr = tmp as unknown as number[];
		const q = (x: number) => percentile(arr, x) as number;
		points.push({ month: sample[c], p10: q(0.1), p50: q(0.5), p90: q(0.9) });
		if (c === S - 1) final = { p5: q(0.05), p10: q(0.1), p50: q(0.5), p90: q(0.9) };
	}
	return {
		ok: true,
		run: {
			months,
			paths,
			points,
			final,
			drawdowns,
			...(prot?.earlyProfit ? { earlyTriggerShare: paths > 0 ? earlyTriggers / paths : 0 } : {})
		}
	};
}
