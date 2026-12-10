/**
 * B5 성과 읽기 전용 로더(쓰기 없음, DB 변경 없음).
 * - 실현손익: 매도 일지(kind='sell') + 종목 이름 + 매도일별 usdkrw(그날 값이 있는 날만 맵에 넣는다)
 *   + 그날 usdkrw가 추정값인지(B5 리뷰 M-1: 추정 환율은 환산에 쓰지 않는다). B12부터 market_indicators.estimated 칸이 1순위,
 *     칸이 없거나 null인 날은 피드 요약(R-FEED-36)을 본다.
 * - 코스피 비교: portfolio_snapshots(총평가·extra.holdings_fp) + market_indicators(key='kospi').
 * 모두 사용자 세션(RLS)과 owner 필터로 읽는다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { listInstrumentMeta } from './webLoads.repo';
import type { BenchRow } from '$lib/dashboard/benchmark';
import type { SellInput } from '$lib/portfolio/realized';
import { SELL_ROWS_LIMIT } from '$lib/portfolio/performance';
import { isLiveOk, parseFeedNote } from '$lib/status/model';
import { readFxEstimatedFlags } from './fxEstimated.repo';

/** 매도 일지를 이어 읽는 쪽 크기(PostgREST max_rows 1,000 이하)와 최대 쪽 수. 넘으면 최근 SELL_ROWS_MAX건만 쓰고 알린다(B5 재리뷰 Nit) */
export const SELL_PAGE = 1000;
export const SELL_MAX_PAGES = SELL_ROWS_LIMIT / SELL_PAGE;
export const SELL_ROWS_MAX = SELL_ROWS_LIMIT;
export const BENCH_SNAPSHOT_MAX = 400;
export const BENCH_KOSPI_MAX = 600;
/** 환율 조회 한 번에 넣는 날짜 수(in 목록 URL 길이 상한, B5 리뷰 Nit: 기간 전체를 1,000행으로 자르지 않는다) */
export const FX_DATES_PER_QUERY = 100;
/** 피드 요약을 찾는 기간: 매도일 하루 전부터 이 일수 뒤까지(같은 날짜 재전송·다음 날 보정까지 닿게) */
export const FX_NOTE_AFTER_DAYS = 10;
/** 피드 기록 한 창의 최대 기간(일). 창마다 한 번에 FX_NOTE_PAGE행씩 이어 읽는다(B5 재리뷰 L-R1-2: 1,000행을 넘어도 잘리지 않음) */
export const FX_NOTE_SPAN_DAYS = 31;
export const FX_NOTE_PAGE = 1000;
/** 창 하나에서 이어 읽는 최대 쪽 수. 넘으면 추정 여부를 모르는 것으로 보고 오류(환산 안 함). 요약 행만 읽어 사실상 닿지 않는다 */
export const FX_NOTE_MAX_PAGES = 5;
/** 동시에 읽는 창 수 상한(매도일이 많아도 서브요청이 한꺼번에 늘지 않게) */
export const FX_NOTE_CONCURRENCY = 4;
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

/** 마지막 쪽이 꽉 찼을 때 그 뒤에 한 행이라도 더 있는지(없으면 딱 SELL_ROWS_MAX건이라 잘린 게 아님) */
async function hasMoreSells(repo: RepoClient, ownerId: string): Promise<boolean> {
	let q = fromRepo(repo, 'journal_entries')
		.select('id')
		.eq('kind', 'sell')
		.is('archived_at', null)
		.not('instrument_id', 'is', null);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q
		.order('entry_date', { ascending: false })
		.order('id', { ascending: true })
		.range(SELL_ROWS_MAX, SELL_ROWS_MAX);
	return !error && (data ?? []).length > 0;
}

/** 보관되지 않은 매도 일지 + 종목 이름. 종목이 없는 행(종목 미지정)은 실현손익을 낼 수 없어 뺀다. 최근 SELL_ROWS_MAX건까지 쪽으로 읽고, 더 있으면 truncated. */
export async function listSellEntries(
	repo: RepoClient
): Promise<{ data: SellInput[]; error: Error | null; truncated: boolean }> {
	const ownerId = requireOwnerId(repo);
	const rows: SellRow[] = [];
	let truncated = false;
	for (let page = 0; page < SELL_MAX_PAGES; page++) {
		let q = fromRepo(repo, 'journal_entries')
			.select('id, entry_date, instrument_id, price, qty, avg_price, currency')
			.eq('kind', 'sell')
			.is('archived_at', null)
			.not('instrument_id', 'is', null);
		q = withOwnerFilter(q, ownerId);
		const { data, error } = await q
			.order('entry_date', { ascending: false })
			.order('id', { ascending: true })
			.range(page * SELL_PAGE, (page + 1) * SELL_PAGE - 1);
		if (error) return { data: [], error: error as Error, truncated: false };
		const got = (data ?? []) as SellRow[];
		rows.push(...got);
		if (got.length < SELL_PAGE) break;
		if (page === SELL_MAX_PAGES - 1) truncated = await hasMoreSells(repo, ownerId);
	}
	const meta = await listInstrumentMeta(
		repo,
		rows.map((r) => r.instrument_id ?? '')
	);
	if (meta.error) return { data: [], error: meta.error, truncated: false };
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
	return { data: out, error: null, truncated };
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

type NoteRow = { created_at: string; result: string; warnings: unknown };

/** 창 하나의 피드 요약(R-FEED-36이 있는 성공 행만 = dry_run·의도·거부 행은 서버에서 거른다)을 쪽 단위로 이어 읽는다 */
async function readNoteWindow(
	repo: RepoClient,
	ownerId: string,
	[a, b]: [number, number]
): Promise<{ rows: NoteRow[]; error: Error | null }> {
	const rows: NoteRow[] = [];
	for (let page = 0; page < FX_NOTE_MAX_PAGES; page++) {
		let q = fromRepo(repo, 'mcp_audit_log')
			.select('created_at, result, warnings')
			.eq('tool', FEED_TOOL)
			.eq('result', 'ok')
			.contains('warnings', JSON.stringify([{ rule: 'R-FEED-36' }]))
			.gte('created_at', new Date(a).toISOString())
			.lt('created_at', new Date(b).toISOString());
		q = withOwnerFilter(q, ownerId);
		const { data, error } = await q
			.order('created_at', { ascending: false })
			// B6 Nit: 같은 시각 행이 페이지 경계에서 빠지거나 겹치지 않게 id로 순서를 고정한다
			.order('id', { ascending: true })
			.range(page * FX_NOTE_PAGE, (page + 1) * FX_NOTE_PAGE - 1);
		if (error) return { rows: [], error: error as Error };
		const got = (data ?? []) as NoteRow[];
		rows.push(...got);
		if (got.length < FX_NOTE_PAGE) return { rows, error: null };
	}
	return { rows: [], error: new Error('feed audit window too long') };
}

/**
 * 메모(감사 요약) 쪽 판단. B5 리뷰 M-1: 주어진 날짜 중 피드 요약(R-FEED-36, 실제로 쓴 성공 호출)이 usdkrw를 '추정'으로 표시한 날짜.
 * B5 재리뷰 L-R1-1: 같은 feed_date의 요약 중 **하나라도** 추정이었으면 추정이다(같은 날 usdkrw를 다시 쓰면 R-FEED-13으로
 * 거부돼 값은 처음 쓴 추정값 그대로이므로, 나중에 표시 없이 다시 보낸 요약이 추정을 지우면 안 된다).
 * 요약이 없는 날짜(B2 이전 피드·직접 넣은 값)는 여기에 들어가지 않는다 — 처리 방식은 DESIGN.md 결정 2.
 * 읽기 실패·창이 너무 길어 다 못 읽으면 error(부르는 쪽은 환산하지 않는 쪽으로 실패한다).
 */
async function listEstimatedFxDatesFromMemo(
	repo: RepoClient,
	dates: readonly string[]
): Promise<{ data: Set<string>; error: Error | null }> {
	const wanted = new Set(dates);
	if (wanted.size === 0) return { data: new Set(), error: null };
	const ownerId = requireOwnerId(repo);
	const windows = noteWindows([...wanted]);
	const out = new Set<string>();
	for (let i = 0; i < windows.length; i += FX_NOTE_CONCURRENCY) {
		const batch = await Promise.all(
			windows.slice(i, i + FX_NOTE_CONCURRENCY).map((w) => readNoteWindow(repo, ownerId, w))
		);
		for (const { rows, error } of batch) {
			if (error) return { data: new Set(), error };
			for (const r of rows) {
				if (!isLiveOk(r)) continue;
				const n = parseFeedNote(r.warnings);
				if (!n || !wanted.has(n.feed_date)) continue;
				if (n.fb.some((m) => m.k === 'usdkrw' && m.q === 'estimated')) out.add(n.feed_date);
			}
		}
	}
	return { data: out, error: null };
}

/**
 * B12: 주어진 날짜 중 usdkrw가 '추정'인 날짜. 1순위는 market_indicators.estimated 칸(true=추정, false=확정).
 * 칸이 없거나(마이그레이션 전) 값이 null·행이 없는 날만 예전처럼 피드 요약 메모로 판단한다(결과는 합집합).
 * 칸이 정해 준 날은 메모를 읽지 않는다(그 날짜들을 위한 감사 로그 조회가 사라진다).
 * 칸 읽기가 실패(칸 없음 이외)하면 error: 부르는 쪽은 환산하지 않는 쪽으로 실패한다(메모 읽기 실패와 같다).
 */
export async function listEstimatedFxDates(
	repo: RepoClient,
	dates: readonly string[]
): Promise<{ data: Set<string>; error: Error | null }> {
	const wanted = [...new Set(dates)];
	if (wanted.length === 0) return { data: new Set(), error: null };
	const flags = await readFxEstimatedFlags(repo, wanted);
	if (flags.error) return { data: new Set(), error: flags.error };
	const out = new Set<string>();
	const unresolved: string[] = [];
	for (const d of wanted) {
		const f = flags.data.get(d);
		if (f === undefined) unresolved.push(d);
		else if (f) out.add(d);
	}
	if (unresolved.length === 0) return { data: out, error: null };
	const memo = await listEstimatedFxDatesFromMemo(repo, unresolved);
	if (memo.error) return { data: new Set(), error: memo.error };
	for (const d of memo.data) out.add(d);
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
