/**
 * return_series 정규 해시(G7b L-1). FDR 배치(fdr_batch/core.py canonical_hash)와 같은 바이트를 만든다:
 *   json.dumps({"v":1,"series_key","basis","currency","first_month","levels"}, sort_keys=True, separators=(",",":"), ensure_ascii=False)
 * 파이썬 float repr 규칙을 그대로 따른다(가장 짧은 왕복 자릿수, 1e-4 미만·1e16 이상은 지수 'e-05'/'e+16', 정수 값은 '.0').
 * 해시가 덮는 범위는 위 6칸뿐이다 — 이름·출처·품질 칸 변화는 해시가 아니라 내용 비교로 잡는다(returnSeries.ts).
 */
import { CONTRACT_VERSION } from '$lib/goal/returnSeries';

/** 파이썬 repr(float)와 같은 글자. 유한한 수만 받는다 */
export function pyFloat(x: number): string {
	if (!Number.isFinite(x)) throw new RangeError('non-finite level');
	if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
	const a = Math.abs(x);
	if (a >= 1e-4 && a < 1e16) {
		const s = String(x);
		return /[.e]/.test(s) ? s : s + '.0';
	}
	const [mant, exp] = x.toExponential().split('e');
	const n = Number(exp);
	return mant + 'e' + (n < 0 ? '-' : '+') + String(Math.abs(n)).padStart(2, '0');
}

export function canonicalReturnSeriesJson(it: {
	series_key: string;
	basis: string;
	currency: string;
	first_month: string;
	levels: readonly (number | null)[];
}): string {
	const levels = '[' + it.levels.map((v) => (v === null ? 'null' : pyFloat(v))).join(',') + ']';
	// sort_keys: basis, currency, first_month, levels, series_key, v
	return (
		'{"basis":' +
		JSON.stringify(it.basis) +
		',"currency":' +
		JSON.stringify(it.currency) +
		',"first_month":' +
		JSON.stringify(it.first_month) +
		',"levels":' +
		levels +
		',"series_key":' +
		JSON.stringify(it.series_key) +
		',"v":' +
		String(CONTRACT_VERSION) +
		'}'
	);
}

export async function canonicalReturnSeriesSha256(
	it: Parameters<typeof canonicalReturnSeriesJson>[0]
): Promise<string> {
	const bytes = new TextEncoder().encode(canonicalReturnSeriesJson(it));
	const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	let out = '';
	for (const b of d) out += b.toString(16).padStart(2, '0');
	return out;
}
