/**
 * FE-12 부동산 화면 읽기(사용자 세션 RLS, owner 조건 강제). 쓰기 경로 없음.
 * 새 RPC·권한·마이그레이션 없이 기존 `re_complexes`·`re_complex_snapshots`·`re_market_stats`·`reports`(realestate_brief)만 읽는다(필요 열만).
 */
import type { ComplexRow, SnapshotRow } from '$lib/maps/points';
import type { StatRow } from '$lib/realestate/trend';
import { isMissingSchemaError } from '$lib/realestate/stale';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type Res<T> = Promise<{ data: T; error: Error | null }>;

/** 지도·목록에 쓰는 열. 역할은 meta 전체가 아니라 meta->i7_roles만 받는다. */
export const RE_COMPLEX_MAP_COLUMNS =
	'id, name, sido, sigungu, address, lat, lng, households, built_year, main_type, total_score, rating, is_target, roles:meta->i7_roles';

/** t520u: 없어진 매물 판별용 열(마이그레이션 전에는 없다 → 아래 폴백). */
export const RE_COMPLEX_SEEN_COLUMNS = `${RE_COMPLEX_MAP_COLUMNS}, last_seen_date`;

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
	let { data, error } = await read(RE_COMPLEX_SEEN_COLUMNS);
	if (error && isMissingSchemaError(error)) ({ data, error } = await read(RE_COMPLEX_MAP_COLUMNS));
	return { data: (data ?? []) as unknown as ComplexRow[], error: error as Error | null };
}

export type ReSyncCategory = 'complexes' | 'subscriptions';

/**
 * t520u: 그 카테고리의 가장 최근 '전체 목록 동기화 완료일'(YYYY-MM-DD). 기록이 없거나 테이블이 아직 없으면 null(= 없어진 매물 없음).
 * 읽기 오류는 화면을 막지 않는다(null).
 */
export async function getReSyncAsOf(
	repo: RepoClient,
	category: ReSyncCategory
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
 * 최근 스냅샷을 최신 순으로 최대 이만큼 읽고 단지마다 첫 행을 쓴다(호출부 latestSnapshots).
 * 하루 한 번 97단지 기준 약 열흘치 — 그보다 오래 갱신이 없는 단지는 가격 없이 보인다.
 */
export const RE_SNAPSHOT_SCAN_MAX = 1000;

export async function listRecentComplexSnapshots(
	repo: RepoClient,
	complexIds: string[]
): Res<SnapshotRow[]> {
	if (complexIds.length === 0) return { data: [], error: null };
	let q = fromRepo(repo, 're_complex_snapshots')
		.select('complex_id, as_of, med_price')
		.in('complex_id', complexIds)
		.order('as_of', { ascending: false })
		.limit(RE_SNAPSHOT_SCAN_MAX);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	return { data: (data ?? []) as SnapshotRow[], error: error as Error | null };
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
export const RE_BRIEF_LIST_COLUMNS = 'id, slug, title, headline, summary, report_date';
export type ReBriefListItem = {
	id: string;
	slug: string;
	title: string;
	headline: string | null;
	summary: string | null;
	report_date: string;
};

export async function listReBriefs(repo: RepoClient): Res<ReBriefListItem[]> {
	let b = fromRepo(repo, 'reports')
		.select(RE_BRIEF_LIST_COLUMNS)
		.eq('kind', 'realestate_brief')
		.is('archived_at', null);
	b = withOwnerFilter(b, requireOwnerId(repo));
	const { data, error } = await b
		.order('report_date', { ascending: false })
		.order('slug', { ascending: true })
		.limit(RE_BRIEF_LIST_MAX);
	return { data: (data ?? []) as ReBriefListItem[], error: error as Error | null };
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
