/**
 * B2 오늘 데이터 도착 현황판 읽기(읽기 전용). 사용자 세션 RLS 클라이언트 + owner 필터, 명시 열, 건수 상한.
 * 새 테이블·열·RPC 없음: reports(일간 브리핑), mcp_audit_log(시세 피드·부동산 동기화 도구 호출), re_sync_runs.
 * 인덱스: mcp_audit_log_owner_time_idx(owner, created_at desc), re_sync_runs_latest_idx(owner, category, as_of desc).
 */
import { isMissingSchemaError } from '$lib/realestate/stale';
import type { BriefInput, FeedAuditInput, ReAuditInput, ReRunInput } from '$lib/status/model';
import { RE_SYNC_TOOLS } from '$lib/status/model';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type Res<T> = Promise<{ data: T; error: Error | null }>;

/** 시세 피드 호출 기록을 읽는 기간(주말·연휴 뒤 '마지막 도착'까지 닿게) */
export const STATUS_FEED_LOOKBACK_DAYS = 10;
export const STATUS_FEED_MAX_ROWS = 40;
export const STATUS_RE_MAX_ROWS = 60;
export const STATUS_RE_RUN_MAX_ROWS = 8;

const FEED_TOOL = 'submit_daily_market_feed';

/** 가장 최근 일간 브리핑(보관·초안 제외) */
export async function getLatestDailyBrief(repo: RepoClient): Res<BriefInput> {
	let q = fromRepo(repo, 'reports')
		.select('report_date, created_at')
		.eq('kind', 'daily_brief')
		.eq('status', 'published')
		.is('archived_at', null);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.order('report_date', { ascending: false }).limit(1);
	if (error) return { data: null, error: error as Error };
	const row = (data as { report_date: string; created_at: string }[] | null)?.[0];
	return { data: row ?? null, error: null };
}

type AuditRow = {
	created_at: string;
	result: string;
	error_code: string | null;
	rule_ids: string[] | null;
	warnings: unknown;
};

/** 최근 시세 피드 호출(성공·거부·dry_run 모두). 판정은 model.ts가 한다. */
export async function listFeedAudit(repo: RepoClient, now: number): Res<FeedAuditInput[]> {
	const since = new Date(now - STATUS_FEED_LOOKBACK_DAYS * 86_400_000).toISOString();
	let q = fromRepo(repo, 'mcp_audit_log')
		.select('created_at, result, error_code, rule_ids, warnings')
		.eq('tool', FEED_TOOL)
		.gte('created_at', since);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q
		.order('created_at', { ascending: false })
		.limit(STATUS_FEED_MAX_ROWS);
	if (error) return { data: [], error: error as Error };
	return {
		data: ((data ?? []) as AuditRow[]).map((r) => ({
			created_at: r.created_at,
			result: r.result,
			error_code: r.error_code,
			rule_ids: r.rule_ids ?? [],
			warnings: r.warnings
		})),
		error: null
	};
}

/** 오늘(sinceIso 이후) 부동산 동기화 도구 호출. 쓴 건수는 affected_ids 길이만 쓴다. */
export async function listReSyncAudit(repo: RepoClient, sinceIso: string): Res<ReAuditInput[]> {
	let q = fromRepo(repo, 'mcp_audit_log')
		.select('created_at, tool, result, rule_ids, affected_ids')
		.in('tool', [...RE_SYNC_TOOLS])
		.gte('created_at', sinceIso);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q
		.order('created_at', { ascending: false })
		.limit(STATUS_RE_MAX_ROWS);
	if (error) return { data: [], error: error as Error };
	return {
		data: (
			(data ?? []) as {
				created_at: string;
				tool: string;
				result: string;
				rule_ids: string[] | null;
				affected_ids: unknown;
			}[]
		).map((r) => ({
			created_at: r.created_at,
			tool: r.tool,
			result: r.result,
			rule_ids: r.rule_ids ?? [],
			wrote: Array.isArray(r.affected_ids) ? r.affected_ids.length : 0
		})),
		error: null
	};
}

/** category별 최근 완료 기록(테이블이 아직 없으면 빈 목록: 오류로 보지 않는다) */
export async function listReSyncRuns(repo: RepoClient): Res<ReRunInput[]> {
	let q = fromRepo(repo, 're_sync_runs').select('category, as_of, completed_at');
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q
		.order('as_of', { ascending: false })
		.limit(STATUS_RE_RUN_MAX_ROWS);
	if (error) return { data: [], error: isMissingSchemaError(error) ? null : (error as Error) };
	return { data: (data ?? []) as ReRunInput[], error: null };
}
