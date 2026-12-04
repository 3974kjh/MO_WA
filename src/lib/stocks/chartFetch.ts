/**
 * 종목 상세 차트 배열(시세·지수)을 브라우저에서 한 번만 받는다.
 * 같은 종목·같은 리포트 버전의 요청은 하나로 합친다(시세 차트·상대수익률 차트가 같은 응답을 쓴다).
 * 실패한 약속은 기억하지 않는다(다시 시도가 새로 요청한다).
 */
import type { StockChartData } from './profile';

const inflight = new Map<string, Promise<StockChartData>>();

export const chartUrl = (ticker: string, version: string): string =>
	`/stocks/${encodeURIComponent(ticker)}/chart?v=${encodeURIComponent(version)}`;

export function fetchStockChart(
	ticker: string,
	version: string,
	fetchFn: typeof fetch = fetch
): Promise<StockChartData> {
	const url = chartUrl(ticker, version);
	const hit = inflight.get(url);
	if (hit) return hit;
	const p = (async () => {
		const res = await fetchFn(url, { headers: { accept: 'application/json' } });
		if (!res.ok) throw new Error(`chart ${res.status}`);
		const d = (await res.json()) as Partial<StockChartData> | null;
		if (!d || !Array.isArray(d.rows)) throw new Error('chart shape');
		return { generated_at: d.generated_at ?? '', rows: d.rows, bench: d.bench ?? null };
	})();
	inflight.set(url, p);
	p.catch(() => {
		if (inflight.get(url) === p) inflight.delete(url);
	});
	return p;
}

/** 테스트용 */
export function resetStockChartCache(): void {
	inflight.clear();
}
