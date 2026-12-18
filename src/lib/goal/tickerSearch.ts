/**
 * G14a: 비보유 종목 검색·직접 코드 입력 정규화 순수 모듈.
 */
import { SERIES_KEY_RE } from './returnSeries';

export interface TickerCandidate {
	id: string;
	name: string;
	ticker: string;
	currency: 'KRW' | 'USD';
	market: string;
	source: 'instrument' | 'naver' | 'yahoo' | 'manual';
}

const KRX_CODE_RE = /^\d{6}$/;
const US_TICKER_RE = /^[A-Z]{1,5}(?:[.-][A-Z0-9]{1,2})?$/;

/** 검색어 정리(제어문자 제거 · 최대 40자) */
export function sanitizeSearchQuery(raw: string): string {
	return raw
		.replace(/[\p{Cc}\p{Cf}]/gu, '')
		.trim()
		.slice(0, 40);
}

/** PostgREST ilike 필터용 와일드카드·구분자 이스케이프 */
export function escapeIlike(raw: string): string {
	return raw.replace(/[\\%_,()"*]/g, '');
}

/** 사용자가 직접 입력한 종목코드(국내 6자리 또는 미국 티커)를 후보로 변환 */
export function parseManualTicker(raw: string): TickerCandidate | null {
	const cleaned = sanitizeSearchQuery(raw).toUpperCase();
	if (!cleaned) return null;
	if (KRX_CODE_RE.test(cleaned)) {
		return {
			id: `ext:KRX:${cleaned}`,
			name: cleaned,
			ticker: cleaned,
			currency: 'KRW',
			market: 'KRX',
			source: 'manual'
		};
	}
	if (US_TICKER_RE.test(cleaned) && SERIES_KEY_RE.test(`US:${cleaned}`)) {
		return {
			id: `ext:US:${cleaned}`,
			name: cleaned,
			ticker: cleaned,
			currency: 'USD',
			market: 'US',
			source: 'manual'
		};
	}
	return null;
}

const SOURCE_PRIORITY: Record<TickerCandidate['source'], number> = {
	instrument: 0,
	naver: 1,
	yahoo: 2,
	manual: 3
};

/** (currency, ticker) 기준 중복 제거 및 우선순위 정렬 */
export function dedupeCandidates(list: readonly TickerCandidate[], limit = 12): TickerCandidate[] {
	const best = new Map<string, TickerCandidate>();
	for (const item of list) {
		const ticker = item.ticker.trim().toUpperCase();
		if (!ticker) continue;
		const key = `${item.currency}:${ticker}`;
		const prev = best.get(key);
		if (!prev || SOURCE_PRIORITY[item.source] < SOURCE_PRIORITY[prev.source]) {
			best.set(key, { ...item, ticker });
		}
	}
	return [...best.values()].slice(0, limit);
}

/** 시장 문자열·티커로 원화/달러 통화 추론 */
export function currencyForMarket(
	market: string | null | undefined,
	ticker: string
): 'KRW' | 'USD' {
	if (KRX_CODE_RE.test(ticker.trim())) return 'KRW';
	const m = (market ?? '').toUpperCase();
	if (
		m.includes('KRX') ||
		m.includes('KOSPI') ||
		m.includes('KOSDAQ') ||
		m === 'KR' ||
		m === 'KS' ||
		m === 'KQ'
	) {
		return 'KRW';
	}
	return 'USD';
}
