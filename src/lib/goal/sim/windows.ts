/**
 * G8 — 구간 방식: 같은 길이(H개월) 과거 구간을 한 달씩 밀어 전부 계산한다(겹치는 구간 포함). 순수 함수.
 * 빈 달(NaN)이 하나라도 낀 구간은 쓰지 않는다(보간 금지).
 */
import { sampleMonths } from '../assumption';
import type { PathProtection } from '../glidePath';
import { collectPaths, type PathStats } from './paths';

/** 길이 H의 구간 시작 위치(빈 달 없는 것만) */
export function windowStarts(r: Float64Array, H: number): number[] {
	const out: number[] = [];
	let run = 0; // 지금 위치에서 끝나는 연속 유효 달 수
	for (let i = 0; i < r.length; i++) {
		run = Number.isFinite(r[i]) ? run + 1 : 0;
		if (run >= H) out.push(i - H + 1);
	}
	return out;
}

export function rollingWindows(args: {
	r: Float64Array;
	months: number;
	start: number;
	monthly: number;
	protection?: PathProtection | null;
}): PathStats | null {
	const { r, months } = args;
	const starts = windowStarts(r, months);
	if (starts.length === 0) return null;
	return collectPaths({
		n: starts.length,
		months,
		start: args.start,
		monthly: args.monthly,
		sample: sampleMonths(months),
		protection: args.protection,
		next: (p, out) => {
			const s = starts[p];
			for (let m = 0; m < months; m++) out[m] = r[s + m];
		}
	});
}
