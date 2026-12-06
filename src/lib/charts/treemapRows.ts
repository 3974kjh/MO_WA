/**
 * 트리맵 칸 수만 미리 센다(지연 청크가 오기 전 자리 높이용). treemap.ts의 묶음 규칙과 같다:
 * 2% 미만 또는 12칸을 넘는 항목은 '기타' 한 칸, 묶일 것이 하나뿐이면 그대로.
 */
export const TM_MAX_CELLS = 12;
export const TM_MIN_PCT = 2;

export function treemapRowCount(items: readonly { value: number }[]): number {
	return treemapRowShape(items).rows;
}

/** 칸 수 + '기타'가 둘 이상을 묶는지(범례에 묶인 이름 줄이 한 줄 더 생긴다) */
export function treemapRowShape(items: readonly { value: number }[]): {
	rows: number;
	grouped: boolean;
} {
	const vals = items.map((i) => i.value).filter((v) => Number.isFinite(v) && v > 0);
	const total = vals.reduce((a, b) => a + b, 0);
	if (total <= 0) return { rows: 0, grouped: false };
	let keep = vals.filter((v) => (v / total) * 100 >= TM_MIN_PCT).length;
	let other = vals.length - keep;
	if (keep + (other ? 1 : 0) > TM_MAX_CELLS) {
		other += keep - (TM_MAX_CELLS - 1);
		keep = TM_MAX_CELLS - 1;
	}
	return { rows: keep + (other > 0 ? 1 : 0), grouped: other > 1 };
}
