/**
 * G8 — 과거 월 수익률로 만든 경로들의 공통 계산(구간 방식·블록 부트스트랩 둘 다 쓴다). 순수 함수.
 *
 * 경로 한 개 = H개월 수익률 열. 평가금액은 math.futureValue와 같은 순서(월초 가치 × (1+r) 뒤 월말 적립).
 * - 적립식(dca): 시작 금액 + 매달 적립
 * - 거치식(lump): 시작 금액만
 * - 낙폭: 적립을 뺀 수익률 지수(기준가)로 잰 최대 낙폭
 */
import { percentile } from '../math';
import type { FanPoint } from '../assumption';
import type { PathProtection } from '../glidePath';

export interface PathStats {
	/** 경로 수 */
	n: number;
	/** 만기 금액(오름차순) */
	dcaSorted: Float64Array;
	lumpSorted: Float64Array;
	/** 경로별 연환산 수익률(기준가, 오름차순) */
	cagrSorted: Float64Array;
	/** 경로별 최대 낙폭(0~1, 경로 순서) */
	drawdowns: Float64Array;
	/** 적립식 분포를 표시할 달별로(경로 차트) */
	points: FanPoint[];
	final: { p5: number; p10: number; p50: number; p90: number };
	/** G12: 조기 달성 이익 실현이 발동한 경로 비율(0~1, 미설정 시 undefined) */
	earlyTriggerShare?: number;
}

const asArr = (a: Float64Array) => a as unknown as number[];

/**
 * 경로를 차례로 받아 통계를 만든다. next(path, out)이 경로의 월 수익률 H개를 out에 채운다.
 */
export function collectPaths(args: {
	n: number;
	months: number;
	start: number;
	monthly: number;
	sample: readonly number[];
	next: (path: number, out: Float64Array) => void;
	protection?: PathProtection | null;
}): PathStats {
	const { n, months, start, monthly, sample } = args;
	const prot = args.protection ?? null;
	const S = sample.length;
	const col = new Int32Array(months + 1).fill(-1);
	sample.forEach((m, i) => (col[m] = i));
	const values = new Float64Array(n * S);
	const dca = new Float64Array(n);
	const lump = new Float64Array(n);
	const cagr = new Float64Array(n);
	const dd = new Float64Array(n);
	const buf = new Float64Array(months);
	let earlyTriggers = 0;
	for (let p = 0; p < n; p++) {
		args.next(p, buf);
		let v = start;
		let nav = 1;
		let peak = 1;
		let worst = 0;
		let triggered = false;
		let safeFloor = 0;
		if (col[0] >= 0) values[p * S + col[0]] = v;
		if (!prot) {
			for (let m = 1; m <= months; m++) {
				const g = 1 + buf[m - 1];
				v = v * g + monthly;
				nav *= g;
				if (nav > peak) peak = nav;
				else if (1 - nav / peak > worst) worst = 1 - nav / peak;
				const c = col[m];
				if (c >= 0) values[p * S + c] = v;
			}
		} else {
			const sw = prot.stockWeights;
			const safeG = 1 + prot.safeMonthlyRate;
			const ep = prot.earlyProfit;
			for (let m = 1; m <= months; m++) {
				const sched = sw ? sw[m] : 1;
				const stockW = triggered ? Math.min(sched, 1 - safeFloor) : sched;
				const g = stockW * (1 + buf[m - 1]) + (1 - stockW) * safeG;
				v = v * g + monthly;
				nav *= g;
				if (nav > peak) peak = nav;
				else if (1 - nav / peak > worst) worst = 1 - nav / peak;
				if (!triggered && ep && v >= ep.triggerAmount) {
					triggered = true;
					safeFloor = ep.shiftRatio;
					earlyTriggers++;
				}
				const c = col[m];
				if (c >= 0) values[p * S + c] = v;
			}
		}
		dca[p] = v;
		lump[p] = start * nav;
		cagr[p] = nav > 0 ? Math.pow(nav, 12 / months) - 1 : -1;
		dd[p] = worst;
	}
	const points: FanPoint[] = [];
	const tmp = new Float64Array(n);
	for (let c = 0; c < S; c++) {
		for (let p = 0; p < n; p++) tmp[p] = values[p * S + c];
		tmp.sort();
		const q = (x: number) => percentile(asArr(tmp), x) as number;
		points.push({ month: sample[c], p10: q(0.1), p50: q(0.5), p90: q(0.9) });
	}
	dca.sort();
	lump.sort();
	cagr.sort();
	const q = (x: number) => percentile(asArr(dca), x) as number;
	return {
		n,
		dcaSorted: dca,
		lumpSorted: lump,
		cagrSorted: cagr,
		drawdowns: dd,
		points,
		final: { p5: q(0.05), p10: q(0.1), p50: q(0.5), p90: q(0.9) },
		...(prot?.earlyProfit ? { earlyTriggerShare: n > 0 ? earlyTriggers / n : 0 } : {})
	};
}

/** 오름차순 배열에서 threshold 이상인 비율(0~1) */
export function shareAtLeast(sorted: Float64Array, threshold: number): number {
	const n = sorted.length;
	if (n === 0) return Number.NaN;
	let lo = 0;
	let hi = n;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (sorted[mid] < threshold) lo = mid + 1;
		else hi = mid;
	}
	return (n - lo) / n;
}

export function quantile(sorted: Float64Array, p: number): number {
	return percentile(asArr(sorted), p) as number;
}
