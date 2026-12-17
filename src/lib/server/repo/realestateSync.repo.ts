/**
 * t520u 부동산 매일 동기화 쓰기 경로(MCP 봇, scope realestate:write). 지우지 않는다 — 새로 만들거나 덮어쓰기만.
 * 'last_seen_date'(마지막으로 찾은 날)·'re_sync_runs'(그날 전체 목록 완료 표시)는 마이그레이션 20261208130000이 만든다.
 * 열·테이블이 아직 없으면 `missing: true`로 알려 호출부가 '아직 준비 안 됨'으로 답하게 한다(아무것도 쓰지 않음).
 */
import { isMissingSchemaError } from '$lib/realestate/stale';
import { serverCreateStamps, type RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type DbErr = Error | null;
type Row = Record<string, unknown>;

export type ReCategory = 'complexes' | 'subscriptions';
const TABLE: Record<ReCategory, string> = {
	complexes: 're_complexes',
	subscriptions: 're_subscriptions'
};
const KEY_COLS: Record<ReCategory, string> = {
	complexes: 'external_source, external_id',
	subscriptions: 'external_id'
};
const CONFLICT: Record<ReCategory, string> = {
	complexes: 'owner_id,external_source,external_id',
	subscriptions: 'owner_id,external_id'
};

/** 같은 열 구성끼리 묶는다 — 일부 열만 보낸 행이 다른 행의 열 때문에 null로 덮이지 않게(보내지 않은 열은 그대로). */
export function groupBySignature(rows: readonly Row[]): Row[][] {
	const groups = new Map<string, Row[]>();
	for (const r of rows) {
		const sig = Object.keys(r).sort().join(',');
		const g = groups.get(sig);
		if (g) g.push(r);
		else groups.set(sig, [r]);
	}
	return [...groups.values()];
}

const miss = (e: DbErr) => !!e && isMissingSchemaError(e as { code?: string; message?: string });

/** 이미 있는 행(키 → 행). 마이그레이션 전이면 missing. */
export async function findExistingRe(
	repo: RepoClient,
	cat: ReCategory,
	externalIds: readonly string[]
): Promise<{ rows: Row[]; missing: boolean; error: DbErr }> {
	let q = fromRepo(repo, TABLE[cat])
		.select(`id, ${KEY_COLS[cat]}, archived_at, source_bot_id, last_seen_date`)
		.in('external_id', [...externalIds]);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	if (error)
		return { rows: [], missing: miss(error), error: miss(error) ? null : (error as Error) };
	return { rows: (data ?? []) as Row[], missing: false, error: null };
}

/**
 * re-rationale: rationale 칸이 있는지 확인(마이그레이션 20261218100000 전이면 missing). 쓰기 전에 불러 아무것도 쓰기 전에 거절한다.
 */
export async function probeRationaleColumn(
	repo: RepoClient
): Promise<{ missing: boolean; error: DbErr }> {
	let q = fromRepo(repo, 're_complexes').select('rationale');
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { error } = await q.limit(1);
	if (error) return { missing: miss(error), error: miss(error) ? null : (error as Error) };
	return { missing: false, error: null };
}

/** 단지·청약 upsert(열 구성별로 나눠서). 반환 행은 id·키만. */
export async function upsertReRows(
	repo: RepoClient,
	cat: ReCategory,
	rows: readonly Row[]
): Promise<{ data: Row[]; error: DbErr }> {
	const stamps = serverCreateStamps(repo.actor);
	const out: Row[] = [];
	for (const g of groupBySignature(rows)) {
		const payload = g.map((r) => ({ ...r, source_bot_id: stamps.source_bot_id }));
		const { data, error } = await fromRepo(repo, TABLE[cat])
			.upsert(payload, { onConflict: CONFLICT[cat] })
			.select(`id, ${KEY_COLS[cat]}`);
		if (error) return { data: out, error: error as DbErr };
		out.push(...((data ?? []) as Row[]));
	}
	return { data: out, error: null };
}

/** 가격 스냅샷(단지×날짜) upsert. */
export async function upsertReSnapshots(
	repo: RepoClient,
	rows: readonly Row[]
): Promise<{ error: DbErr }> {
	for (const g of groupBySignature(rows)) {
		const { error } = await fromRepo(repo, 're_complex_snapshots').upsert(g, {
			onConflict: 'owner_id,complex_id,as_of'
		});
		if (error) return { error: error as DbErr };
	}
	return { error: null };
}

/** 시세 동향 통계 upsert(키: 출처·주기·기준일·지역·지표). */
export async function upsertReMarketStats(
	repo: RepoClient,
	rows: readonly Row[]
): Promise<{ error: DbErr }> {
	for (const g of groupBySignature(rows)) {
		const { error } = await fromRepo(repo, 're_market_stats').upsert(g, {
			onConflict: 'owner_id,source,cadence,as_of,region,metric'
		});
		if (error) return { error: error as DbErr };
	}
	return { error: null };
}

export interface ReSeenCounts {
	/** 보관 안 된 행 수 */
	active: number;
	/** 그중 last_seen_date = asOf 인 행 수 */
	seen: number;
	/** 그중 asOf 시점에 없어진 행 수(last_seen이 asOf보다 이전이거나 null) */
	gone: number;
}

/** 카테고리의 보관 안 된 행 수와 asOf에 찾은 행 수. 열이 없으면 missing. */
export async function countReSeen(
	repo: RepoClient,
	cat: ReCategory,
	asOf: string
): Promise<{ data: ReSeenCounts; missing: boolean; error: DbErr }> {
	let q = fromRepo(repo, TABLE[cat]).select('id, last_seen_date').is('archived_at', null);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.limit(5000);
	const zero = { active: 0, seen: 0, gone: 0 };
	if (error)
		return { data: zero, missing: miss(error), error: miss(error) ? null : (error as Error) };
	const rows = (data ?? []) as { last_seen_date: string | null }[];
	const seen = rows.filter((r) => r.last_seen_date === asOf).length;
	const gone = rows.filter((r) => !r.last_seen_date || r.last_seen_date < asOf).length;
	return { data: { active: rows.length, seen, gone }, missing: false, error: null };
}

export interface ReSyncRun {
	category: ReCategory;
	as_of: string;
	item_count: number;
	completed_at: string;
}

/** 카테고리의 가장 최근 완료 기록(없으면 null). 테이블이 없으면 missing. */
export async function latestReSyncRun(
	repo: RepoClient,
	cat: ReCategory
): Promise<{ data: ReSyncRun | null; missing: boolean; error: DbErr }> {
	let q = fromRepo(repo, 're_sync_runs')
		.select('category, as_of, item_count, completed_at')
		.eq('category', cat);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.order('as_of', { ascending: false }).limit(1);
	if (error)
		return { data: null, missing: miss(error), error: miss(error) ? null : (error as Error) };
	return { data: ((data ?? [])[0] as ReSyncRun | undefined) ?? null, missing: false, error: null };
}

/** 완료 기록(같은 날 다시 완료하면 덮어씀). */
export async function recordReSyncRun(
	repo: RepoClient,
	cat: ReCategory,
	asOf: string,
	itemCount: number
): Promise<{ error: DbErr }> {
	const { error } = await fromRepo(repo, 're_sync_runs').upsert(
		[{ category: cat, as_of: asOf, item_count: itemCount, completed_at: new Date().toISOString() }],
		{ onConflict: 'owner_id,category,as_of' }
	);
	return { error: error as DbErr };
}
