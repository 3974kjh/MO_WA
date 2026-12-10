import {
	listConfirmedPrincipleChecks,
	listPrincipleCheckRows,
	PRINCIPLE_STATS_CAP,
	type RepoClient
} from '$lib/server/repo';
import {
	countBreaks,
	countChecks,
	PRINCIPLE_CLAUSE_IDS,
	type CheckCounts
} from '$lib/journal/review';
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

/** B11 MCP get_principle_stats 결과(봇이 읽는 모양, 영문 키) */
export type PrincipleCheckStats = {
	/** 마이그레이션 전이면 false(그때 나머지는 0) */
	available: boolean;
	from: string | null;
	to: string | null;
	/** 센 복기 수: 확정 / 초안(확정 전) */
	reviews: { confirmed: number; draft: number };
	/** 상한(cap건)에 닿아 오래된 복기 일부를 세지 않았는지. 그때 oldest_counted 이전은 빠졌다 */
	truncated: boolean;
	cap: number;
	oldest_counted: string | null;
	clauses: Array<{
		id: string;
		section: number;
		title: string;
		confirmed: CheckCounts;
		draft: CheckCounts;
		total: CheckCounts;
	}>;
};

/**
 * B11: 기간(entry_date, 양끝 포함, 선택) 안의 확정·초안 복기에서 조항별 kept/broken/na 수. 읽기만, 소유자 범위.
 * 원칙 화면의 loadPrincipleStats와 같은 원천(journal_entries.principle_checks)·같은 조항 목록·같은 상한을 쓴다.
 * 오류는 던진다(MCP 도구가 DB 오류로 바꾼다). 마이그레이션 전이면 available:false.
 */
export async function loadPrincipleCheckStats(
	repo: RepoClient,
	range: { from?: string; to?: string } = {}
): Promise<PrincipleCheckStats> {
	const r = await listPrincipleCheckRows(repo, range);
	if (r.error) throw r.error;
	const confirmed = r.data.filter((x) => !!x.reviewed_at);
	const draft = r.data.filter((x) => !x.reviewed_at);
	const c = countChecks(confirmed);
	const d = countChecks(draft);
	return {
		available: !r.missing,
		from: range.from ?? null,
		to: range.to ?? null,
		reviews: { confirmed: confirmed.length, draft: draft.length },
		truncated: r.truncated,
		cap: PRINCIPLE_STATS_CAP,
		oldest_counted: r.data.length ? r.data[r.data.length - 1]!.entry_date : null,
		clauses: PRINCIPLE_CLAUSE_IDS.map((id) => ({
			id,
			section: PRINCIPLE_CLAUSES[id].section,
			title: PRINCIPLE_CLAUSES[id].title,
			confirmed: c[id],
			draft: d[id],
			total: {
				kept: c[id].kept + d[id].kept,
				broken: c[id].broken + d[id].broken,
				na: c[id].na + d[id].na
			}
		}))
	};
}
