/**
 * B5 성과 읽기 전용 로더(쓰기 없음, DB 변경 없음).
 * - 실현손익: 매도 일지(kind='sell') + 종목 이름 + 매도일별 usdkrw(그날 값이 있는 날만 맵에 넣는다)
 *   + 그날 피드 요약(R-FEED-36)이 usdkrw를 추정값으로 표시했는지(B5 리뷰 M-1: 추정 환율은 환산에 쓰지 않는다).
 * - 코스피 비교: portfolio_snapshots(총평가·extra.holdings_fp) + market_indicators(key='kospi').
 * 모두 사용자 세션(RLS)과 owner 필터로 읽는다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { listInstrumentMeta } from './webLoads.repo';
import type { BenchRow } from '$lib/dashboard/benchmark';
import type { SellInput } from '$lib/portfolio/realized';
import { isLiveOk, parseFeedNote } from '$lib/status/model';

export const SELL_ROWS_MAX = 1000;
export const BENCH_SNAPSHOT_MAX = 400;
export const BENCH_KOSPI_MAX = 600;
/** 환율 조회 한 번에 넣는 날짜 수(in 목록 URL 길이 상한, B5 리뷰 Nit: 기간 전체를 1,000행으로 자르지 않는다) */
export const FX_DATES_PER_QUERY = 100;
/** 피드 요약을 찾는 기간: 매도일 하루 전부터 이 일수 뒤까지(같은 날짜 재전송·다음 날 보정까지 닿게) */
export const FX_NOTE_AFTER_DAYS = 10;
/** 피드 기록 한 번 조회의 최대 기간(일)과 행 수. 꽉 차면 잘렸을 수 있으므로 오류로 본다(추정 여부를 모르면 환산 안 함) */
export const FX_NOTE_SPAN_DAYS = 31;
export const FX_NOTE_MAX_ROWS = 1000;
const FEED_TOOL = 'submit_daily_market_feed';
const DAY_MS = 86_400_000;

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

/** 주어진 날짜 중 usdkrw 값이 있는 날만 담은 맵. 매도가 있는 날짜만 in 목록으로 묻는다(날짜당 1행이라 잘리지 않음). */
export async function listUsdkrwOnDates(
	repo: RepoClient,
	dates: readonly string[]
): Promise<{ data: Map<string, number>; error: Error | null }> {
	const wanted = [...new Set(dates)].sort();
	const asked = new Set(wanted);
	const out = new Map<string, number>();
	if (wanted.length === 0) return { data: out, error: null };
	const ownerId = requireOwnerId(repo);
	const chunks: string[][] = [];
	for (let i = 0; i < wanted.length; i += FX_DATES_PER_QUERY)
		chunks.push(wanted.slice(i, i + FX_DATES_PER_QUERY));
	const results = await Promise.all(
		chunks.map((chunk) => {
			let q = fromRepo(repo, 'market_indicators')
				.select('as_of, value')
				.eq('key', 'usdkrw')
				.in('as_of', chunk)
				.limit(chunk.length);
			q = withOwnerFilter(q, ownerId);
			return q;
		})
	);
	for (const { data, error } of results) {
		if (error) return { data: new Map(), error: error as Error };
		for (const r of (data ?? []) as Array<{ as_of: string; value: unknown }>) {
			const v = num(r.value);
			if (asked.has(r.as_of) && v !== null && v > 0) out.set(r.as_of, v);
		}
	}
	return { data: out, error: null };
}

/** KST 날짜 d의 0시(UTC 밀리초) */
const kstMidnight = (d: string) => Date.parse(`${d}T00:00:00+09:00`);

/** 매도일마다 [하루 전, FX_NOTE_AFTER_DAYS 뒤) 창을 만들어 겹치면 합치고, FX_NOTE_SPAN_DAYS씩 자른다. */
export function noteWindows(dates: readonly string[]): Array<[number, number]> {
	const raw = [...new Set(dates)]
		.map(kstMidnight)
		.filter(Number.isFinite)
		.sort((a, b) => a - b)
		.map((t): [number, number] => [t - DAY_MS, t + (FX_NOTE_AFTER_DAYS + 1) * DAY_MS]);
	const merged: Array<[number, number]> = [];
	for (const w of raw) {
		const last = merged[merged.length - 1];
		if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
		else merged.push([w[0], w[1]]);
	}
	const out: Array<[number, number]> = [];
	for (const [a, b] of merged)
		for (let s = a; s < b; s += FX_NOTE_SPAN_DAYS * DAY_MS)
			out.push([s, Math.min(b, s + FX_NOTE_SPAN_DAYS * DAY_MS)]);
	return out;
}

/**
 * B5 리뷰 M-1: 주어진 날짜 중 피드 요약(R-FEED-36, 실제로 쓴 성공 호출)이 usdkrw를 '추정'으로 표시한 날짜.
 * 같은 feed_date를 다시 보냈으면 가장 새 요약을 따른다(대시보드 fxEstimatedInNotes와 같은 규칙).
 * 요약이 없는 날짜(B2 이전 피드·직접 넣은 값)는 여기에 들어가지 않는다 — 처리 방식은 DESIGN.md 결정 2.
 * 읽기 실패·조회가 꽉 차 잘렸을 수 있으면 error(부르는 쪽은 환산하지 않는 쪽으로 실패한다).
 */
export async function listEstimatedFxDates(
	repo: RepoClient,
	dates: readonly string[]
): Promise<{ data: Set<string>; error: Error | null }> {
	const wanted = new Set(dates);
	if (wanted.size === 0) return { data: new Set(), error: null };
	const ownerId = requireOwnerId(repo);
	const results = await Promise.all(
		noteWindows([...wanted]).map(([a, b]) => {
			let q = fromRepo(repo, 'mcp_audit_log')
				.select('created_at, result, warnings')
				.eq('tool', FEED_TOOL)
				.eq('result', 'ok')
				.gte('created_at', new Date(a).toISOString())
				.lt('created_at', new Date(b).toISOString());
			q = withOwnerFilter(q, ownerId);
			return q.order('created_at', { ascending: false }).limit(FX_NOTE_MAX_ROWS);
		})
	);
	const rows: Array<{ created_at: string; result: string; warnings: unknown }> = [];
	for (const { data, error } of results) {
		if (error) return { data: new Set(), error: error as Error };
		const got = (data ?? []) as typeof rows;
		if (got.length >= FX_NOTE_MAX_ROWS)
			return { data: new Set(), error: new Error('feed audit window truncated') };
		rows.push(...got);
	}
	rows.sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : 0));
	const seen = new Set<string>();
	const out = new Set<string>();
	for (const r of rows) {
		if (!isLiveOk(r)) continue;
		const n = parseFeedNote(r.warnings);
		if (!n || !wanted.has(n.feed_date) || seen.has(n.feed_date)) continue;
		seen.add(n.feed_date);
		if (n.fb.some((m) => m.k === 'usdkrw' && m.q === 'estimated')) out.add(n.feed_date);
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
