/**
 * re-deal-type: 전세 기준 읽기 — app_settings(key = re_jeonse_criteria) 한 행. 없으면 null(= 기본값: 서울, 4억 이하).
 * 매수 기준(re_criteria) 행은 읽지도 쓰지도 않는다.
 */
import {
	JEONSE_CRITERIA_KEY,
	readJeonseCriteria,
	type JeonseCriteria
} from '$lib/realestate/jeonseCriteria';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

export async function getReJeonseCriteria(
	repo: RepoClient
): Promise<{ data: JeonseCriteria | null; error: Error | null }> {
	let q = fromRepo(repo, 'app_settings').select('value').eq('key', JEONSE_CRITERIA_KEY).limit(1);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	if (error) return { data: null, error: error as Error };
	if (!data) return { data: null, error: null };
	return { data: readJeonseCriteria((data as { value: unknown }).value), error: null };
}
