/**
 * FE-12 부동산 화면 읽기(사용자 세션 RLS, owner 조건 강제). 쓰기 경로 없음.
 * 새 RPC·권한·마이그레이션 없이 기존 `re_complexes`·`re_complex_snapshots`·`re_market_stats`·`reports`(realestate_brief)만 읽는다(필요 열만).
 */
import type { ComplexRow, SnapshotRow } from '$lib/maps/points';
import type { StatRow } from '$lib/realestate/trend';
import { isMissingSchemaError } from '$lib/realestate/stale';
import {
	RATIONALE_SLUG,
	buildRationaleView,
	parseRationale,
	type RationaleView
} from '$lib/realestate/rationale';
import { HISTORY_MAX_ROWS, type HistoryRow } from '$lib/realestate/history';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type Res<T> = Promise<{ data: T; error: Error | null }>;

/** 지도·목록에 쓰는 열. 역할은 meta 전체가 아니라 meta->i7_roles만 받는다. */
export const RE_COMPLEX_MAP_COLUMNS =
	'id, name, sido, sigungu, address, lat, lng, households, built_year, main_type, total_score, rating, is_target, created_at, roles:meta->i7_roles';

/** t520u: 없어진 매물 판별용 열(마이그레이션 전에는 없다 → 아래 폴백). */
export const RE_COMPLEX_SEEN_COLUMNS = `${RE_COMPLEX_MAP_COLUMNS}, last_seen_date`;

/** re-deal-type: 거래유형 열(마이그레이션 20261224090000 전에는 없다 → 아래 폴백, 없으면 전부 매매) */
export const RE_COMPLEX_DEAL_COLUMNS = `${RE_COMPLEX_SEEN_COLUMNS}, deal_type`;

/**
 * 보관 안 된 단지(지도·관심 단지 탭). `last_seen_date` 열이 아직 없으면(마이그레이션 전) 예전 열만으로 다시 읽는다 —
 * 그때는 없어진 매물 없이 예전처럼 보인다.
 */
export async function listReComplexesForMap(repo: RepoClient): Res<ComplexRow[]> {
	const read = async (cols: string) => {
		let q = fromRepo(repo, 're_complexes')
			.select(cols)
			.is('archived_at', null)
			.order('name', { ascending: true });
		q = withOwnerFilter(q, requireOwnerId(repo));
		return (await q) as { data: unknown; error: Error | null };
	};
	// re-deal-type: deal_type 칸까지 → 없으면 last_seen_date 까지 → 없으면 예전 열만(단계마다 마이그레이션 전 폴백)
	let { data, error } = await read(RE_COMPLEX_DEAL_COLUMNS);
	const dealMissing = !!error && isMissingSchemaError(error);
	if (dealMissing) ({ data, error } = await read(RE_COMPLEX_SEEN_COLUMNS));
	if (error && isMissingSchemaError(error)) ({ data, error } = await read(RE_COMPLEX_MAP_COLUMNS));
	const rows = ((data ?? []) as unknown as ComplexRow[]).map((r) =>
		r.deal_type === 'jeonse' ? r : { ...r, deal_type: 'sale' as const }
	);
	return { data: rows, error: error as Error | null };
}

export type ReSyncCategory = 'complexes' | 'subscriptions';

/**
 * t520u: 그 카테고리의 가장 최근 '전체 목록 동기화 완료일'(YYYY-MM-DD). 기록이 없거나 테이블이 아직 없으면 null(= 없어진 매물 없음).
 * 읽기 오류는 화면을 막지 않는다(null).
 */
export async function getReSyncAsOf(
	repo: RepoClient,
	category: ReSyncCategory | 'complexes_jeonse'
): Res<string | null> {
	let q = fromRepo(repo, 're_sync_runs').select('as_of').eq('category', category);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.order('as_of', { ascending: false }).limit(1);
	if (error) return { data: null, error: isMissingSchemaError(error) ? null : (error as Error) };
	const row = (data as { as_of: string }[] | null)?.[0];
	return { data: row?.as_of ?? null, error: null };
}

/** 청약 탭 열(필요한 열만). */
export const RE_SUB_COLUMNS =
	'id, external_id, name, sido, sigungu, households, apply_start, apply_end, announce_date, price_range, link';
export const RE_SUB_MAX = 300;

export interface ReSubscriptionRow {
	id: string;
	external_id: string;
	name: string;
	sido: string | null;
	sigungu: string | null;
	households: number | null;
	apply_start: string | null;
	apply_end: string | null;
	announce_date: string | null;
	price_range: string | null;
	link: string | null;
	last_seen_date?: string | null;
}

/** 보관 안 된 청약 공고. `last_seen_date`가 아직 없으면 그 열 없이 다시 읽는다. */
export async function listReSubscriptions(repo: RepoClient): Res<ReSubscriptionRow[]> {
	const read = async (cols: string) => {
		let q = fromRepo(repo, 're_subscriptions').select(cols).is('archived_at', null);
		q = withOwnerFilter(q, requireOwnerId(repo));
		return (await q
			.order('apply_start', { ascending: false, nullsFirst: false })
			.limit(RE_SUB_MAX)) as { data: unknown; error: Error | null };
	};
	let { data, error } = await read(`${RE_SUB_COLUMNS}, last_seen_date`);
	if (error && isMissingSchemaError(error)) ({ data, error } = await read(RE_SUB_COLUMNS));
	return { data: (data ?? []) as unknown as ReSubscriptionRow[], error: error as Error | null };
}

/**
 * B3 근거(감사 항목 7): 예전에는 `.limit(1000)`으로 "최근 행 1000개"를 읽었다. PostgREST 상한(`max_rows=1000`)도 같아서
 * 하루 약 97단지 × 열흘치만 닿고, 그보다 오래 갱신이 없는 단지는 가격이 비었다(주간 변화의 7일 전 기준도 잃는다).
 * 이제는 날짜 창(as_of ≥ 오늘 −RE_SNAPSHOT_WINDOW_DAYS)으로 자르고, 한 번에 RE_SNAPSHOT_PAGE행씩 이어 읽는다
 * (정렬 as_of 내림차순 + complex_id 오름차순 = 행마다 유일 → 쪽이 겹치거나 빠지지 않는다). 쪽은 최대 RE_SNAPSHOT_MAX_PAGES.
 * 단지별 개별 조회는 단지 수만큼 요청이 나가(워커 하위 요청 한도·지연) 목록에는 쓰지 않고, 단지 한 곳을 연 뒤의 이력 조회에만 쓴다.
 */
export const RE_SNAPSHOT_PAGE = 1000;
export const RE_SNAPSHOT_MAX_PAGES = 5;
export const RE_SNAPSHOT_WINDOW_DAYS = 14;
/** 호환용 이름(쪽 크기) */
export const RE_SNAPSHOT_SCAN_MAX = RE_SNAPSHOT_PAGE;
export const RE_SNAPSHOT_COLUMNS = 'complex_id, as_of, med_price, ask_min, ask_max';

function dayShift(day: string, n: number): string {
	const t = Date.parse(`${day}T00:00:00Z`);
	return new Date(t + n * 86_400_000).toISOString().slice(0, 10);
}

/** `today`(KST YYYY-MM-DD) 기준 최근 창의 스냅샷을 최신 순으로. 단지마다 첫 행이 가장 최근(호출부 latestSnapshots). */
export async function listRecentComplexSnapshots(
	repo: RepoClient,
	complexIds: string[],
	today: string = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)
): Res<SnapshotRow[]> {
	if (complexIds.length === 0) return { data: [], error: null };
	const from = dayShift(today, -RE_SNAPSHOT_WINDOW_DAYS);
	const rows: SnapshotRow[] = [];
	for (let page = 0; page < RE_SNAPSHOT_MAX_PAGES; page++) {
		let q = fromRepo(repo, 're_complex_snapshots')
			.select(RE_SNAPSHOT_COLUMNS)
			.in('complex_id', complexIds)
			.gte('as_of', from)
			.order('as_of', { ascending: false })
			.order('complex_id', { ascending: true })
			.range(page * RE_SNAPSHOT_PAGE, (page + 1) * RE_SNAPSHOT_PAGE - 1);
		q = withOwnerFilter(q, requireOwnerId(repo));
		const { data, error } = await q;
		if (error) return { data: [], error: error as Error };
		const got = (data ?? []) as unknown as SnapshotRow[];
		rows.push(...got);
		if (got.length < RE_SNAPSHOT_PAGE) break;
	}
	return { data: rows, error: null };
}

export const RE_HISTORY_COLUMNS = 'as_of, med_price, ask_min, ask_max';
export const RE_RATIONALE_COLUMNS = 'total_score, scores, rationale';
export const RE_RATIONALE_COLUMNS_NO_RATIONALE = 'total_score, scores';

/**
 * B3-7 단지 한 곳의 일별 이력(최근 RE_HISTORY_MAX행, 오래된 순으로 돌려줌). 그 단지가 내 것이고 보관 전인지 먼저 확인해 아니면 data null.
 * 두 읽기는 동시에 나간다(단지 확인 + 스냅샷). 모두 owner 조건 포함, 필요한 열만.
 */
export async function getComplexHistory(
	repo: RepoClient,
	complexId: string
): Res<{ rows: HistoryRow[]; capped: boolean } | null> {
	const ownerId = requireOwnerId(repo);
	let cq = fromRepo(repo, 're_complexes').select('id').eq('id', complexId).is('archived_at', null);
	cq = withOwnerFilter(cq, ownerId);
	let sq = fromRepo(repo, 're_complex_snapshots')
		.select(RE_HISTORY_COLUMNS)
		.eq('complex_id', complexId)
		.order('as_of', { ascending: false })
		.limit(HISTORY_MAX_ROWS);
	sq = withOwnerFilter(sq, ownerId);
	const [c, s] = await Promise.all([cq.limit(1), sq]);
	if (c.error) return { data: null, error: c.error as Error };
	if (s.error) return { data: null, error: s.error as Error };
	if (!(c.data as { id: string }[] | null)?.length) return { data: null, error: null };
	const rows = ((s.data ?? []) as unknown as HistoryRow[]).slice().reverse();
	return { data: { rows, capped: rows.length >= HISTORY_MAX_ROWS }, error: null };
}

/**
 * re-rationale: 단지 한 곳의 점수 근거 모델(단지를 열었을 때만 부른다). 내 단지(owner 조건)·보관 전이 아니면 data null.
 * 세 읽기가 동시에 나간다: 단지 1행(rationale·scores·total_score) + 점수 있는 최근 스냅샷 2행 + (근거가 가리키는) 리포트 존재 확인.
 * rationale 칸이 아직 없으면(마이그레이션 전) 칸 없이 다시 읽고 pending=true.
 */
export async function getComplexRationale(
	repo: RepoClient,
	complexId: string
): Res<RationaleView | null> {
	const ownerId = requireOwnerId(repo);
	const readRow = async (cols: string) => {
		let q = fromRepo(repo, 're_complexes').select(cols).eq('id', complexId).is('archived_at', null);
		q = withOwnerFilter(q, ownerId);
		return (await q.limit(1)) as { data: unknown; error: Error | null };
	};
	let sq = fromRepo(repo, 're_complex_snapshots')
		.select('as_of, score')
		.eq('complex_id', complexId)
		.not('score', 'is', null)
		.order('as_of', { ascending: false })
		.limit(2);
	sq = withOwnerFilter(sq, ownerId);
	const [rowRes, s] = await Promise.all([readRow(RE_RATIONALE_COLUMNS), sq]);
	let pending = false;
	let { data, error } = rowRes;
	if (error && isMissingSchemaError(error)) {
		pending = true;
		({ data, error } = await readRow(RE_RATIONALE_COLUMNS_NO_RATIONALE));
	}
	if (error) return { data: null, error };
	if (s.error) return { data: null, error: s.error as Error };
	const row = ((data ?? []) as Record<string, unknown>[])[0];
	if (!row) return { data: null, error: null };
	const rep = parseRationale(row.rationale)?.report ?? null;
	let reportExists = false;
	if (rep) {
		let bq = fromRepo(repo, 'reports')
			.select('id')
			.eq('kind', 'realestate_brief')
			.eq('report_date', rep.date)
			.eq('slug', rep.slug)
			.is('archived_at', null);
		bq = withOwnerFilter(bq, ownerId);
		const b = await bq.limit(1);
		if (b.error) return { data: null, error: b.error as Error };
		reportExists = ((b.data ?? []) as unknown[]).length > 0;
	}
	return {
		data: buildRationaleView({
			id: complexId,
			pending,
			totalScore: row.total_score,
			scores: row.scores,
			rationale: row.rationale,
			snaps: (s.data ?? []) as { as_of: string; score: unknown }[],
			reportExists
		}),
		error: null
	};
}

export interface UpcomingSubRow {
	id: string;
	name: string;
	sido: string | null;
	sigungu: string | null;
	apply_start: string | null;
	last_seen_date?: string | null;
}
export const RE_UPCOMING_SUB_MAX = 50;
const RE_UPCOMING_SUB_COLUMNS = 'id, name, sido, sigungu, apply_start';

/** B3-8 접수가 [from, to](YYYY-MM-DD, 양끝 포함)에 시작하는 보관 전 청약 공고. `last_seen_date`가 아직 없으면 그 열 없이 다시 읽는다. */
export async function listUpcomingSubscriptions(
	repo: RepoClient,
	from: string,
	to: string
): Res<UpcomingSubRow[]> {
	const read = async (cols: string) => {
		let q = fromRepo(repo, 're_subscriptions')
			.select(cols)
			.is('archived_at', null)
			.gte('apply_start', from)
			.lte('apply_start', to);
		q = withOwnerFilter(q, requireOwnerId(repo));
		return (await q.order('apply_start', { ascending: true }).limit(RE_UPCOMING_SUB_MAX)) as {
			data: unknown;
			error: Error | null;
		};
	};
	let { data, error } = await read(`${RE_UPCOMING_SUB_COLUMNS}, last_seen_date`);
	if (error && isMissingSchemaError(error)) ({ data, error } = await read(RE_UPCOMING_SUB_COLUMNS));
	return { data: (data ?? []) as unknown as UpcomingSubRow[], error: error as Error | null };
}

/**
 * /realestate 시세 동향 탭: 한 출처·주기·지표의 `re_market_stats`를 최신 기준일부터 읽는다(필요한 열만).
 * 부동산원 주간 매매는 한 주에 약 30지역이라 이 상한이면 열 몇 주 분을 넘게 덮는다(화면은 최근 6개 기준일만 씀).
 */
export const RE_STATS_SCAN_MAX = 400;
export const RE_STATS_COLUMNS = 'as_of, published_at, region, value, link';

export async function listReMarketStats(
	repo: RepoClient,
	q: { src: string; cad: string; metric: string }
): Res<StatRow[]> {
	let b = fromRepo(repo, 're_market_stats')
		.select(RE_STATS_COLUMNS)
		.eq('source', q.src)
		.eq('cadence', q.cad)
		.eq('metric', q.metric);
	b = withOwnerFilter(b, requireOwnerId(repo));
	const { data, error } = await b
		.order('as_of', { ascending: false })
		.order('region', { ascending: true })
		.limit(RE_STATS_SCAN_MAX);
	return { data: (data ?? []) as unknown as StatRow[], error: error as Error | null };
}

/** 부동산 브리핑 목록(오늘 브리핑 탭). **body_md·body_blocks는 받지 않는다**(목록은 제목·요약만). */
export const RE_BRIEF_LIST_MAX = 40;
/**
 * re-rationale D2: 하루에 daily + score-rationale 두 건이 올라와도 목록은 '날짜 40일치'를 유지한다.
 * 한 쪽은 넉넉히(날짜당 최대 3건 가정) 읽고, 40일이 안 차면 쪽을 이어 읽는다(RE_BRIEF_PAGES_MAX). 부속 리포트(score-rationale)는 같은 날 카드의 companion 으로 붙인다.
 */
export const RE_BRIEF_ROWS_MAX = RE_BRIEF_LIST_MAX * 3;
export const RE_BRIEF_LIST_COLUMNS = 'id, slug, title, headline, summary, report_date';
export type ReBriefListItem = {
	id: string;
	slug: string;
	title: string;
	headline: string | null;
	summary: string | null;
	report_date: string;
	/** 같은 날 부속 리포트(점수 근거). 있으면 그날 카드 아래 링크로만 보인다 */
	companion?: { slug: string; title: string };
};

/**
 * 행(날짜 내림차순·slug 오름차순) → 날짜별 줄. 부속(score-rationale)은 그날 본 리포트에 붙이고, 본 리포트가 없는 날은 부속이 본 줄이 된다.
 * maxDays = 서로 다른 날짜 수(줄 수가 아니다) — 같은 날 본 리포트가 여럿이어도 40일치가 그대로 보인다(R1 리뷰 Info).
 */
export function groupBriefRows(
	rows: readonly ReBriefListItem[],
	maxDays = RE_BRIEF_LIST_MAX
): ReBriefListItem[] {
	const byDate = new Map<string, { main: ReBriefListItem[]; comp: ReBriefListItem | null }>();
	for (const r of rows) {
		let g = byDate.get(r.report_date);
		if (!g) {
			if (byDate.size >= maxDays) continue;
			byDate.set(r.report_date, (g = { main: [], comp: null }));
		}
		if (r.slug === RATIONALE_SLUG) g.comp ??= r;
		else g.main.push(r);
	}
	const out: ReBriefListItem[] = [];
	for (const g of byDate.values()) {
		if (g.main.length === 0 && g.comp) {
			out.push(g.comp);
			continue;
		}
		g.main.forEach((m, i) => {
			out.push(
				i === 0 && g.comp ? { ...m, companion: { slug: g.comp.slug, title: g.comp.title } } : m
			);
		});
	}
	return out;
}

/** 목록을 채우려고 이어 읽는 쪽수 상한(쪽당 RE_BRIEF_ROWS_MAX행). 날짜당 행이 아주 많은 이상한 경우에도 읽기는 여기서 멈춘다 */
export const RE_BRIEF_PAGES_MAX = 4;

export async function listReBriefs(repo: RepoClient): Res<ReBriefListItem[]> {
	const rows: ReBriefListItem[] = [];
	const days = new Set<string>();
	for (let page = 0; page < RE_BRIEF_PAGES_MAX; page++) {
		let b = fromRepo(repo, 'reports')
			.select(RE_BRIEF_LIST_COLUMNS)
			.eq('kind', 'realestate_brief')
			.is('archived_at', null);
		b = withOwnerFilter(b, requireOwnerId(repo));
		const from = page * RE_BRIEF_ROWS_MAX;
		const { data, error } = await b
			.order('report_date', { ascending: false })
			.order('slug', { ascending: true })
			.order('id', { ascending: true })
			.range(from, from + RE_BRIEF_ROWS_MAX - 1);
		if (error) return { data: [], error: error as Error };
		const got = (data ?? []) as ReBriefListItem[];
		for (const r of got) {
			rows.push(r);
			days.add(r.report_date);
		}
		// 마지막 쪽이거나, 마지막(40번째) 날짜가 끝났음을 보일 만큼(41번째 날짜가 보임) 읽었으면 멈춘다
		if (got.length < RE_BRIEF_ROWS_MAX || days.size > RE_BRIEF_LIST_MAX) break;
	}
	return { data: groupBriefRows(rows), error: null };
}

/** 부동산 브리핑 상세 메타(본문은 받지 않음 — 렌더 캐시는 readBriefingBody가 따로 읽는다) */
export type ReBriefMeta = ReBriefListItem & {
	tags: string[];
	version: number;
	generated_at: string | null;
	updated_at: string;
	sources: Array<{ label: string; publisher: string; accessed_at: string }>;
};
const RE_BRIEF_META_COLUMNS = `${RE_BRIEF_LIST_COLUMNS}, tags, version, generated_at, updated_at`;

export async function getReBriefMeta(
	repo: RepoClient,
	reportDate: string,
	slug: string
): Res<ReBriefMeta | null> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'reports')
		.select(RE_BRIEF_META_COLUMNS)
		.eq('kind', 'realestate_brief')
		.eq('report_date', reportDate)
		.eq('slug', slug)
		.is('archived_at', null);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.limit(1);
	if (error) return { data: null, error: error as Error };
	const row = (data ?? [])[0] as Omit<ReBriefMeta, 'sources'> | undefined;
	if (!row) return { data: null, error: null };
	let sq = fromRepo(repo, 'report_sources')
		.select('label, publisher, accessed_at')
		.eq('report_id', row.id)
		.order('sort', { ascending: true });
	sq = withOwnerFilter(sq, ownerId);
	const { data: src, error: srcErr } = await sq;
	if (srcErr) return { data: null, error: srcErr as Error };
	return {
		data: { ...row, tags: row.tags ?? [], sources: (src ?? []) as ReBriefMeta['sources'] },
		error: null
	};
}
