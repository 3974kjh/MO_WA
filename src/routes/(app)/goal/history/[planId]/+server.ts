/**
 * §35 GET /goal/history/<planId> — 선택한 목표 1건의 점검 기록(goal_plan_checks, 모든 kind)과
 * 저장·변경 이력(goal_plan_revisions)을 최신순으로 돌려준다.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	forUser,
	getGoalPlanHead,
	listGoalPlanChecksForPlan,
	listGoalPlanRevisions,
	listThesisChecks
} from '$lib/server/repo';
import {
	extractCheckSummary,
	formatCheckKind,
	formatKstDateTime,
	summarizeRevisionDiff,
	type GoalCheckHistoryItem,
	type GoalHistoryPayload,
	type GoalRevisionHistoryItem
} from '$lib/goal/history';
import { thesisItemFrom } from '$lib/goal/thesis';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseIntParam(raw: string | null, fallback: number, min: number, max: number): number {
	if (!raw) return fallback;
	const n = Number(raw);
	if (!Number.isInteger(n)) return fallback;
	return Math.max(min, Math.min(max, n));
}

export const GET: RequestHandler = async ({ locals, params, url }) => {
	if (!locals.user) {
		return json({ message: '로그인이 필요해요.' }, { status: 401 });
	}
	const planId = params.planId;
	if (!planId || !UUID_RE.test(planId)) {
		return json({ message: '목표 식별자가 올바르지 않아요.' }, { status: 400 });
	}

	const checksLimit = parseIntParam(url.searchParams.get('checksLimit'), 20, 1, 50);
	const checksOffset = parseIntParam(url.searchParams.get('checksOffset'), 0, 0, 5000);
	const revisionsLimit = parseIntParam(url.searchParams.get('revisionsLimit'), 20, 1, 50);
	const revisionsOffset = parseIntParam(url.searchParams.get('revisionsOffset'), 0, 0, 5000);

	const repo = forUser(locals.supabase, locals.user.id);
	const head = await getGoalPlanHead(repo, planId);
	if (head.missing) {
		const payload: GoalHistoryPayload = {
			status: 'unavailable',
			planId,
			checks: { items: [], total: 0, hasMore: false },
			revisions: { items: [], total: 0, hasMore: false },
			thesisItems: []
		};
		return json(payload);
	}
	if (head.error) {
		return json({ message: '기록을 불러오지 못했어요.' }, { status: 500 });
	}
	if (!head.data || head.data.status === 'archived') {
		return json({ message: '그 목표를 찾을 수 없어요.' }, { status: 404 });
	}

	const [checksRes, revsRes, thesisRes] = await Promise.all([
		listGoalPlanChecksForPlan(repo, planId, checksLimit, checksOffset),
		listGoalPlanRevisions(repo, planId, revisionsLimit + 1, revisionsOffset),
		listThesisChecks(repo, planId, 4)
	]);

	if (checksRes.missing && revsRes.missing) {
		const payload: GoalHistoryPayload = {
			status: 'unavailable',
			planId,
			checks: { items: [], total: 0, hasMore: false },
			revisions: { items: [], total: 0, hasMore: false },
			thesisItems: []
		};
		return json(payload);
	}
	if (checksRes.error || revsRes.error) {
		return json({ message: '기록을 불러오지 못했어요.' }, { status: 500 });
	}

	const checkItems: GoalCheckHistoryItem[] = checksRes.data.map((r) => ({
		id: r.id,
		planVersion: r.plan_version,
		asOf: r.as_of,
		kind: r.kind,
		kindLabel: formatCheckKind(r.kind),
		sourceLabel: r.source_bot_id ? 'AI 점검' : '직접 점검',
		summary: extractCheckSummary(r.result, r.note),
		note: r.note && r.note.trim() ? r.note.trim() : null,
		createdAtKst: formatKstDateTime(r.created_at),
		// 전체 보기용: 저장된 result 원본을 그대로 내려준다(목록에서는 요약만 보이므로 잘린 본문이 없게)
		result: r.result && typeof r.result === 'object' && !Array.isArray(r.result) ? r.result : {}
	}));

	const rawRevs = revsRes.data;
	const visibleRevs = rawRevs.slice(0, revisionsLimit);
	const revItems: GoalRevisionHistoryItem[] = visibleRevs.map((r, i) => {
		const prev = rawRevs[i + 1];
		const prevSnap = prev && prev.version === r.version - 1 ? prev.snapshot : null;
		return {
			id: r.id,
			version: r.version,
			createdAt: r.created_at,
			createdAtKst: formatKstDateTime(r.created_at),
			summary: summarizeRevisionDiff(r.version, r.snapshot, prevSnap),
			reason: r.reason && r.reason.trim() ? r.reason.trim() : null,
			hasJournalEntry: Boolean(r.journal_entry_id)
		};
	});

	const payload: GoalHistoryPayload = {
		status: 'ready',
		planId,
		checks: {
			items: checkItems,
			total: checksRes.total,
			hasMore: checksOffset + checkItems.length < checksRes.total
		},
		revisions: {
			items: revItems,
			total: revsRes.total,
			hasMore: revisionsOffset + revItems.length < revsRes.total
		},
		thesisItems: !thesisRes.missing && !thesisRes.error ? thesisRes.data.map(thesisItemFrom) : []
	};
	return json(payload);
};
