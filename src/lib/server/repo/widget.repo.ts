/**
 * t516u KWGT 위젯 읽기 전용 조회. 보유 종목과 종목별 최신 시세(전일 대비 포함)만 읽는다.
 * 쓰기 경로 없음. 홈과 같은 기준(보유·미보관·수량 있음, 종목당 최신 1건)이되
 * 시세 이력을 통째로 받지 않도록 최근 구간만 먼저 읽고, 빠진 종목만 따로 1건씩 읽는다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

export type WidgetHolding = {
	id: string;
	instrument_id: string;
	currency: 'KRW' | 'USD';
	qty: number;
	avg_price: number | null;
	name: string | null;
	ticker: string | null;
	price: number | null;
	/** `YYYY-MM-DD` 시세 기준일 */
	price_as_of: string | null;
	/** 그 시세 행에 저장된 전일 대비(%) — 없으면 null */
	change_pct: number | null;
};

type PositionRow = {
	id: string;
	instrument_id: string;
	currency: 'KRW' | 'USD';
	qty: number | null;
	avg_price: number | null;
	instruments: { name: string; ticker: string } | Array<{ name: string; ticker: string }> | null;
};

type QuoteRow = {
	instrument_id: string;
	close: number;
	as_of: string;
	change_pct: number | null;
};

/** 최근 시세만 먼저 읽는 구간(일). 이보다 오래된 종목은 1건씩 따로 읽는다. */
const RECENT_DAYS = 14;

function dateDaysAgo(now: Date, days: number): string {
	return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

export async function listWidgetHoldings(
	repo: RepoClient,
	now: Date = new Date()
): Promise<{ data: WidgetHolding[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let pq = fromRepo(repo, 'positions')
		.select('id, instrument_id, currency, qty, avg_price, instruments(name, ticker)')
		.is('archived_at', null)
		.eq('status', 'holding')
		.gt('qty', 0);
	pq = withOwnerFilter(pq, ownerId);
	const { data: posData, error: posErr } = await pq;
	if (posErr) return { data: [], error: posErr as Error };
	const rows = (posData ?? []) as unknown as PositionRow[];
	if (rows.length === 0) return { data: [], error: null };

	const ids = [...new Set(rows.map((r) => r.instrument_id))];
	let rq = fromRepo(repo, 'price_snapshots')
		.select('instrument_id, close, as_of, change_pct')
		.in('instrument_id', ids)
		.gte('as_of', dateDaysAgo(now, RECENT_DAYS))
		.order('as_of', { ascending: false });
	rq = withOwnerFilter(rq, ownerId);
	const { data: recent, error: recentErr } = await rq;
	if (recentErr) return { data: [], error: recentErr as Error };

	const quotes = new Map<string, QuoteRow>();
	for (const q of (recent ?? []) as QuoteRow[]) {
		if (!quotes.has(q.instrument_id)) quotes.set(q.instrument_id, q);
	}

	const missing = ids.filter((id) => !quotes.has(id));
	if (missing.length > 0) {
		const found = await Promise.all(
			missing.map(async (id) => {
				let q = fromRepo(repo, 'price_snapshots')
					.select('instrument_id, close, as_of, change_pct')
					.eq('instrument_id', id)
					.order('as_of', { ascending: false })
					.limit(1);
				q = withOwnerFilter(q, ownerId);
				return q;
			})
		);
		for (const res of found) {
			if (res.error) return { data: [], error: res.error as Error };
			const row = ((res.data ?? []) as QuoteRow[])[0];
			if (row) quotes.set(row.instrument_id, row);
		}
	}

	return {
		data: rows
			.filter((r) => r.qty != null && r.qty > 0)
			.map((r) => {
				const inst = Array.isArray(r.instruments) ? r.instruments[0] : r.instruments;
				const q = quotes.get(r.instrument_id);
				return {
					id: r.id,
					instrument_id: r.instrument_id,
					currency: r.currency,
					qty: r.qty as number,
					avg_price: r.avg_price,
					name: inst?.name ?? null,
					ticker: inst?.ticker ?? null,
					price: q?.close ?? null,
					price_as_of: q?.as_of ?? null,
					change_pct: q?.change_pct ?? null
				};
			}),
		error: null
	};
}
