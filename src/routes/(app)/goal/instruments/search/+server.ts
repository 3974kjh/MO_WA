import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import {
	currencyForMarket,
	dedupeCandidates,
	escapeIlike,
	parseManualTicker,
	sanitizeSearchQuery,
	type TickerCandidate
} from '$lib/goal/tickerSearch';
import { SERIES_KEY_RE } from '$lib/goal/returnSeries';

const NO_STORE = { 'cache-control': 'no-store' } as const;
const EXT_TIMEOUT_MS = 1800;

interface NaverAcItem {
	code?: string;
	name?: string;
	typeCode?: string;
	nationCode?: string;
}

interface YahooQuote {
	symbol?: string;
	shortname?: string;
	longname?: string;
	exchange?: string;
	quoteType?: string;
}

async function fetchNaver(q: string, fetcher: typeof fetch): Promise<TickerCandidate[]> {
	const url = `https://ac.stock.naver.com/ac?q=${encodeURIComponent(q)}&target=stock,etf`;
	const res = await fetcher(url, {
		signal: AbortSignal.timeout(EXT_TIMEOUT_MS),
		headers: { accept: 'application/json' }
	});
	if (!res.ok) return [];
	const body = (await res.json()) as { items?: NaverAcItem[] };
	const out: TickerCandidate[] = [];
	for (const it of body.items ?? []) {
		const code = (it.code ?? '').trim().toUpperCase();
		const name = (it.name ?? '').trim();
		if (!code || !name) continue;
		const isKr = (it.nationCode ?? '').toUpperCase() === 'KOR' || /^\d{6}$/.test(code);
		const currency: 'KRW' | 'USD' = isKr ? 'KRW' : 'USD';
		const prefix = currency === 'KRW' ? 'KRX' : 'US';
		if (!SERIES_KEY_RE.test(`${prefix}:${code}`)) continue;
		out.push({
			id: `ext:${prefix}:${code}`,
			name: name.slice(0, 80),
			ticker: code.slice(0, 20),
			currency,
			market: (it.typeCode ?? prefix).slice(0, 20),
			source: 'naver'
		});
	}
	return out;
}

async function fetchYahoo(q: string, fetcher: typeof fetch): Promise<TickerCandidate[]> {
	const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&enableFuzzyQuery=false`;
	const res = await fetcher(url, {
		signal: AbortSignal.timeout(EXT_TIMEOUT_MS),
		headers: { accept: 'application/json' }
	});
	if (!res.ok) return [];
	const body = (await res.json()) as { quotes?: YahooQuote[] };
	const out: TickerCandidate[] = [];
	for (const it of body.quotes ?? []) {
		const qt = (it.quoteType ?? '').toUpperCase();
		if (qt && qt !== 'EQUITY' && qt !== 'ETF') continue;
		const rawSym = (it.symbol ?? '').trim().toUpperCase();
		if (!rawSym) continue;
		const isKrSuffix = rawSym.endsWith('.KS') || rawSym.endsWith('.KQ');
		const ticker = isKrSuffix ? rawSym.slice(0, -3) : rawSym;
		const currency = isKrSuffix ? 'KRW' : currencyForMarket(it.exchange, ticker);
		const prefix = currency === 'KRW' ? 'KRX' : 'US';
		if (!SERIES_KEY_RE.test(`${prefix}:${ticker}`)) continue;
		const name = (it.shortname || it.longname || ticker).trim();
		out.push({
			id: `ext:${prefix}:${ticker}`,
			name: name.slice(0, 80),
			ticker: ticker.slice(0, 20),
			currency,
			market: (it.exchange ?? prefix).slice(0, 20),
			source: 'yahoo'
		});
	}
	return out;
}

/**
 * GET /goal/instruments/search?q=...
 * 1) 사용자의 instruments 테이블(관심·보유·등록 종목) 검색
 * 2) 공개 종목 자동완성(네이버/야후, 1.8초 타임아웃 · 실패 시 조용히 폴백)
 * 3) 유효한 티커 코드면 직접 추가 후보 포함
 */
export const GET: RequestHandler = async ({ url, locals, fetch: kitFetch }) => {
	const user = requireUser(locals.user);
	const q = sanitizeSearchQuery(url.searchParams.get('q') ?? '');
	if (!q) return json({ items: [], degraded: false }, { headers: NO_STORE });

	const candidates: TickerCandidate[] = [];
	let degraded = false;

	// 1. 사용자 instruments 테이블 조회
	const safePattern = escapeIlike(q);
	if (safePattern) {
		try {
			const { data } = await locals.supabase
				.from('instruments')
				.select('id, ticker, name, market')
				.eq('owner_id', user.id)
				.is('archived_at', null)
				.or(`ticker.ilike.%${safePattern}%,name.ilike.%${safePattern}%`)
				.limit(10);
			for (const row of data ?? []) {
				const ticker = (row.ticker ?? '').trim().toUpperCase();
				if (!ticker) continue;
				const currency = currencyForMarket(row.market, ticker);
				candidates.push({
					id: row.id,
					name: (row.name || ticker).slice(0, 80),
					ticker: ticker.slice(0, 20),
					currency,
					market: (row.market || (currency === 'KRW' ? 'KRX' : 'US')).slice(0, 20),
					source: 'instrument'
				});
			}
		} catch {
			degraded = true;
		}
	}

	// 2. 외부 공개 종목 자동완성(타임아웃/오류 시 graceful fallback)
	const preferNaver = /[가-힣]|^\d{2,6}$/.test(q);
	try {
		const ext = preferNaver ? await fetchNaver(q, kitFetch) : await fetchYahoo(q, kitFetch);
		candidates.push(...ext);
	} catch {
		degraded = true;
	}

	// 3. 유효한 티커 코드면 직접 추가 후보 항상 포함
	const manual = parseManualTicker(q);
	if (manual) candidates.push(manual);

	return json({ items: dedupeCandidates(candidates, 12), degraded }, { headers: NO_STORE });
};
