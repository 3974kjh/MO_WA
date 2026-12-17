/**
 * G5 — goal_plans(목표 전략 계획) 읽기·저장. 화면(사용자 세션, RLS 자기 행)만 부른다. 삭제 함수 없음.
 * - 활성 계획은 사용자당 1개(DB 부분 고유 색인). 저장은 낙관적 버전: update ... where version = 읽은 버전 → 0행이면 conflict(409).
 * - version·created_at·updated_at은 DB 트리거가 정한다(앱 값 무시). 저장마다 goal_plan_revisions 스냅샷도 트리거가 남긴다.
 * - 표가 아직 없으면(마이그레이션 20261220090000 적용 전) missing=true → 화면은 '계획 저장 준비 중'.
 * - positions·journal_entries는 읽지도 쓰지도 않는다.
 */
import type { PlanColumns } from '$lib/goal/savedPlan';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { isMissingRelationError } from './stockProfiles.repo';

export interface GoalPlanRow {
	id: string;
	title: string;
	status: string;
	version: number;
	updated_at: string;
	locked_until: string | null;
	instruments: unknown;
	cost_profile: unknown;
	rules: unknown;
	assumptions: unknown;
}

const COLS =
	'id, title, status, version, updated_at, locked_until, instruments, cost_profile, rules, assumptions';

/** 지금 활성 계획 하나(없으면 null) */
export async function getActiveGoalPlan(
	repo: RepoClient
): Promise<{ data: GoalPlanRow | null; error: Error | null; missing: boolean }> {
	let q = fromRepo(repo, 'goal_plans').select(COLS).eq('status', 'active');
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.order('updated_at', { ascending: false }).limit(1);
	if (error) {
		const missing = isMissingRelationError(error);
		return { data: null, error: missing ? null : (error as Error), missing };
	}
	return { data: ((data ?? []) as GoalPlanRow[])[0] ?? null, error: null, missing: false };
}

export type SaveGoalPlanResult =
	| { status: 'saved'; id: string; version: number; updatedAt: string; lockedUntil: string | null }
	| { status: 'conflict' }
	| { status: 'missing' }
	/** G10 칸(change_*)이 아직 없다(마이그레이션 20261222090000 전) — 사유를 남겨야 하는 변경은 저장하지 않는다 */
	| { status: 'change_not_ready' }
	/** DB 잠금 안전망이 거부(그 사이 잠김) */
	| { status: 'locked' }
	| { status: 'error'; error: Error };

/** G10 이번 저장의 변경(앱 판정, src/lib/goal/lock.ts). version = 이 저장이 만드는 버전 */
export interface GoalPlanChange {
	kind: 'initial' | 'metadata_only' | 'conservative' | 'strategy_change';
	reason: string | null;
	lockedUntil: string | null;
}

/** 칸이 아직 없을 때(PostgREST PGRST204 / Postgres 42703) */
function isMissingColumnError(error: unknown): boolean {
	const code = (error as { code?: string } | null)?.code;
	return code === 'PGRST204' || code === '42703';
}

/**
 * id = null → 새 계획(활성 계획이 이미 있으면 conflict). id + expectedVersion → 그 버전일 때만 바꾼다.
 */
export async function saveGoalPlan(
	repo: RepoClient,
	input: {
		id: string | null;
		expectedVersion: number | null;
		columns: PlanColumns;
		/** G10. 없으면 G5처럼(변경 칸 없이) 저장 */
		change?: GoalPlanChange;
	}
): Promise<SaveGoalPlanResult> {
	const owner = requireOwnerId(repo);
	const done = (data: unknown): SaveGoalPlanResult => {
		const row = (
			(data ?? []) as Array<{
				id: string;
				version: number;
				updated_at: string;
				locked_until?: string | null;
			}>
		)[0];
		return row
			? {
					status: 'saved',
					id: row.id,
					version: row.version,
					updatedAt: row.updated_at,
					lockedUntil: row.locked_until ?? null
				}
			: { status: 'conflict' };
	};
	const fail = (error: unknown): SaveGoalPlanResult => {
		if (isMissingRelationError(error)) return { status: 'missing' };
		const e = error as { code?: string; message?: string };
		// 그 사이 다른 탭이 새 활성 계획을 만들었다(부분 고유 색인)
		if (e.code === '23505') return { status: 'conflict' };
		if (e.code === '42501' && String(e.message ?? '').includes('[R-GOAL-LOCK]'))
			return { status: 'locked' };
		return { status: 'error', error: error as Error };
	};
	if (input.id !== null && input.expectedVersion === null) return { status: 'conflict' };
	const nextVersion = input.id === null ? 1 : (input.expectedVersion as number) + 1;
	const changeCols = input.change
		? {
				change_kind: input.change.kind,
				change_reason: input.change.reason,
				change_version: nextVersion,
				locked_until: input.change.lockedUntil
			}
		: {};
	const run = async (payload: Record<string, unknown>) => {
		if (input.id === null)
			return fromRepo(repo, 'goal_plans')
				.insert(payload as never)
				.select('id, version, updated_at, locked_until');
		let q = fromRepo(repo, 'goal_plans')
			.update(payload as never)
			.eq('id', input.id)
			.eq('version', input.expectedVersion)
			.eq('status', 'active');
		q = withOwnerFilter(q, owner);
		return q.select('id, version, updated_at, locked_until');
	};
	let { data, error } = await run({ ...input.columns, ...changeCols });
	if (error && input.change && isMissingColumnError(error)) {
		// G10 칸이 아직 없다: 사유를 남길 필요 없는 저장만 G5처럼 다시 보낸다(첫 요청은 통째로 실패했으므로 안전)
		if (input.change.kind === 'conservative' || input.change.kind === 'strategy_change')
			return { status: 'change_not_ready' };
		({ data, error } = await run({ ...input.columns }));
	}
	return error ? fail(error) : done(data);
}

/** 봇 읽기(get_goal_plans, G6)용 전체 칸. last_result 포함, owner_id 제외 */
export interface GoalPlanReadRow extends GoalPlanRow {
	target_date: string;
	target_kind: string;
	target_value: number | string;
	start_amount: number | string;
	monthly_amount: number | string;
	max_drawdown_pct: number | string | null;
	strategy_key: string | null;
	schema_version: number;
	last_result: unknown;
	created_at: string;
	archived_at: string | null;
}
const READ_COLS =
	COLS +
	', target_date, target_kind, target_value, start_amount, monthly_amount, max_drawdown_pct, strategy_key, schema_version, last_result, created_at, archived_at';

/** 계획 목록(활성 먼저, 최신순). 보관 계획은 includeArchived일 때만. 표가 없으면 missing=true */
export async function listGoalPlansForRead(
	repo: RepoClient,
	opts: { includeArchived?: boolean; limit?: number } = {}
): Promise<{ data: GoalPlanReadRow[]; error: Error | null; missing: boolean }> {
	// 활성 계획을 먼저 따로 읽고, 남는 자리만 보관 계획(최신 수정순)으로 채운다.
	// 한 번에 '최신 5건'을 자르면 더 최근에 고친 보관 계획 5건이 활성 계획을 밀어낸다(G6 리뷰 L-2).
	const owner = requireOwnerId(repo);
	const limit = opts.limit ?? 5;
	const fail = (error: unknown) => {
		const missing = isMissingRelationError(error);
		return { data: [], error: missing ? null : (error as Error), missing };
	};
	const active = await withOwnerFilter(
		fromRepo(repo, 'goal_plans').select(READ_COLS).eq('status', 'active'),
		owner
	)
		.order('updated_at', { ascending: false })
		.limit(limit);
	if (active.error) return fail(active.error);
	const rows = (active.data ?? []) as GoalPlanReadRow[];
	if (opts.includeArchived && rows.length < limit) {
		const archived = await withOwnerFilter(
			fromRepo(repo, 'goal_plans').select(READ_COLS).eq('status', 'archived'),
			owner
		)
			.order('updated_at', { ascending: false })
			.limit(limit - rows.length);
		if (archived.error) return fail(archived.error);
		rows.push(...((archived.data ?? []) as GoalPlanReadRow[]));
	}
	return { data: rows, error: null, missing: false };
}

/** 점검 기록 전 확인용: 계획 하나의 상태·버전(없으면 null) */
export async function getGoalPlanHead(
	repo: RepoClient,
	id: string
): Promise<{
	data: { id: string; status: string; version: number; created_at: string } | null;
	error: Error | null;
	missing: boolean;
}> {
	let q = fromRepo(repo, 'goal_plans').select('id, status, version, created_at').eq('id', id);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.limit(1);
	if (error) {
		const missing = isMissingRelationError(error);
		return { data: null, error: missing ? null : (error as Error), missing };
	}
	const row = (
		(data ?? []) as Array<{ id: string; status: string; version: number; created_at: string }>
	)[0];
	return { data: row ?? null, error: null, missing: false };
}
