/**
 * G6 — goal_plan_checks(봇 점검 기록) 읽기·추가. 수정·삭제 함수 없음(DB도 추가만 허용).
 * - 쓰기는 MCP 봇 경로(service_role + x-mowa-bot-id)만: owner_id·source_bot_id는 서버가 찍는다(R-PERM-03).
 * - 표가 아직 없으면(마이그레이션 20261221090000 적용 전) missing=true → 도구는 '아직 준비 안 됨'으로 아무것도 쓰지 않는다.
 * - 계획 본문(goal_plans)은 바꾸지 않는다. positions·journal_entries는 읽지도 쓰지도 않는다.
 */
import type { RepoClient } from './client';
import { serverCreateStamps } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { isMissingRelationError } from './stockProfiles.repo';

export type GoalPlanCheckKind = 'daily' | 'thesis' | 'drop_compare';

export interface GoalPlanCheckRow {
	id: number;
	plan_id: string;
	plan_version: number;
	as_of: string;
	kind: GoalPlanCheckKind;
	result: Record<string, unknown>;
	note: string | null;
	client_ref: string;
	source_bot_id: string | null;
	created_at: string;
}
export interface GoalPlanCheckWrite {
	plan_id: string;
	plan_version: number;
	as_of: string;
	kind: GoalPlanCheckKind;
	result: Record<string, unknown>;
	note: string | null;
	client_ref: string;
}

const COLS =
	'id, plan_id, plan_version, as_of, kind, result, note, client_ref, source_bot_id, created_at';
type Res<T> = Promise<{ data: T; error: Error | null; missing: boolean }>;
const wrap = <T>(data: T, error: unknown): { data: T; error: Error | null; missing: boolean } => {
	const missing = isMissingRelationError(error);
	return { data, error: missing ? null : ((error as Error | null) ?? null), missing };
};

/** 계획마다 최근 perPlan건(as_of·id 내림차순) */
export async function listRecentGoalPlanChecks(
	repo: RepoClient,
	planIds: readonly string[],
	perPlan: number
): Res<GoalPlanCheckRow[]> {
	if (planIds.length === 0 || perPlan <= 0) return { data: [], error: null, missing: false };
	// 계획마다 따로 묻는다(한 계획의 기록이 많아도 다른 계획 몫을 밀어내지 않게). 계획은 많아야 5개
	const owner = requireOwnerId(repo);
	const replies = await Promise.all(
		planIds.map((id) =>
			withOwnerFilter(fromRepo(repo, 'goal_plan_checks').select(COLS).eq('plan_id', id), owner)
				.order('as_of', { ascending: false })
				.order('id', { ascending: false })
				.limit(perPlan)
		)
	);
	const rows: GoalPlanCheckRow[] = [];
	for (const { data, error } of replies) {
		if (error) return wrap([] as GoalPlanCheckRow[], error);
		rows.push(...((data ?? []) as GoalPlanCheckRow[]));
	}
	return { data: rows, error: null, missing: false };
}

/** 멱등 키로 이미 남긴 기록(없으면 null) */
export async function getGoalPlanCheckByRef(
	repo: RepoClient,
	clientRef: string
): Res<GoalPlanCheckRow | null> {
	let q = fromRepo(repo, 'goal_plan_checks').select(COLS).eq('client_ref', clientRef);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.limit(1);
	if (error) return wrap(null, error);
	return { data: ((data ?? []) as GoalPlanCheckRow[])[0] ?? null, error: null, missing: false };
}

/** 기록 1건 추가. owner_id·source_bot_id는 서버가 찍는다 */
export async function insertGoalPlanCheck(
	repo: RepoClient,
	row: GoalPlanCheckWrite
): Res<{ id: number } | null> {
	const stamps = serverCreateStamps(repo.actor);
	const { data, error } = await fromRepo(repo, 'goal_plan_checks')
		.insert({ ...row, ...stamps })
		.select('id')
		.single();
	if (error) return wrap(null, error);
	return { data: (data as { id: number } | null) ?? null, error: null, missing: false };
}

/** G10 화면 논지 점검 결과(서버가 만든 모양만) */
export interface ThesisCheckWrite {
	plan_id: string;
	plan_version: number;
	as_of: string;
	result: Record<string, unknown>;
	note: string | null;
	client_ref: string;
}

/**
 * G10 화면(사용자 세션)이 자기 계획에 논지 점검 1건을 넣는다. kind는 'thesis' 고정, source_bot_id는 보내지 않는다
 * (사용자에게 그 칸 권한이 없다 — 마이그레이션 20261222090000). 권한이 아직 없으면(42501) notReady.
 * 23505(같은 client_ref = 같은 제출 재전송)는 이미 남은 행을 돌려준다.
 */
export type ThesisInsertResult =
	| { id: number; created: true }
	| { id: number; created: false; row: GoalPlanCheckRow };

export async function insertThesisCheck(
	repo: RepoClient,
	row: ThesisCheckWrite
): Promise<{
	data: ThesisInsertResult | null;
	error: Error | null;
	missing: boolean;
	notReady: boolean;
}> {
	const { data, error } = await fromRepo(repo, 'goal_plan_checks')
		.insert({ ...row, kind: 'thesis' })
		.select('id')
		.single();
	if (!error)
		return {
			data: { id: (data as { id: number }).id, created: true },
			error: null,
			missing: false,
			notReady: false
		};
	if (isMissingRelationError(error))
		return { data: null, error: null, missing: true, notReady: false };
	const code = (error as { code?: string }).code;
	if (code === '42501') return { data: null, error: null, missing: false, notReady: true };
	if (code === '23505') {
		const again = await getGoalPlanCheckByRef(repo, row.client_ref);
		if (again.data && again.data.kind === 'thesis' && again.data.plan_id === row.plan_id)
			return {
				data: { id: again.data.id, created: false, row: again.data },
				error: null,
				missing: false,
				notReady: false
			};
	}
	return { data: null, error: error as Error, missing: false, notReady: false };
}

/** G10 화면: 한 계획의 최근 논지 점검(as_of·id 내림차순) */
export async function listThesisChecks(
	repo: RepoClient,
	planId: string,
	limit: number
): Res<GoalPlanCheckRow[]> {
	const { data, error } = await withOwnerFilter(
		fromRepo(repo, 'goal_plan_checks').select(COLS).eq('plan_id', planId).eq('kind', 'thesis'),
		requireOwnerId(repo)
	)
		.order('as_of', { ascending: false })
		.order('id', { ascending: false })
		.limit(limit);
	if (error) return wrap([] as GoalPlanCheckRow[], error);
	return { data: (data ?? []) as GoalPlanCheckRow[], error: null, missing: false };
}

export interface GoalPlanCheckStat {
	planId: string;
	latestCheckAt: string | null;
	count: number;
}

/** §35 목록 카드용: 목표별 최근 점검일(as_of)과 전체 점검 건수(모든 kind) */
export async function listGoalPlanCheckStats(
	repo: RepoClient,
	planIds: readonly string[]
): Res<GoalPlanCheckStat[]> {
	if (planIds.length === 0) return { data: [], error: null, missing: false };
	const owner = requireOwnerId(repo);
	const replies = await Promise.all(
		planIds.map((id) =>
			withOwnerFilter(
				fromRepo(repo, 'goal_plan_checks').select('as_of', { count: 'exact' }).eq('plan_id', id),
				owner
			)
				.order('as_of', { ascending: false })
				.order('id', { ascending: false })
				.limit(1)
		)
	);
	const stats: GoalPlanCheckStat[] = [];
	for (let i = 0; i < replies.length; i++) {
		const { data, count, error } = replies[i];
		if (error) return wrap([] as GoalPlanCheckStat[], error);
		const row = ((data ?? []) as Array<{ as_of?: string }>)[0];
		stats.push({
			planId: planIds[i],
			latestCheckAt: row?.as_of ?? null,
			count: typeof count === 'number' ? count : row ? 1 : 0
		});
	}
	return { data: stats, error: null, missing: false };
}

/** §35 상세 쌓인 기록: 특정 목표의 전체 점검 기록(daily·thesis·drop_compare, 최신순) + 총 건수 */
export async function listGoalPlanChecksForPlan(
	repo: RepoClient,
	planId: string,
	limit: number,
	offset = 0
): Promise<{ data: GoalPlanCheckRow[]; total: number; error: Error | null; missing: boolean }> {
	const safeLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
	const safeOffset = Math.max(0, Math.trunc(offset));
	const { data, count, error } = await withOwnerFilter(
		fromRepo(repo, 'goal_plan_checks').select(COLS, { count: 'exact' }).eq('plan_id', planId),
		requireOwnerId(repo)
	)
		.order('as_of', { ascending: false })
		.order('id', { ascending: false })
		.range(safeOffset, safeOffset + safeLimit - 1);
	if (error) {
		const w = wrap([] as GoalPlanCheckRow[], error);
		return { ...w, total: 0 };
	}
	const rows = (data ?? []) as GoalPlanCheckRow[];
	return {
		data: rows,
		total: typeof count === 'number' ? count : safeOffset + rows.length,
		error: null,
		missing: false
	};
}
