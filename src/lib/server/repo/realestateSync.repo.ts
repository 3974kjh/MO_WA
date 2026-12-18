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
/** re-deal-type: 거래유형(호출 단위). sale = 매매(기본), jeonse = 전세 */
export type ReDealType = 'sale' | 'jeonse';
/** re_sync_runs.category — 전세 관심 단지는 'complexes_jeonse'(마이그레이션 20261224090000 뒤) */
export type ReRunCategory = ReCategory | 'complexes_jeonse';
export const runCategoryOf = (cat: ReCategory, deal: ReDealType): ReRunCategory =>
	cat === 'complexes' && deal === 'jeonse' ? 'complexes_jeonse' : cat;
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
/** re-deal-type: 마이그레이션 20261224090000 뒤의 단지 유일 키 */
const CONFLICT_COMPLEX_DEAL = 'owner_id,external_source,external_id,deal_type';

const codeOf = (e: unknown) =>
	e && typeof e === 'object' ? String((e as { code?: unknown }).code ?? '') : '';
/** upsert 충돌 대상 유일 제약이 없음(옛 키 ↔ 새 키가 서로 바뀐 상태) */
export const isNoConflictTargetError = (e: unknown) => codeOf(e) === '42P10';

/**
 * re-deal-type: re_complexes.deal_type 칸이 있는지(= 마이그레이션 20261224090000 적용 뒤인지).
 * 칸이 없으면 present=false. 다른 오류는 error. 매번 확인한다(적용 직후 바로 새 키를 쓰게, 추가 조회 1번).
 */
export async function probeDealTypeColumn(
	repo: RepoClient
): Promise<{ present: boolean; error: DbErr }> {
	let q = fromRepo(repo, 're_complexes').select('deal_type');
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { error } = await q.limit(1);
	if (error) return { present: false, error: miss(error) ? null : (error as Error) };
	return { present: true, error: null };
}

const dealOf = (r: Row): string => (typeof r.deal_type === 'string' ? r.deal_type : 'sale');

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
	externalIds: readonly string[],
	/** re-deal-type: 칸이 있으면 이 거래유형 행만 돌려준다(sale 행과 jeonse 행을 섞지 않게) */
	deal: ReDealType = 'sale',
	dealColumn = false
): Promise<{ rows: Row[]; missing: boolean; error: DbErr }> {
	const withDeal = dealColumn && cat === 'complexes';
	const read = async (cols: string) => {
		let q = fromRepo(repo, TABLE[cat])
			.select(cols)
			.in('external_id', [...externalIds]);
		q = withOwnerFilter(q, requireOwnerId(repo));
		return (await q) as { data: unknown; error: DbErr };
	};
	const base = `id, ${KEY_COLS[cat]}, archived_at, source_bot_id, last_seen_date`;
	let { data, error } = await read(withDeal ? `${base}, deal_type` : base);
	let dealKnown = withDeal;
	if (error && withDeal && deal === 'sale' && miss(error)) {
		// 확인 뒤 칸이 사라진 경우(롤백) — 예전 열로 다시(매매만).
		// 리뷰 L1: 전세는 칸이 없으면 저장할 수 없는 요청이라 다시 읽지 않고 missing으로 돌려준다
		// (다시 읽으면 거래유형을 거를 수 없어 매매 기존 행이 전세 조회의 기존 행으로 잡힌다).
		({ data, error } = await read(base));
		dealKnown = false;
	}
	if (error)
		return { rows: [], missing: miss(error), error: miss(error) ? null : (error as Error) };
	let rows = (data ?? []) as Row[];
	if (dealKnown) rows = rows.filter((r) => dealOf(r) === deal);
	return { rows, missing: false, error: null };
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
	rows: readonly Row[],
	/** re-deal-type: 단지 거래유형과 deal_type 칸 존재 여부 */
	opt: { deal?: ReDealType; dealColumn?: boolean } = {}
): Promise<{ data: Row[]; error: DbErr }> {
	const stamps = serverCreateStamps(repo.actor);
	const deal = opt.deal ?? 'sale';
	const useDeal = cat === 'complexes' && !!opt.dealColumn;
	const out: Row[] = [];
	for (const g of groupBySignature(rows)) {
		const run = async (withDeal: boolean) => {
			const payload = g.map((r) => ({
				...r,
				...(withDeal ? { deal_type: deal } : {}),
				source_bot_id: stamps.source_bot_id
			}));
			return (await fromRepo(repo, TABLE[cat])
				.upsert(payload, { onConflict: withDeal ? CONFLICT_COMPLEX_DEAL : CONFLICT[cat] })
				.select(`id, ${KEY_COLS[cat]}`)) as { data: unknown; error: DbErr };
		};
		let { data, error } = await run(useDeal);
		// 확인과 쓰기 사이에 마이그레이션·롤백이 끼어 충돌 키가 바뀐 경우: 매매는 반대 키로 한 번 더
		if (
			error &&
			cat === 'complexes' &&
			isNoConflictTargetError(error) &&
			(useDeal ? deal === 'sale' : false)
		) {
			({ data, error } = await run(false));
		} else if (
			error &&
			cat === 'complexes' &&
			!useDeal &&
			deal === 'sale' &&
			isNoConflictTargetError(error)
		) {
			({ data, error } = await run(true));
		}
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
	asOf: string,
	/** re-deal-type: 단지일 때 이 거래유형 행만 센다(칸이 있을 때) */
	opt: { deal?: ReDealType; dealColumn?: boolean } = {}
): Promise<{ data: ReSeenCounts; missing: boolean; error: DbErr }> {
	const deal = opt.deal ?? 'sale';
	const withDeal = cat === 'complexes' && !!opt.dealColumn;
	const read = async (cols: string) => {
		let q = fromRepo(repo, TABLE[cat]).select(cols).is('archived_at', null);
		q = withOwnerFilter(q, requireOwnerId(repo));
		return (await q.limit(5000)) as { data: unknown; error: DbErr };
	};
	let { data, error } = await read(
		withDeal ? 'id, last_seen_date, deal_type' : 'id, last_seen_date'
	);
	if (error && withDeal && miss(error)) ({ data, error } = await read('id, last_seen_date'));
	else if (withDeal && !error) data = ((data ?? []) as Row[]).filter((r) => dealOf(r) === deal);
	const zero = { active: 0, seen: 0, gone: 0 };
	if (error)
		return { data: zero, missing: miss(error), error: miss(error) ? null : (error as Error) };
	const rows = (data ?? []) as { last_seen_date: string | null }[];
	const seen = rows.filter((r) => r.last_seen_date === asOf).length;
	const gone = rows.filter((r) => !r.last_seen_date || r.last_seen_date < asOf).length;
	return { data: { active: rows.length, seen, gone }, missing: false, error: null };
}

export interface ReSyncRun {
	category: ReRunCategory;
	as_of: string;
	item_count: number;
	completed_at: string;
}

/** 카테고리의 가장 최근 완료 기록(없으면 null). 테이블이 없으면 missing. */
export async function latestReSyncRun(
	repo: RepoClient,
	cat: ReRunCategory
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
	cat: ReRunCategory,
	asOf: string,
	itemCount: number
): Promise<{ error: DbErr }> {
	const { error } = await fromRepo(repo, 're_sync_runs').upsert(
		[{ category: cat, as_of: asOf, item_count: itemCount, completed_at: new Date().toISOString() }],
		{ onConflict: 'owner_id,category,as_of' }
	);
	return { error: error as DbErr };
}
