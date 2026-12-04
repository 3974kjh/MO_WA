/**
 * FE-12 부동산 화면 읽기(사용자 세션 RLS, owner 조건 강제). 쓰기 경로 없음.
 * 새 RPC·권한·마이그레이션 없이 기존 `re_complexes`·`re_complex_snapshots`·`re_market_stats`·`reports`(realestate_brief)만 읽는다(필요 열만).
 */
import type { ComplexRow, SnapshotRow } from '$lib/maps/points';
import type { StatRow } from '$lib/realestate/trend';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type Res<T> = Promise<{ data: T; error: Error | null }>;

/** 지도·목록에 쓰는 열. 역할은 meta 전체가 아니라 meta->i7_roles만 받는다. */
export const RE_COMPLEX_MAP_COLUMNS =
	'id, name, sido, sigungu, address, lat, lng, households, built_year, main_type, total_score, rating, is_target, roles:meta->i7_roles';

/** 보관 안 된 단지(지도 탭). */
export async function listReComplexesForMap(repo: RepoClient): Res<ComplexRow[]> {
	let q = fromRepo(repo, 're_complexes')
		.select(RE_COMPLEX_MAP_COLUMNS)
		.is('archived_at', null)
		.order('name', { ascending: true });
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	return { data: (data ?? []) as unknown as ComplexRow[], error: error as Error | null };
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
