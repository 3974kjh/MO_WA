/**
 * 매수 기준(re_criteria, R2): app_settings 한 행(key = re_criteria)을 읽고 쓴다.
 * 화면(사용자 세션, RLS)과 MCP(서비스 키 + 소유자 조건)가 같은 함수를 쓴다.
 * 저장은 '읽은 시각(updated_at)이 그대로일 때만' 바뀐다(낙관적 잠금) — 화면 저장과 봇 저장이 서로 덮어쓰지 않게.
 * 이 표는 owner 조건이 repo 에서 강제되고, 새 열·마이그레이션은 필요 없다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import {
	CRITERIA_KEY,
	readStored,
	sameCriteria,
	type Criteria,
	type StoredCriteria
} from '$lib/realestate/criteria';

export interface ReCriteriaRow {
	/** 저장된 값을 읽어 검증한 것. 값이 깨져 있으면 null(기본값 취급) */
	criteria: Criteria | null;
	updatedBy: string | null;
	/** DB 가 준 그대로의 시각(낙관적 잠금 비교용) */
	updatedAt: string;
}

type Err = Error | null;

/** 저장된 기준 한 행. 없으면 data=null */
export async function getReCriteria(
	repo: RepoClient
): Promise<{ data: ReCriteriaRow | null; error: Err }> {
	let q = fromRepo(repo, 'app_settings')
		.select('value, updated_at')
		.eq('key', CRITERIA_KEY)
		.limit(1);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	if (error) return { data: null, error: error as Error };
	if (!data) return { data: null, error: null };
	const row = data as { value: unknown; updated_at: string };
	const s = readStored(row.value);
	return {
		data: {
			criteria: s?.criteria ?? null,
			updatedBy: s?.updatedBy ?? null,
			updatedAt: row.updated_at
		},
		error: null
	};
}

export type SaveCriteriaResult =
	| { status: 'saved' | 'unchanged'; updatedAt: string; error: null }
	| { status: 'conflict'; updatedAt: string | null; error: null }
	| { status: 'error'; updatedAt: null; error: Error };

const sameInstant = (a: string, b: string): boolean => {
	const x = Date.parse(a);
	const y = Date.parse(b);
	return Number.isFinite(x) && Number.isFinite(y) && x === y;
};

/** expectedUpdatedAt: 보는 쪽이 마지막으로 읽은 시각. 아직 저장된 적 없는 걸 봤으면 null */
export async function checkReCriteriaExpectation(
	repo: RepoClient,
	expectedUpdatedAt: string | null
): Promise<{ cur: ReCriteriaRow | null; conflict: boolean; error: Err }> {
	const r = await getReCriteria(repo);
	if (r.error) return { cur: null, conflict: false, error: r.error };
	const cur = r.data;
	const conflict = cur
		? expectedUpdatedAt === null || !sameInstant(cur.updatedAt, expectedUpdatedAt)
		: expectedUpdatedAt !== null;
	return { cur, conflict, error: null };
}

export async function saveReCriteria(
	repo: RepoClient,
	input: { criteria: Criteria; updatedBy: string; expectedUpdatedAt: string | null }
): Promise<SaveCriteriaResult> {
	const chk = await checkReCriteriaExpectation(repo, input.expectedUpdatedAt);
	if (chk.error) return { status: 'error', updatedAt: null, error: chk.error };
	if (chk.conflict)
		return { status: 'conflict', updatedAt: chk.cur?.updatedAt ?? null, error: null };
	const cur = chk.cur;
	if (cur?.criteria && sameCriteria(cur.criteria, input.criteria))
		return { status: 'unchanged', updatedAt: cur.updatedAt, error: null };
	const value: StoredCriteria = { ...input.criteria, updated_by: input.updatedBy };
	if (cur) {
		// 읽은 시각이 그대로일 때만 바꾼다. 그 사이 누가 바꿨다면 0행 → 충돌
		let q = fromRepo(repo, 'app_settings')
			.update({ value: value as never })
			.eq('key', CRITERIA_KEY)
			.eq('updated_at', cur.updatedAt);
		q = withOwnerFilter(q, requireOwnerId(repo));
		const { data, error } = await q.select('updated_at');
		if (error) return { status: 'error', updatedAt: null, error: error as Error };
		const rows = (data ?? []) as Array<{ updated_at: string }>;
		if (rows.length === 0) return { status: 'conflict', updatedAt: null, error: null };
		return { status: 'saved', updatedAt: rows[0]!.updated_at, error: null };
	}
	const { data, error } = await fromRepo(repo, 'app_settings')
		.insert({ key: CRITERIA_KEY, value: value as never } as never)
		.select('updated_at');
	if (error) {
		// 그 사이 다른 쪽이 첫 저장을 했다(PK 충돌)
		if ((error as { code?: string }).code === '23505')
			return { status: 'conflict', updatedAt: null, error: null };
		return { status: 'error', updatedAt: null, error: error as Error };
	}
	const rows = (data ?? []) as Array<{ updated_at: string }>;
	return {
		status: 'saved',
		updatedAt: rows[0]?.updated_at ?? new Date().toISOString(),
		error: null
	};
}
