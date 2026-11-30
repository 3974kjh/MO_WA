/**
 * 묶음5b — stock_profiles(종목당 최신본 1행) 읽기·쓰기.
 * - 쓰기는 MCP 봇 경로(forBot, service_role + x-mowa-bot-id)만 부른다. 삭제 함수 없음.
 * - 웹 읽기는 사용자 세션(RLS 자기 행). 테이블이 아직 없으면(마이그레이션 적용 전) missing=true로
 *   돌려주고 화면은 '리포트 없음'과 똑같이 그린다(B-6).
 */
import type { StockProfilePayload, StockProfileSummary } from '$lib/stocks/profile';
import { serverCreateStamps, type RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type Res<T> = Promise<{ data: T; error: Error | null; missing?: boolean }>;

/** 테이블(관계) 없음: Postgres 42P01 · PostgREST 스키마 캐시 PGRST205(및 옛 PGRST200 'Could not find the table'). */
export function isMissingRelationError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const e = err as { code?: unknown; message?: unknown };
	if (e.code === '42P01' || e.code === 'PGRST205') return true;
	return (
		typeof e.message === 'string' &&
		/could not find the table|relation .* does not exist/i.test(e.message)
	);
}

export type StockProfileHead = {
	id: number;
	as_of: string;
	payload_sha256: string;
};

/** 봇 쓰기 전 비교용: 현재 행의 기준일·해시만(본문은 읽지 않는다). */
export async function getStockProfileHead(
	repo: RepoClient,
	instrumentId: string
): Res<StockProfileHead | null> {
	let q = fromRepo(repo, 'stock_profiles')
		.select('id, as_of, payload_sha256')
		.eq('instrument_id', instrumentId);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	return {
		data: (data as StockProfileHead | null) ?? null,
		error: error as Error | null,
		missing: isMissingRelationError(error)
	};
}

export type StockProfileWrite = {
	instrument_id: string;
	as_of: string;
	generated_at: string;
	schema_version: number;
	payload: StockProfilePayload;
	summary: StockProfileSummary;
	payload_sha256: string;
};

export async function insertStockProfile(
	repo: RepoClient,
	row: StockProfileWrite
): Res<{ id: number } | null> {
	const stamps = serverCreateStamps(repo.actor);
	const { data, error } = await fromRepo(repo, 'stock_profiles')
		.insert({ ...row, source: 'fm:stock-profile', ...stamps })
		.select('id')
		.single();
	return { data: (data as { id: number } | null) ?? null, error: error as Error | null };
}

/**
 * 비교-후-교체: 읽은 해시(expectSha)가 그대로일 때만 바꾼다. 0행이면 data=null(동시 쓰기 → 호출부가 CONFLICT).
 */
export async function updateStockProfile(
	repo: RepoClient,
	id: number,
	expectSha: string,
	row: Omit<StockProfileWrite, 'instrument_id'>
): Res<{ id: number } | null> {
	let q = fromRepo(repo, 'stock_profiles')
		.update({ ...row, source_bot_id: repo.actor.botClientId })
		.eq('id', id as unknown as string)
		.eq('payload_sha256', expectSha);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.select('id').maybeSingle();
	return { data: (data as { id: number } | null) ?? null, error: error as Error | null };
}

export type StockProfileRow = {
	as_of: string;
	generated_at: string;
	schema_version: number;
	payload: StockProfilePayload;
};

/** 종목 상세(웹): 한 종목의 최신본. */
export async function getStockProfile(
	repo: RepoClient,
	instrumentId: string
): Res<StockProfileRow | null> {
	let q = fromRepo(repo, 'stock_profiles')
		.select('as_of, generated_at, schema_version, payload')
		.eq('instrument_id', instrumentId);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	const missing = isMissingRelationError(error);
	return {
		data: (data as StockProfileRow | null) ?? null,
		error: missing ? null : (error as Error | null),
		missing
	};
}

export type StockProfileSummaryRow = {
	instrument_id: string;
	as_of: string;
	generated_at: string;
	summary: StockProfileSummary;
};

/** 종목 보드(웹): 요약 칸만(payload 본문은 읽지 않는다 — 전송량·CPU 보호). */
export async function listStockProfileSummaries(
	repo: RepoClient,
	instrumentIds: string[]
): Res<StockProfileSummaryRow[]> {
	if (instrumentIds.length === 0) return { data: [], error: null };
	let q = fromRepo(repo, 'stock_profiles')
		.select('instrument_id, as_of, generated_at, summary')
		.in('instrument_id', instrumentIds);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	const missing = isMissingRelationError(error);
	return {
		data: (data ?? []) as StockProfileSummaryRow[],
		error: missing ? null : (error as Error | null),
		missing
	};
}
