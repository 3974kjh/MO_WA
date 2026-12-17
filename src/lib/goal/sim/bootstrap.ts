/**
 * G8 — 블록 부트스트랩: 과거 월 수익률에서 12개월 연속 블록을 무작위(고정 시드)로 뽑아 이어 붙여 H개월 경로를 만든다. 순수 함수.
 * - 블록은 빈 달 없는 연속 구간 안에서만 뽑는다. 마지막 블록은 남은 달만큼 자른다.
 * - 같은 입력·같은 시드는 같은 결과(화면이 입력할 때마다 흔들리지 않는다).
 * - 달러 자산은 입력 수익률이 이미 같은 달 환율과 묶여 있어(series.ts) 블록째 뽑으면 환율·주가 상관이 그대로 남는다.
 */
import { mulberry32, sampleMonths } from '../assumption';
import type { PathProtection } from '../glidePath';
import { collectPaths, type PathStats } from './paths';
import { windowStarts } from './windows';

export const BOOT_BLOCK = 12;
export const BOOT_PATHS = 10_000;
export const BOOT_SEED = 20261218;

export function blockBootstrap(args: {
	r: Float64Array;
	months: number;
	start: number;
	monthly: number;
	paths?: number;
	block?: number;
	seed?: number;
	protection?: PathProtection | null;
}): PathStats | null {
	const { r, months } = args;
	const block = args.block ?? BOOT_BLOCK;
	const starts = windowStarts(r, block);
	if (starts.length === 0) return null;
	const rnd = mulberry32(args.seed ?? BOOT_SEED);
	return collectPaths({
		n: args.paths ?? BOOT_PATHS,
		months,
		start: args.start,
		monthly: args.monthly,
		sample: sampleMonths(months),
		protection: args.protection,
		next: (_p, out) => {
			let m = 0;
			while (m < months) {
				const s = starts[Math.floor(rnd() * starts.length)];
				for (let k = 0; k < block && m < months; k++, m++) out[m] = r[s + k];
			}
		}
	});
}
