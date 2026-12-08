/**
 * §29 칩 줄 넘침 계산(순수 함수) — 측정한 폭 배열로 "줄에 둘 칩"과 "더보기에 넣을 칩"을 정한다.
 * OverflowChips(필터 줄 + 더보기)와 TagRow(카드 안 태그 한 줄 + +N)가 같이 쓴다.
 */
export interface ChipItem {
	id: string;
	label: string;
	/** 칩 옆 건수(선택) */
	count?: number;
}

export interface FitInput {
	/** 칩마다 보이는 폭(px). 순서가 곧 표시 순서 */
	widths: number[];
	/** 줄 폭(px) */
	avail: number;
	/** 칩 사이 간격(px) */
	gap: number;
	/** 숨은 칩이 n개일 때 '더보기' 버튼 폭(px) */
	moreW: (hidden: number) => number;
	/**
	 * 고른 칩의 위치(첫 칩=기본값은 -1로 둔다). 줄에서 밀려나면 더보기 바로 앞으로 올려 보인다.
	 * TagRow는 승격이 없으니 -1.
	 */
	promote?: number;
}

export interface FitResult {
	/** 줄에 보일 칩의 위치(왼쪽부터 화면 순서, 승격된 칩은 맨 끝) */
	visible: number[];
	/** 더보기에 넣을 칩의 위치(원래 순서) */
	hidden: number[];
}

/** `칩 폭 합 + 간격 + (숨은 칩이 있으면 간격 + 더보기 폭)` */
function rowWidth(ws: number[], hidden: number, gap: number, moreW: (n: number) => number) {
	let t = gap * Math.max(0, ws.length - 1);
	for (const w of ws) t += w;
	if (hidden > 0) t += (ws.length ? gap : 0) + moreW(hidden);
	return t;
}

export function fitChips({ widths, avail, gap, moreW, promote = -1 }: FitInput): FitResult {
	const n = widths.length;
	const all = widths.map((_, i) => i);
	if (n === 0) return { visible: [], hidden: [] };
	// 들어가는 최대 k(최소 1 = 기본값 칩). 마지막 칩까지 다 들어가면 더보기 버튼이 필요 없다
	let k = 1;
	for (let c = n; c >= 1; c--) {
		if (rowWidth(widths.slice(0, c), n - c, gap, moreW) <= avail) {
			k = c;
			break;
		}
	}
	if (k >= n) return { visible: all, hidden: [] };
	// 고른 칩이 밀려났으면 더보기 바로 앞으로 올리고, 그 자리만큼 앞쪽 칩을 줄인다.
	// 아주 좁아 '기본값 + 고른 칩 + 더보기'도 안 들어가면 기본값 칩을 뺀다(초기화는 더보기 안에 있다)
	if (promote >= k && promote < n) {
		let k2 = k;
		while (
			k2 > 0 &&
			rowWidth([...widths.slice(0, k2), widths[promote]], n - k2 - 1, gap, moreW) > avail
		)
			k2--;
		const visible = [...all.slice(0, k2), promote];
		return { visible, hidden: all.filter((i) => !visible.includes(i)) };
	}
	return { visible: all.slice(0, k), hidden: all.slice(k) };
}

/** 승격할 칩 위치: 기본값이 아닌 칩을 골랐으면 그 위치, 아니면 -1 */
export function promoteIndex(ids: string[], value: string, defaultId: string): number {
	return value === defaultId ? -1 : ids.indexOf(value);
}

/** '+N' 글자 수가 달라질 때 더보기 폭을 보정한다(숫자 한 자 ≈ 8px). base = 지금 잰 폭, digitsNow = 지금 숫자 자릿수 */
export function moreWidthFn(base: number, digitsNow: number, digitW = 8) {
	return (n: number) => base + digitW * (String(Math.max(1, n)).length - digitsNow);
}
