/**
 * G5 — goal_plans(목표 전략 계획) 읽기·저장. 화면(사용자 세션, RLS 자기 행)만 부른다. 삭제 함수 없음.
 * - 활성 계획은 사용자당 1개(DB 부분 고유 색인). 저장은 낙관적 버전: update ... where version = 읽은 버전 → 0행이면 conflict(409).
 * - version·created_at·updated_at은 DB 트리거가 정한다(앱 값 무시). 저장마다 goal_plan_revisions 스냅샷도 트리거가 남긴다.
 * - 표가 아직 없으면(마이그레이션 20261220090000 적용 전) missing=true → 화면은 '계획 저장 준비 중'.
 * - positions·journal_entries는 읽지도 쓰지도 않는다.
 */
import {
	GOAL_STATUS_ORDER,
	normalizePlanStatus,
	type GoalPlanStatus,
	type PlanColumns
} from '$lib/goal/savedPlan';
import type { RepoClient } from './client';
import { fromRepo, rpcFromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { isMissingRelationError } from './stockProfiles.repo';

export interface GoalPlanRow {
	id: string;
	title: string;
	status: string;
	version: number;
	ai_reviewed_version?: number | null;
	updated_at: string;
	locked_until: string | null;
	instruments: unknown;
	cost_profile: unknown;
	rules: unknown;
	assumptions: unknown;
}

const COLS =
	'id, title, status, version, updated_at, locked_until, instruments, cost_profile, rules, assumptions';
const COLS_V2 =
	'id, title, status, version, ai_reviewed_version, updated_at, locked_until, instruments, cost_profile, rules, assumptions';

function sortGoalRows<T extends { status: string; updated_at: string }>(rows: T[]): T[] {
	return [...rows].sort((a, b) => {
		const oa = GOAL_STATUS_ORDER[normalizePlanStatus(a.status)];
		const ob = GOAL_STATUS_ORDER[normalizePlanStatus(b.status)];
		if (oa !== ob) return oa - ob;
		return b.updated_at.localeCompare(a.updated_at);
	});
}

/** G14b: 사용자의 보관 제외 목표 카드 전체(추적중 → 점검 완료 → 점검 대기중 → 비활성화 순) */
export async function listGoalPlansForPage(
	repo: RepoClient
): Promise<{ data: GoalPlanRow[]; error: Error | null; missing: boolean }> {
	const owner = requireOwnerId(repo);
	const query = async (cols: string) =>
		withOwnerFilter(fromRepo(repo, 'goal_plans').select(cols).neq('status', 'archived'), owner)
			.order('updated_at', { ascending: false })
			.limit(50);
	let { data, error } = await query(COLS_V2);
	if (error && isMissingColumnError(error)) {
		({ data, error } = await query(COLS));
	}
	if (error) {
		const missing = isMissingRelationError(error);
		return { data: [], error: missing ? null : (error as Error), missing };
	}
	return {
		data: sortGoalRows((data ?? []) as unknown as GoalPlanRow[]),
		error: null,
		missing: false
	};
}

/** 지금 대표 계획 하나(추적중 우선, 없으면 null) */
export async function getActiveGoalPlan(
	repo: RepoClient
): Promise<{ data: GoalPlanRow | null; error: Error | null; missing: boolean }> {
	const res = await listGoalPlansForPage(repo);
	if (res.missing || res.error) return { data: null, error: res.error, missing: res.missing };
	return { data: res.data[0] ?? null, error: null, missing: false };
}

export type SetGoalPlanStatusResult =
	| {
			status: 'updated';
			id: string;
			planStatus: GoalPlanStatus;
			version: number;
			aiReviewedVersion: number | null;
			updatedAt: string;
	  }
	| { status: 'not_found' }
	| { status: 'invalid_transition'; message: string }
	| { status: 'not_ready' }
	| { status: 'error'; error: Error };

/** G14b: 목표 카드 상태 전환(tracking은 원자 RPC, 나머지는 소유자 범위 update) */
export async function setGoalPlanStatus(
	repo: RepoClient,
	input: { id: string; targetStatus: 'inactive' | 'pending_review' | 'reviewed' | 'tracking' }
): Promise<SetGoalPlanStatusResult> {
	const owner = requireOwnerId(repo);
	if (input.targetStatus === 'tracking') {
		const { data, error } = (await rpcFromRepo(repo, 'activate_goal_plan_tracking', {
			p_plan_id: input.id
		})) as { data: unknown; error: unknown };
		if (error) {
			const e = error as { code?: string; message?: string };
			if (e.code === 'PGRST202' || e.code === '42883') return { status: 'not_ready' };
			if (e.code === 'P0002') return { status: 'not_found' };
			if (e.code === '22023')
				return {
					status: 'invalid_transition',
					message: 'AI 점검이 완료된 목표만 추적중으로 전환할 수 있어요.'
				};
			return { status: 'error', error: error as Error };
		}
		const row = (Array.isArray(data) ? data[0] : data) as
			| {
					id: string;
					status: string;
					version: number;
					ai_reviewed_version: number | null;
					updated_at: string;
			  }
			| undefined;
		if (!row) return { status: 'not_found' };
		return {
			status: 'updated',
			id: row.id,
			planStatus: normalizePlanStatus(row.status),
			version: row.version,
			aiReviewedVersion: row.ai_reviewed_version ?? null,
			updatedAt: row.updated_at
		};
	}

	let q = fromRepo(repo, 'goal_plans')
		.update({ status: input.targetStatus } as never)
		.eq('id', input.id)
		.neq('status', 'archived');
	q = withOwnerFilter(q, owner);
	const { data, error } = await q.select('id, status, version, ai_reviewed_version, updated_at');
	if (error && isMissingColumnError(error)) {
		return { status: 'not_ready' };
	}
	if (error) {
		const e = error as { code?: string; message?: string };
		if (e.code === '23514' || isMissingRelationError(error)) return { status: 'not_ready' };
		if (e.code === '22023')
			return {
				status: 'invalid_transition',
				message: '현재 상태에서는 요청한 상태로 바꿀 수 없어요.'
			};
		return { status: 'error', error: error as Error };
	}
	const row = (
		(data ?? []) as Array<{
			id: string;
			status: string;
			version: number;
			ai_reviewed_version?: number | null;
			updated_at: string;
		}>
	)[0];
	if (!row) return { status: 'not_found' };
	return {
		status: 'updated',
		id: row.id,
		planStatus: normalizePlanStatus(row.status),
		version: row.version,
		aiReviewedVersion: row.ai_reviewed_version ?? null,
		updatedAt: row.updated_at
	};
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
		const updatePayload = { ...payload };
		// 내용 수정 시 기존 상태(pending_review/reviewed/tracking/inactive)를 덮어쓰지 않는다
		delete updatePayload.status;
		let q = fromRepo(repo, 'goal_plans')
			.update(updatePayload as never)
			.eq('id', input.id)
			.eq('version', input.expectedVersion)
			.neq('status', 'archived');
		q = withOwnerFilter(q, owner);
		return q.select('id, version, updated_at, locked_until');
	};
	let { data, error } = await run({ ...input.columns, ...changeCols });
	// G14b 마이그레이션 적용 전 DB(status check가 active만 허용)에 대한 안전한 폴백
	if (error && input.id === null && (error as { code?: string }).code === '23514') {
		({ data, error } = await run({ ...input.columns, status: 'active', ...changeCols }));
	}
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
	const readColsV2 = READ_COLS.replace('version,', 'version, ai_reviewed_version,');
	const loadNonArchived = async (cols: string) =>
		withOwnerFilter(fromRepo(repo, 'goal_plans').select(cols).neq('status', 'archived'), owner)
			.order('updated_at', { ascending: false })
			.limit(limit);
	let active = await loadNonArchived(readColsV2);
	if (active.error && isMissingColumnError(active.error)) {
		active = await loadNonArchived(READ_COLS);
	}
	if (active.error) return fail(active.error);
	const rows = sortGoalRows((active.data ?? []) as unknown as GoalPlanReadRow[]);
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
	data: {
		id: string;
		status: string;
		version: number;
		ai_reviewed_version?: number | null;
		created_at: string;
	} | null;
	error: Error | null;
	missing: boolean;
}> {
	const owner = requireOwnerId(repo);
	const run = async (cols: string) =>
		withOwnerFilter(fromRepo(repo, 'goal_plans').select(cols).eq('id', id), owner).limit(1);
	let { data, error } = await run('id, status, version, ai_reviewed_version, created_at');
	if (error && isMissingColumnError(error)) {
		({ data, error } = await run('id, status, version, created_at'));
	}
	if (error) {
		const missing = isMissingRelationError(error);
		return { data: null, error: missing ? null : (error as Error), missing };
	}
	const row = (
		(data ?? []) as unknown as Array<{
			id: string;
			status: string;
			version: number;
			ai_reviewed_version?: number | null;
			created_at: string;
		}>
	)[0];
	return { data: row ?? null, error: null, missing: false };
}

export interface GoalPlanRevisionRow {
	id: number;
	plan_id: string;
	version: number;
	snapshot: Record<string, unknown>;
	reason: string | null;
	journal_entry_id: string | null;
	created_at: string;
}

/** §35 상세 쌓인 기록: 특정 목표의 저장·변경 이력(최신 버전순) + 총 건수 */
export async function listGoalPlanRevisions(
	repo: RepoClient,
	planId: string,
	limit: number,
	offset = 0
): Promise<{ data: GoalPlanRevisionRow[]; total: number; error: Error | null; missing: boolean }> {
	const safeLimit = Math.max(1, Math.min(51, Math.trunc(limit)));
	const safeOffset = Math.max(0, Math.trunc(offset));
	const { data, count, error } = await withOwnerFilter(
		fromRepo(repo, 'goal_plan_revisions')
			.select('id, plan_id, version, snapshot, reason, journal_entry_id, created_at', {
				count: 'exact'
			})
			.eq('plan_id', planId),
		requireOwnerId(repo)
	)
		.order('version', { ascending: false })
		.range(safeOffset, safeOffset + safeLimit - 1);
	if (error) {
		const missing = isMissingRelationError(error);
		return { data: [], total: 0, error: missing ? null : (error as Error), missing };
	}
	const rows = (data ?? []) as GoalPlanRevisionRow[];
	return {
		data: rows,
		total: typeof count === 'number' ? count : safeOffset + rows.length,
		error: null,
		missing: false
	};
}
