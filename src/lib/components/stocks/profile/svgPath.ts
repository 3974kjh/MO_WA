/** 종목 리포트 차트 공용 — 작은 SVG 경로 도우미(d3 없이, NaN은 선을 끊는다). */

export function linePath(
	values: readonly number[],
	x: (i: number) => number,
	y: (v: number) => number
): string {
	let d = '';
	let pen = false;
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (!Number.isFinite(v)) {
			pen = false;
			continue;
		}
		d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
		pen = true;
	}
	return d;
}

/** 위·아래 선 사이 채움(둘 다 유효한 구간만). */
export function bandPath(
	upper: readonly number[],
	lower: readonly number[],
	x: (i: number) => number,
	y: (v: number) => number
): string {
	let d = '';
	let i = 0;
	while (i < upper.length) {
		while (i < upper.length && !(Number.isFinite(upper[i]) && Number.isFinite(lower[i]))) i++;
		const s = i;
		while (i < upper.length && Number.isFinite(upper[i]) && Number.isFinite(lower[i])) i++;
		if (i - s < 2) continue;
		let seg = '';
		for (let k = s; k < i; k++)
			seg += `${k === s ? 'M' : 'L'}${x(k).toFixed(1)},${y(upper[k]).toFixed(1)}`;
		for (let k = i - 1; k >= s; k--) seg += `L${x(k).toFixed(1)},${y(lower[k]).toFixed(1)}`;
		d += `${seg}Z`;
	}
	return d;
}

/** 보기 좋은 눈금 n개(양 끝 포함, 값 범위 안). */
export function niceTicks(lo: number, hi: number, n: number): number[] {
	if (!(hi > lo)) return [lo];
	const raw = (hi - lo) / Math.max(1, n - 1);
	const p = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
	const out: number[] = [];
	for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9 && out.length < n + 2; v += step)
		out.push(v);
	return out;
}

export function md(iso: string): string {
	const [, m, d] = iso.split('-');
	return `${Number(m)}/${Number(d)}`;
}
