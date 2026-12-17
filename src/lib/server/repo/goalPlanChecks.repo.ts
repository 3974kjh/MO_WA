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
