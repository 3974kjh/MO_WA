/**
 * G7b — return_series(과거 월말 시계열) 읽기·쓰기.
 * - 쓰기는 MCP 봇 경로(forBot, service_role + x-mowa-bot-id)만 부른다. 삭제 함수 없음(봇 삭제 금지, DB 가드도 막음).
 * - 웹 읽기는 사용자 세션(RLS 자기 행). 표가 아직 없으면(마이그레이션 20261219090000 적용 전) missing=true로 돌려주고
 *   화면은 지금의 '준비 중' 상태 그대로 둔다(오류 없음).
 * - 월은 도구·화면에서 'YYYY-MM', DB에는 date('YYYY-MM-01').
 */
import type { ReturnSeriesRecord } from '$lib/goal/returnSeries';
import { serverCreateStamps, type RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { isMissingRelationError } from './stockProfiles.repo';

type Res<T> = Promise<{ data: T; error: Error | null; missing?: boolean }>;

const ym = (d: string) => d.slice(0, 7);
const toDate = (m: string) => `${m}-01`;

export type ReturnSeriesHead = {
	id: number;
	series_key: string;
	sha256: string;
	first_month: string;
	last_month: string;
	levels: (number | null)[];
	/** 내용 비교용(해시가 덮지 않는 칸): 같은 해시라도 이 칸이 바뀌면 updated(G7b L-1) */
	name: string;
	asset_class: string;
	market: string;
	dividends_included: boolean;
	source: Record<string, unknown>;
	quality: Record<string, unknown>;
	source_bot_id: string | null;
	archived_at: string | null;
};

/** 봇 쓰기 전 비교용: 같은 키의 현재 행(levels는 '과거 값이 바뀌었는지' 확인에만 쓴다). */
export async function getReturnSeriesHeads(
	repo: RepoClient,
	seriesKeys: readonly string[]
): Res<ReturnSeriesHead[]> {
	let q = fromRepo(repo, 'return_series')
		.select(
			'id, series_key, sha256, first_month, last_month, levels, name, asset_class, market, dividends_included, source, quality, source_bot_id, archived_at'
		)
		.in('series_key', [...seriesKeys]);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	const missing = isMissingRelationError(error);
	const rows = ((data ?? []) as ReturnSeriesHead[]).map((r) => ({
		...r,
		first_month: ym(r.first_month),
		last_month: ym(r.last_month)
	}));
	return { data: rows, error: missing ? null : (error as Error | null), missing };
}

/** 소유자의 시리즈 행 수(보관 포함). 행 수 상한 검사용. */
export async function countReturnSeries(repo: RepoClient): Res<number> {
	let q = fromRepo(repo, 'return_series').select('id', { count: 'exact', head: true });
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { count, error } = await q;
	return {
		data: count ?? 0,
		error: error as Error | null,
		missing: isMissingRelationError(error)
	};
}

export type ReturnSeriesWrite = Omit<ReturnSeriesRecord, 'first_month' | 'last_month'> & {
	first_month: string;
	last_month: string;
};

function dbRow(r: ReturnSeriesWrite) {
	return {
		series_key: r.series_key,
		name: r.name,
		asset_class: r.asset_class,
		market: r.market,
		currency: r.currency,
		basis: r.basis,
		dividends_included: r.dividends_included,
		first_month: toDate(r.first_month),
		last_month: toDate(r.last_month),
		levels: r.levels,
		source: r.source,
		quality: r.quality,
		sha256: r.sha256,
		fetched_at: r.source.fetched_at
	};
}

export async function insertReturnSeries(
	repo: RepoClient,
	row: ReturnSeriesWrite
): Res<{ id: number } | null> {
	const stamps = serverCreateStamps(repo.actor);
	const { data, error } = await fromRepo(repo, 'return_series')
		.insert({ ...dbRow(row), ...stamps })
		.select('id')
		.single();
	return { data: (data as { id: number } | null) ?? null, error: error as Error | null };
}

/** 비교-후-교체: 읽은 해시(expectSha)가 그대로일 때만 바꾼다. 0행이면 data=null(동시 쓰기 → 호출부가 CONFLICT). */
export async function updateReturnSeries(
	repo: RepoClient,
	id: number,
	expectSha: string,
	row: ReturnSeriesWrite
): Res<{ id: number } | null> {
	const { series_key: _k, ...rest } = dbRow(row);
	void _k;
	let q = fromRepo(repo, 'return_series')
		.update({ ...rest, source_bot_id: repo.actor.botClientId })
		.eq('id', id as unknown as string)
		.eq('sha256', expectSha);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.select('id').maybeSingle();
	return { data: (data as { id: number } | null) ?? null, error: error as Error | null };
}

type ListRow = {
	series_key: string;
	name: string;
	asset_class: ReturnSeriesRecord['asset_class'];
	market: string;
	currency: ReturnSeriesRecord['currency'];
	basis: ReturnSeriesRecord['basis'];
	dividends_included: boolean;
	first_month: string;
	last_month: string;
	levels: (number | null)[];
	source: ReturnSeriesRecord['source'];
	quality: ReturnSeriesRecord['quality'];
	sha256: string;
	fetched_at: string;
	archived_at: string | null;
};

const LIST_COLS =
	'series_key, name, asset_class, market, currency, basis, dividends_included, first_month, last_month, levels, source, quality, sha256, fetched_at, archived_at';

export type ReturnSeriesListRow = Omit<ListRow, 'first_month' | 'last_month'> & {
	first_month: string;
	last_month: string;
};

/**
 * 목록 읽기(봇 list_return_series·웹 /goal 공용). 키를 주면 그 키만, 아니면 키 순서로 limit개.
 * 보관 행은 includeArchived일 때만. 표가 없으면 missing=true(오류 아님).
 */
export async function listReturnSeries(
	repo: RepoClient,
	opts: { keys?: readonly string[]; limit?: number; includeArchived?: boolean } = {}
): Res<ReturnSeriesListRow[]> {
	let q = fromRepo(repo, 'return_series').select(LIST_COLS);
	q = withOwnerFilter(q, requireOwnerId(repo));
	if (opts.keys) q = q.in('series_key', [...opts.keys]);
	if (!opts.includeArchived) q = q.is('archived_at', null);
	q = q.order('series_key', { ascending: true });
	if (opts.limit) q = q.limit(opts.limit);
	const { data, error } = await q;
	const missing = isMissingRelationError(error);
	const rows = ((data ?? []) as ListRow[]).map((r) => ({
		...r,
		first_month: ym(r.first_month),
		last_month: ym(r.last_month)
	}));
	return { data: rows, error: missing ? null : (error as Error | null), missing };
}

/** 키만(값 없이): /goal이 '고르면 받을 수 있는' 보유 종목 시리즈를 알릴 때 쓴다(G8 L-3). */
export async function listReturnSeriesKeys(
	repo: RepoClient,
	keys: readonly string[]
): Res<string[]> {
	if (keys.length === 0) return { data: [], error: null, missing: false };
	let q = fromRepo(repo, 'return_series').select('series_key');
	q = withOwnerFilter(q, requireOwnerId(repo));
	q = q.in('series_key', [...keys]).is('archived_at', null);
	const { data, error } = await q;
	const missing = isMissingRelationError(error);
	return {
		data: ((data ?? []) as Array<{ series_key: string }>).map((r) => r.series_key),
		error: missing ? null : (error as Error | null),
		missing
	};
}
