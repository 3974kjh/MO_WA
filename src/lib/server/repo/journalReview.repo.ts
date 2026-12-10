/**
 * B7 매매 복기·원칙 체크 읽기/쓰기(사용자 세션 RLS 클라이언트, owner 필터).
 * - 마이그레이션(20261210120000_journal_review) 전에도 안전: 칸이 없으면 missing:true로 돌려주고 화면은 '준비 중'.
 *   일지 목록·작성·수정 쿼리(JOURNAL_WEB_COLUMNS)에는 새 칸을 넣지 않아 배포 순서와 상관없이 그대로 동작한다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import type { PrincipleChecks } from '$lib/journal/review';

export const JOURNAL_REVIEW_COLUMNS = 'id, review_md, reviewed_at, principle_checks, source_bot_id';
/** 원칙 화면 집계 상한(PostgREST max_rows 1000보다 작게, 넘으면 truncated) */
export const PRINCIPLE_STATS_CAP = 900;

type DbErr = { code?: string | null; message?: string | null } | null;

/** 열이 아직 없음(42703·PGRST204, 또는 메시지에 새 칸 이름) */
export function isReviewSchemaMissing(err: DbErr): boolean {
	if (!err) return false;
	const c = err.code ?? '';
	if (c === '42703' || c === 'PGRST204') return true;
	return (
		/review_md|reviewed_at|principle_checks/.test(err.message ?? '') &&
		/column|schema cache/i.test(err.message ?? '')
	);
}

export async function getJournalReviewRow(
	repo: RepoClient,
	id: string
): Promise<{ data: Record<string, unknown> | null; error: Error | null; missing?: true }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'journal_entries')
		.select(JOURNAL_REVIEW_COLUMNS)
		.eq('id', id)
		.is('archived_at', null);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.maybeSingle();
	if (error)
		return isReviewSchemaMissing(error)
			? { data: null, error: null, missing: true }
			: { data: null, error: error as Error };
	return { data: (data as Record<string, unknown> | null) ?? null, error: null };
}

/** 사용자 저장: 세 칸만 바꾼다(다른 칸·보유는 건드리지 않음). 보관된 일지는 바꾸지 않는다. */
export async function saveJournalReview(
	repo: RepoClient,
	id: string,
	patch: { review_md: string | null; principle_checks: PrincipleChecks; reviewed_at: string | null }
): Promise<{ data: Record<string, unknown> | null; error: Error | null; missing?: true }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'journal_entries')
		.update(patch as never)
		.eq('id', id)
		.is('archived_at', null);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.select(JOURNAL_REVIEW_COLUMNS).maybeSingle();
	if (error)
		return isReviewSchemaMissing(error)
			? { data: null, error: null, missing: true }
			: { data: null, error: error as Error };
	return { data: (data as Record<string, unknown> | null) ?? null, error: null };
}

/** 원칙 화면: 최근(since 이후) 확정된 복기의 원칙 체크만. 봇 초안(reviewed_at null)은 세지 않는다. */
export async function listConfirmedPrincipleChecks(
	repo: RepoClient,
	sinceDate: string
): Promise<{
	data: Array<{ principle_checks: unknown }>;
	error: Error | null;
	missing?: true;
	truncated: boolean;
}> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'journal_entries')
		.select('principle_checks')
		.is('archived_at', null)
		.not('reviewed_at', 'is', null)
		.gte('entry_date', sinceDate);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q
		// 상한에 걸려도 '최근 것 먼저'가 되게 날짜 순 + id로 고정(R1 Nit 7)
		.order('entry_date', { ascending: false })
		.order('id', { ascending: true })
		.limit(PRINCIPLE_STATS_CAP + 1);
	if (error)
		return isReviewSchemaMissing(error)
			? { data: [], error: null, missing: true, truncated: false }
			: { data: [], error: error as Error, truncated: false };
	const rows = (data ?? []) as Array<{ principle_checks: unknown }>;
	return {
		data: rows.slice(0, PRINCIPLE_STATS_CAP),
		error: null,
		truncated: rows.length > PRINCIPLE_STATS_CAP
	};
}

/**
 * B11 MCP get_principle_stats: 복기가 있는 일지(확정 또는 초안)의 원칙 체크. 기간(entry_date, 양끝 포함)은 선택.
 * - 복기 있음 = reviewed_at 있음 · principle_checks 비지 않음 · review_md 있음 중 하나(reviewState의 done/draft와 같은 기준).
 * - review_md 본문은 읽지 않는다(집계에 필요 없음, 응답 크기·CPU 절약).
 * - 날짜 내림차순 + id로 순서를 고정하고 상한+1건을 읽어 잘림을 안다(같은 데이터면 같은 답).
 */
export async function listPrincipleCheckRows(
	repo: RepoClient,
	range: { from?: string; to?: string } = {}
): Promise<{
	data: Array<{ entry_date: string; reviewed_at: string | null; principle_checks: unknown }>;
	error: Error | null;
	missing?: true;
	truncated: boolean;
}> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'journal_entries')
		.select('entry_date, reviewed_at, principle_checks')
		.is('archived_at', null)
		.or('reviewed_at.not.is.null,principle_checks.neq.{},review_md.not.is.null');
	if (range.from) q = q.gte('entry_date', range.from);
	if (range.to) q = q.lte('entry_date', range.to);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q
		.order('entry_date', { ascending: false })
		.order('id', { ascending: true })
		.limit(PRINCIPLE_STATS_CAP + 1);
	if (error)
		return isReviewSchemaMissing(error)
			? { data: [], error: null, missing: true, truncated: false }
			: { data: [], error: error as Error, truncated: false };
	const rows = (data ?? []) as Array<{
		entry_date: string;
		reviewed_at: string | null;
		principle_checks: unknown;
	}>;
	return {
		data: rows.slice(0, PRINCIPLE_STATS_CAP),
		error: null,
		truncated: rows.length > PRINCIPLE_STATS_CAP
	};
}
