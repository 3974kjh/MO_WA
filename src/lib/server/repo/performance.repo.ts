/**
 * B5 성과 읽기 전용 로더(쓰기 없음, DB 변경 없음).
 * - 실현손익: 매도 일지(kind='sell') + 종목 이름 + 매도일별 usdkrw(그날 값이 있는 날만 맵에 넣는다).
 * - 코스피 비교: portfolio_snapshots(총평가·extra.holdings_fp) + market_indicators(key='kospi').
 * 모두 사용자 세션(RLS)과 owner 필터로 읽는다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { listInstrumentMeta } from './webLoads.repo';
import type { BenchRow } from '$lib/dashboard/benchmark';
import type { SellInput } from '$lib/portfolio/realized';

export const SELL_ROWS_MAX = 1000;
export const BENCH_SNAPSHOT_MAX = 400;
export const BENCH_KOSPI_MAX = 600;

const num = (v: unknown): number | null => {
	if (v === null || v === undefined || v === '') return null;
	const n = typeof v === 'number' ? v : Number(v);
	return Number.isFinite(n) ? n : null;
};

type SellRow = {
	id: string;
	entry_date: string;
	instrument_id: string | null;
	price: unknown;
	qty: unknown;
	avg_price: unknown;
	currency: string | null;
};

/** 보관되지 않은 매도 일지 + 종목 이름. 종목이 없는 행(종목 미지정)은 실현손익을 낼 수 없어 뺀다. */
export async function listSellEntries(
	repo: RepoClient
): Promise<{ data: SellInput[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'journal_entries')
		.select('id, entry_date, instrument_id, price, qty, avg_price, currency')
		.eq('kind', 'sell')
		.is('archived_at', null)
		.not('instrument_id', 'is', null)
		.order('entry_date', { ascending: false })
		.limit(SELL_ROWS_MAX);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	const rows = (data ?? []) as SellRow[];
	const meta = await listInstrumentMeta(
		repo,
		rows.map((r) => r.instrument_id ?? '')
	);
	if (meta.error) return { data: [], error: meta.error };
	const byId = new Map(meta.data.map((m) => [m.id, m]));
	const out: SellInput[] = [];
	for (const r of rows) {
		const m = r.instrument_id ? byId.get(r.instrument_id) : undefined;
		if (!m || !r.instrument_id) continue;
		out.push({
			id: r.id,
			entry_date: r.entry_date,
			instrument_id: r.instrument_id,
			ticker: m.ticker ?? '',
			name: m.name,
			price: num(r.price),
			qty: num(r.qty),
			avg_price: num(r.avg_price),
			currency: r.currency
		});
	}
	return { data: out, error: null };
}

/** 주어진 날짜 중 usdkrw 값이 있는 날만 담은 맵. 날짜 범위로 한 번에 읽고(in 목록이 길어지지 않게) 요청한 날짜만 남긴다. */
export async function listUsdkrwOnDates(
	repo: RepoClient,
	dates: readonly string[]
): Promise<{ data: Map<string, number>; error: Error | null }> {
	const wanted = new Set(dates);
	const out = new Map<string, number>();
	if (wanted.size === 0) return { data: out, error: null };
	const ownerId = requireOwnerId(repo);
	const sorted = [...wanted].sort();
	let q = fromRepo(repo, 'market_indicators')
		.select('as_of, value')
		.eq('key', 'usdkrw')
		.gte('as_of', sorted[0]!)
		.lte('as_of', sorted[sorted.length - 1]!)
		.order('as_of', { ascending: false })
		.limit(SELL_ROWS_MAX);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: out, error: error as Error };
	for (const r of (data ?? []) as Array<{ as_of: string; value: unknown }>) {
		const v = num(r.value);
		if (wanted.has(r.as_of) && v !== null && v > 0) out.set(r.as_of, v);
	}
	return { data: out, error: null };
}

/** 비교용 하루 한 줄(총평가·지문·코스피). 코스피는 스냅샷 날짜 범위 안에서 같은 날 값만 붙인다. */
export async function listBenchRows(
	repo: RepoClient
): Promise<{ data: BenchRow[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let sq = fromRepo(repo, 'portfolio_snapshots')
		.select('as_of, total_value, extra')
		.eq('currency', 'KRW')
		.not('total_value', 'is', null)
		.order('as_of', { ascending: false })
		.limit(BENCH_SNAPSHOT_MAX);
	sq = withOwnerFilter(sq, ownerId);
	const snaps = await sq;
	if (snaps.error) return { data: [], error: snaps.error as Error };
	const rows = (snaps.data ?? []) as Array<{
		as_of: string;
		total_value: unknown;
		extra: unknown;
	}>;
	if (rows.length === 0) return { data: [], error: null };
	const days = rows.map((r) => r.as_of).sort();
	let kq = fromRepo(repo, 'market_indicators')
		.select('as_of, value')
		.eq('key', 'kospi')
		.gte('as_of', days[0]!)
		.lte('as_of', days[days.length - 1]!)
		.order('as_of', { ascending: false })
		.limit(BENCH_KOSPI_MAX);
	kq = withOwnerFilter(kq, ownerId);
	const kos = await kq;
	if (kos.error) return { data: [], error: kos.error as Error };
	const kmap = new Map<string, number>();
	for (const k of (kos.data ?? []) as Array<{ as_of: string; value: unknown }>) {
		const v = num(k.value);
		if (v !== null && v > 0) kmap.set(k.as_of, v);
	}
	const data: BenchRow[] = rows.map((r) => {
		const extra =
			r.extra && typeof r.extra === 'object' ? (r.extra as Record<string, unknown>) : {};
		const fp =
			typeof extra.holdings_fp === 'string' && extra.holdings_fp ? extra.holdings_fp : null;
		return { as_of: r.as_of, total: num(r.total_value), fp, kospi: kmap.get(r.as_of) ?? null };
	});
	return { data, error: null };
}
