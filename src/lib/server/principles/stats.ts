import { listConfirmedPrincipleChecks, type RepoClient } from '$lib/server/repo';
import { countBreaks, PRINCIPLE_CLAUSE_IDS } from '$lib/journal/review';
import { PRINCIPLE_CLAUSES } from '$lib/principles/clauses';
import type { PrincipleStats } from '$lib/principles/types';

/** B7: 원칙 화면의 '최근 어김' 집계 기간 */
export const STATS_DAYS = 90;

/**
 * B7: 확정된 복기(reviewed_at 있음)에서 조항별 '어김' 수. 실패·마이그레이션 전이면 null(카드 숨김, 화면 오류 아님).
 * 확정 복기가 하나도 없으면 null — 빈 카드를 보이지 않는다.
 */
export async function loadPrincipleStats(
	repo: RepoClient,
	now = Date.now()
): Promise<PrincipleStats | null> {
	const since = new Date(now + 9 * 3_600_000 - STATS_DAYS * 86_400_000).toISOString().slice(0, 10);
	try {
		const r = await listConfirmedPrincipleChecks(repo, since);
		if (r.missing || r.error || r.data.length === 0) return null;
		const n = countBreaks(r.data);
		return {
			since,
			reviewed: r.data.length,
			truncated: r.truncated,
			rows: PRINCIPLE_CLAUSE_IDS.map((id) => ({
				id,
				section: PRINCIPLE_CLAUSES[id].section,
				title: PRINCIPLE_CLAUSES[id].title,
				broken: n[id]
			}))
		};
	} catch {
		return null;
	}
}
