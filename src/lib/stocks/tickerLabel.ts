/**
 * 묶음 5(사용자 요청 2026-12-01 08:27): 화면에는 종목 코드 대신 종목명을 보인다.
 * - 이름은 instruments(name) 먼저, 없으면 코드 그대로(폴백).
 * - 표시만 바꾼다: URL 파라미터·필터 값·폼 전송 값은 계속 코드다(이 모듈은 값을 만들지 않는다).
 */
export type TickerNames = ReadonlyMap<string, string>;

export const NO_TICKER_NAMES: TickerNames = new Map();

const norm = (t: string) => t.trim().toUpperCase();

/** {ticker, name} 행들 → 코드→이름 표. 빈 이름·이름이 코드와 같은 행은 넣지 않는다. 같은 코드는 처음 것. */
export function tickerNameMap(
	rows: Iterable<{ ticker: string | null | undefined; name: string | null | undefined }>
): Map<string, string> {
	const out = new Map<string, string>();
	for (const r of rows) {
		const t = r.ticker?.trim();
		const n = r.name?.trim();
		if (!t || !n || n === t || out.has(norm(t))) continue;
		out.set(norm(t), n);
	}
	return out;
}

/** 표시용 이름(없으면 코드). 코드 대소문자·앞뒤 공백은 무시하고 찾는다. */
export function tickerLabel(ticker: string, names: TickerNames = NO_TICKER_NAMES): string {
	return names.get(norm(ticker)) ?? ticker.trim();
}

/** 이름 + 보조로 작게 보일 코드(이름을 찾았을 때만). 이름이 없으면 code는 null이고 label이 코드다. */
export function tickerDisplay(
	ticker: string,
	names: TickerNames = NO_TICKER_NAMES
): { label: string; code: string | null } {
	const name = names.get(norm(ticker));
	return name ? { label: name, code: ticker.trim() } : { label: ticker.trim(), code: null };
}

/**
 * 셀렉트 option 글자처럼 보조 글자를 따로 둘 수 없는 곳: 이름만, 같은 이름이 둘 이상이면 `이름 (코드)`로 구분.
 * 돌려주는 순서·값은 입력 그대로(값은 코드).
 */
export function tickerOptions(
	tickers: readonly string[],
	names: TickerNames = NO_TICKER_NAMES
): { value: string; label: string }[] {
	const labels = tickers.map((t) => tickerLabel(t, names));
	const seen = new Map<string, number>();
	for (const l of labels) seen.set(l, (seen.get(l) ?? 0) + 1);
	return tickers.map((t, i) => ({
		value: t,
		label: (seen.get(labels[i]) ?? 0) > 1 && labels[i] !== t ? `${labels[i]} (${t})` : labels[i]
	}));
}
