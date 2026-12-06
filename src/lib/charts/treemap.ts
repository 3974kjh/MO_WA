/**
 * 트리맵 계산(t498·t499). 화면과 떼어 둔 순수 함수. 파이·도넛 대신 비중은 모두 트리맵으로 그린다.
 * 배치는 squarified(Bruls 2000): 큰 항목부터 한 줄씩 채우며 칸이 정사각형에 가깝게 한다.
 */
import { TM_MAX_CELLS, TM_MIN_PCT } from './treemapRows';
export const TM_W = 100;
export const TM_H = 62;
export { TM_MAX_CELLS, TM_MIN_PCT, treemapRowCount, treemapRowShape } from './treemapRows';
export const TM_OTHER = '기타';
export const TM_OWN_OTHER = '기타 (개별)';

export interface TreemapInput {
	label: string;
	/** 비중의 근거 값(금액·% 등 같은 단위면 무엇이든). 0 이하·NaN은 뺀다 */
	value: number;
	/** 수익률(%) — 있으면 상세·범례에 빨강(상승)·파랑(하락)으로 보인다 */
	delta?: number | null;
}

export interface TreemapCell {
	label: string;
	value: number;
	/** 전체 대비 % (0~100) */
	pct: number;
	delta?: number | null;
	/** '기타' 칸이면 묶인 원래 항목 이름들 */
	members?: string[];
	/** 0=가장 큰 칸(강조색), 이후 회색이 점점 옅어진다 */
	rank: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

type Rect = { x: number; y: number; w: number; h: number };

/** 값(내림차순)을 W×H 안의 칸으로 나눈다. 넓이는 값에 비례한다. */
export function squarify(values: readonly number[], W = TM_W, H = TM_H): Rect[] {
	const total = values.reduce((a, b) => a + b, 0);
	if (!(total > 0) || !(W > 0) || !(H > 0)) return values.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
	const area = values.map((v) => (v / total) * W * H);
	const out: Rect[] = [];
	let x = 0;
	let y = 0;
	let w = W;
	let h = H;
	// 줄(row)의 가장 나쁜 가로세로비(작을수록 정사각형에 가깝다)
	const worst = (s: number, mx: number, mn: number, side: number) =>
		Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
	for (let i = 0; i < area.length; ) {
		const side = Math.min(w, h);
		let s = area[i];
		let j = i + 1;
		let cur = worst(s, area[i], area[i], side);
		// 내림차순이라 줄의 최댓값은 첫 값, 최솟값은 마지막 값
		while (j < area.length) {
			const next = worst(s + area[j], area[i], area[j], side);
			if (next > cur) break;
			cur = next;
			s += area[j++];
		}
		if (w >= h) {
			const cw = s / h;
			let cy = y;
			for (let k = i; k < j; k++) {
				out.push({ x, y: cy, w: cw, h: area[k] / cw });
				cy += area[k] / cw;
			}
			x += cw;
			w -= cw;
		} else {
			const rh = s / w;
			let cx = x;
			for (let k = i; k < j; k++) {
				out.push({ x: cx, y, w: area[k] / rh, h: rh });
				cx += area[k] / rh;
			}
			y += rh;
			h -= rh;
		}
		i = j;
	}
	return out;
}

/**
 * 칸 정리: 큰 순서로 정렬하고, 2% 미만이거나 12칸을 넘는 작은 항목은 '기타' 한 칸으로 묶는다(맨 뒤).
 * 묶일 항목이 하나뿐이면 묶지 않고 그대로 둔다. 원래 이름이 '기타'인 항목은 묶음과 구분한다.
 */
export function treemapCells(items: readonly TreemapInput[]): TreemapCell[] {
	const valid = items.filter((it) => Number.isFinite(it.value) && it.value > 0);
	const total = valid.reduce((a, b) => a + b.value, 0);
	if (total <= 0) return [];
	const sorted = [...valid].sort((a, b) => b.value - a.value);
	let keep = sorted.filter((it) => (it.value / total) * 100 >= TM_MIN_PCT);
	let other = sorted.filter((it) => (it.value / total) * 100 < TM_MIN_PCT);
	if (keep.length + (other.length ? 1 : 0) > TM_MAX_CELLS) {
		other = [...keep.slice(TM_MAX_CELLS - 1), ...other];
		keep = keep.slice(0, TM_MAX_CELLS - 1);
	}
	if (other.length === 1) {
		keep = [...keep, other[0]];
		other = [];
	}
	const grouped = other.length > 0;
	const base = keep.map((it) => ({
		label: grouped && it.label === TM_OTHER ? TM_OWN_OTHER : it.label,
		value: it.value,
		delta: it.delta,
		members: undefined as string[] | undefined
	}));
	if (grouped) {
		base.push({
			label: TM_OTHER,
			value: other.reduce((a, b) => a + b.value, 0),
			delta: undefined,
			members: other.map((o) => o.label)
		});
	}
	const rects = squarify(base.map((b) => b.value));
	return base.map((b, i) => ({ ...b, pct: (b.value / total) * 100, rank: i, ...rects[i] }));
}

/**
 * 칸 바탕: 가장 큰 칸만 강조색, 나머지는 순서대로 옅어지는 회색(테마 토큰 혼합이라 다크·라이트 공통).
 * 12칸(2~11위)이 모두 다른 명도가 되게 33%→9%를 고르게 나눈다(예전엔 7위부터 같은 회색).
 */
export function cellBg(rank: number): string {
	if (rank === 0) return 'var(--color-accent)';
	const p = Math.max(9, Math.round(33 - (rank - 1) * 2.4));
	return `color-mix(in srgb, var(--color-text) ${p}%, var(--color-surface-2))`;
}
export const cellFg = (rank: number): string =>
	rank === 0 ? 'var(--color-on-accent)' : 'var(--color-text)';

/** 칸을 글자 크기로 나눈다: 이름+% / % 만 / 없음(탭하면 상세). 폭·높이는 px. */
export function labelTier(wPx: number, hPx: number): 2 | 1 | 0 {
	if (wPx >= 64 && hPx >= 40) return 2;
	if (wPx >= 40 && hPx >= 22) return 1; // '2.7%'가 줄바꿈 없이 들어가는 폭
	return 0;
}

export function treemapSummary(title: string, cells: readonly TreemapCell[]): string {
	if (cells.length === 0) return `${title}. 데이터 없음`;
	const top = cells
		.slice(0, 3)
		.map((s) => `${s.label} ${s.pct.toFixed(1)}%`)
		.join(', ');
	return `${title}. ${top}${cells.length > 3 ? ` 외 ${cells.length - 3}개` : ''}`;
}
