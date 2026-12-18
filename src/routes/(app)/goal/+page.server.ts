import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	forUser,
	listPositionCards,
	listReturnSeries,
	listReturnSeriesKeys,
	loadDashboardValuation,
	getGoalPlanHead,
	insertThesisCheck,
	listGoalPlanCheckStats,
	listGoalPlansForPage,
	listRecentGoalPlanChecks,
	listThesisChecks,
	saveGoalPlan,
	setGoalPlanStatus
} from '$lib/server/repo';
import { ACTION_FAILED_MESSAGE } from '$lib/server/web/actionErrors';
import { lastResultSchema, parseDraft } from '$lib/server/goal/planSchema';
import { rowToSaved } from '$lib/server/goal/planRow';
import { checkPlanDraft, type SavedPlan, type SavedPlanState } from '$lib/goal/savedPlan';
import { toGoalSeries } from '$lib/server/goal/goalSeries';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { GOAL_TITLE } from '$lib/components/goal/copy';
import type { HoldingChoice } from '$lib/goal/view';
import type { GoalSeriesState } from '$lib/goal/sim/plan';
import { BENCHMARK_SERIES_KEYS, FX_SERIES_KEY, seriesKeyForHolding } from '$lib/goal/returnSeries';
import { kstDateOf } from '$lib/goal/math';
import { decidePlanSave, kstToday } from '$lib/goal/lock';
import { checkThesis, THESIS_QUESTIONS, thesisItemFrom, type ThesisState } from '$lib/goal/thesis';

/**
 * G8: 과거 시계열은 표가 있고 행이 있을 때만 값(levels)까지 넘긴다 — 확률·경로 계산은 브라우저 웹 워커가 한다(Workers CPU 10ms).
 * 표가 없거나(마이그레이션 전)·못 읽으면 'unavailable', 행이 없으면 'empty' → 화면은 '과거 데이터 준비 중' 그대로(오류 없음).
 * 값은 환율 + 기준 지수만 싣고, 보유 종목은 키만 알린다(고를 때 /goal/series/[key]). hold는 오늘(KST)로 다시 계산(저장값을 믿지 않는다).
 */
export type { GoalSeriesState };

/**
 * 목표 전략 `/goal` (G4). 읽기만 한다 — 보유 종목(이름·통화·평가금액)을 '시작 금액 채움 제안'과 대상 종목 선택에 쓴다.
 * 평가금액은 홈·포트폴리오와 같은 valuation(최신가 × 수량, 달러는 오늘 환율). 가격이나 환율이 없으면 null(합계에서 뺀다).
 * 계산(필요 수익률·경로·전략 비교)은 모두 브라우저에서 한다(Workers CPU 10ms).
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const repo = forUser(locals.supabase, user.id);

	const cards = await listPositionCards(repo);
	let holdings: HoldingChoice[] = [];
	let holdingsError: string | null = publicListError(
		'goal.positions',
		cards.error,
		INFO_LOAD_ERROR
	);
	if (!cards.error) {
		const held = cards.data.filter((p) => p.status === 'holding' && p.qty != null && p.qty > 0);
		const valuation = await loadDashboardValuation(repo, cards.data);
		holdingsError = publicListError('goal.valuation', valuation.error, INFO_LOAD_ERROR);
		const valueById = new Map((valuation.data?.positions ?? []).map((v) => [v.id, v.valueKrw]));
		holdings = held.map((p) => ({
			id: p.id,
			name: p.label?.name?.trim() || p.label?.ticker?.trim() || '이름 없는 종목',
			ticker: p.label?.ticker?.trim() || null,
			currency: p.currency,
			valueKrw: valueById.get(p.id) ?? null
		}));
	}

	// 값(levels)은 기준 지수·환율만 싣는다. 보유 종목은 '표에 있는 키'만 알리고, 고를 때 GET /goal/series/[key]로 받는다(G8 L-3).
	const holdingKeys = [
		...new Set(holdings.map((h) => seriesKeyForHolding(h)).filter((k): k is string => k !== null))
	].filter((k) => k !== FX_SERIES_KEY && !(BENCHMARK_SERIES_KEYS as readonly string[]).includes(k));
	const returnSeries = await loadGoalSeries(
		repo,
		[FX_SERIES_KEY, ...BENCHMARK_SERIES_KEYS],
		holdingKeys
	);

	const plans = await loadSavedPlans(repo);
	const requestedId = url?.searchParams?.get('id') ?? null;
	const thesisTarget = requestedId
		? (plans.list.find((p) => p.id === requestedId) ?? null)
		: plans.state.status === 'ready'
			? plans.state.plan
			: null;
	const thesis = await loadThesis(
		repo,
		plans.state.status === 'unavailable'
			? { status: 'unavailable' }
			: thesisTarget
				? { status: 'ready', plan: thesisTarget }
				: { status: 'none' }
	);

	return {
		title: GOAL_TITLE,
		holdings,
		holdingsError,
		returnSeries,
		savedPlan: plans.state,
		savedPlans: plans.list,
		planError: plans.error,
		thesis,
		// 잠금 판정·표시 기준일(서버 시계, KST) — 화면 시계를 믿지 않는다
		today: kstToday(Date.now())
	};
};

/**
 * G5: 활성 계획 하나. 표가 없으면(마이그레이션 전) 'unavailable'로 조용히 → 계산 화면은 그대로, 저장만 '준비 중'.
 * 못 읽으면 'unavailable' + 안내 한 줄(저장 버튼을 막아 남의 버전을 덮지 않게).
 */
async function loadSavedPlans(
	repo: ReturnType<typeof forUser>
): Promise<{ state: SavedPlanState; list: SavedPlan[]; error: string | null }> {
	try {
		const r = await listGoalPlansForPage(repo);
		if (r.missing) return { state: { status: 'unavailable' }, list: [], error: null };
		if (r.error)
			return {
				state: { status: 'unavailable' },
				list: [],
				error: publicListError('goal.plans', r.error, INFO_LOAD_ERROR)
			};
		if (r.data.length === 0) return { state: { status: 'none' }, list: [], error: null };
		const list = r.data.map(rowToSaved);
		try {
			const ids = list.map((p) => p.id);
			const stats =
				typeof listGoalPlanCheckStats === 'function'
					? await listGoalPlanCheckStats(repo, ids)
					: undefined;
			if (stats && !stats.missing && !stats.error) {
				const byId = new Map(stats.data.map((s) => [s.planId, s]));
				for (const p of list) {
					const st = byId.get(p.id);
					p.latestCheckAt = st?.latestCheckAt ?? null;
					p.checkCount = st ? st.count : null;
				}
			} else {
				const chk = await listRecentGoalPlanChecks(repo, ids, 1);
				if (chk && !chk.missing && !chk.error) {
					const latest = new Map<string, string>();
					for (const row of chk.data) {
						if (!latest.has(row.plan_id)) latest.set(row.plan_id, row.as_of);
					}
					for (const p of list) p.latestCheckAt = latest.get(p.id) ?? null;
				}
			}
		} catch {
			// optional latest check dates & counts
		}
		return { state: { status: 'ready', plan: list[0] }, list, error: null };
	} catch (e) {
		console.error('[goal.plans] load threw', e instanceof Error ? e.message : String(e));
		return { state: { status: 'unavailable' }, list: [], error: INFO_LOAD_ERROR };
	}
}

async function loadSavedPlan(
	repo: ReturnType<typeof forUser>
): Promise<{ state: SavedPlanState; error: string | null }> {
	const r = await loadSavedPlans(repo);
	return { state: r.state, error: r.error };
}

/** G10: 활성 계획의 최근 논지 점검 4건. 표·권한이 없거나 못 읽으면 unavailable(화면은 '준비 중', 오류 아님) */
async function loadThesis(
	repo: ReturnType<typeof forUser>,
	plan: SavedPlanState
): Promise<ThesisState> {
	if (plan.status === 'unavailable') return { status: 'unavailable' };
	if (plan.status === 'none') return { status: 'none' };
	try {
		const r = await listThesisChecks(repo, plan.plan.id, 4);
		if (r.missing) return { status: 'unavailable' };
		if (r.error) {
			publicListError('goal.thesis', r.error, INFO_LOAD_ERROR);
			return { status: 'unavailable' };
		}
		return { status: 'ready', planId: plan.plan.id, items: r.data.map(thesisItemFrom) };
	} catch (e) {
		console.error('[goal.thesis] load threw', e instanceof Error ? e.message : String(e));
		return { status: 'unavailable' };
	}
}

const PLAN_BODY_MAX = 65536;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN_NOT_READY = '계획 저장은 아직 준비 중이에요. 계산 결과는 그대로 볼 수 있어요.';
const CHANGE_NOT_READY =
	'변경 사유 기록이 아직 준비 중이라 이 변경은 저장할 수 없어요. 이름·계산 가정만 바꾼 저장은 돼요.';
const THESIS_NOT_READY = '논지 점검 기록은 아직 준비 중이에요.';
const THESIS_REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PLAN_CONFLICT =
	'다른 곳에서 계획이 먼저 바뀌었어요. 최신 계획을 불러왔어요. 확인한 뒤 다시 저장해 주세요.';

export const actions: Actions = {
	/**
	 * 계획 저장(G5). 본문 = JSON {draft, id, version, lastResult}. 같은 검사(checkPlanDraft)를 서버에서 다시 한다.
	 * 409면 최신 계획을 함께 돌려준다(화면이 내 입력을 덮지 않고 '최신으로 다시 채움'을 고를 수 있게 — R2 M-1).
	 */
	savePlan: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		const repo = forUser(locals.supabase, user.id);
		const fd = await request.formData();
		const raw = fd.get('plan');
		if (typeof raw !== 'string' || raw.length === 0 || raw.length > PLAN_BODY_MAX)
			return fail(400, { message: '저장할 계획을 읽지 못했어요.' });
		let body: Record<string, unknown>;
		try {
			const j: unknown = JSON.parse(raw);
			if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('shape');
			body = j as Record<string, unknown>;
		} catch {
			return fail(400, { message: '저장할 계획을 읽지 못했어요.' });
		}
		const draft = parseDraft(body.draft);
		const lr = lastResultSchema.safeParse(body.lastResult ?? {});
		const id = body.id ?? null;
		const version = body.version ?? null;
		const idOk = id === null || (typeof id === 'string' && UUID_RE.test(id));
		const verOk =
			(id === null && version === null) ||
			(id !== null && typeof version === 'number' && Number.isInteger(version) && version >= 1);
		if (!draft || !lr.success || !idOk || !verOk)
			return fail(400, { message: '저장할 계획을 읽지 못했어요.' });
		const reasonRaw = body.reason ?? null;
		if (reasonRaw !== null && (typeof reasonRaw !== 'string' || reasonRaw.length > 2000))
			return fail(400, { message: '저장할 계획을 읽지 못했어요.' });
		const check = checkPlanDraft(draft, lr.data);
		if (!check.ok) return fail(400, { message: check.message });

		// G10 분기 잠금(D7): 지금 저장된 계획과 비교해 서버 시계(KST)로 판정한다. 화면이 보낸 판정·날짜는 쓰지 않는다
		let prev: ReturnType<typeof rowToSaved> | null = null;
		if (id !== null) {
			const curList = await listGoalPlansForPage(repo);
			if (curList.missing) return fail(503, { message: PLAN_NOT_READY });
			if (curList.error) {
				publicListError('goal.plans.save', curList.error, ACTION_FAILED_MESSAGE);
				return fail(500, { message: ACTION_FAILED_MESSAGE });
			}
			const found = curList.data.find((x) => x.id === id) ?? null;
			if (!found || found.version !== version) {
				const fresh = await loadSavedPlan(repo);
				return fail(409, { code: 'CONFLICT', message: PLAN_CONFLICT, savedPlan: fresh.state });
			}
			prev = rowToSaved(found);
		}
		const decision = decidePlanSave({
			prev,
			prevLockedUntil: prev?.lockedUntil ?? null,
			next: draft,
			today: kstToday(Date.now()),
			reason: reasonRaw
		});
		if (!decision.ok)
			return fail(decision.status, {
				code: decision.code,
				message: decision.message,
				lockedUntil: decision.lockedUntil
			});

		const r = await saveGoalPlan(repo, {
			id: id as string | null,
			expectedVersion: version as number | null,
			columns: check.columns,
			change: { kind: decision.kind, reason: decision.reason, lockedUntil: decision.lockedUntil }
		});
		if (r.status === 'missing') return fail(503, { message: PLAN_NOT_READY });
		if (r.status === 'change_not_ready') return fail(503, { message: CHANGE_NOT_READY });
		if (r.status === 'locked') {
			const fresh = await loadSavedPlan(repo);
			return fail(423, {
				code: 'LOCKED',
				message: '그 사이 전략 변경이 잠겼어요. 최신 계획을 확인해 주세요.',
				lockedUntil: fresh.state.status === 'ready' ? fresh.state.plan.lockedUntil : null
			});
		}
		if (r.status === 'error') {
			publicListError('goal.plans.save', r.error, ACTION_FAILED_MESSAGE);
			return fail(500, { message: ACTION_FAILED_MESSAGE });
		}
		if (r.status === 'conflict') {
			const fresh = await loadSavedPlan(repo);
			return fail(409, { code: 'CONFLICT', message: PLAN_CONFLICT, savedPlan: fresh.state });
		}
		return {
			ok: true,
			id: r.id,
			version: r.version,
			updatedAt: r.updatedAt,
			lockedUntil: r.lockedUntil,
			status: prev?.status ?? 'pending_review',
			changeKind: decision.kind
		};
	},

	/** G14b: 목표 카드 상태 전환(비활성화 · 추적 시작 · 추적 해제 · 다시 켜기) */
	setPlanStatus: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		const repo = forUser(locals.supabase, user.id);
		const fd = await request.formData();
		const planId = fd.get('planId');
		const action = fd.get('action');
		if (
			typeof planId !== 'string' ||
			!UUID_RE.test(planId) ||
			(action !== 'deactivate' &&
				action !== 'track' &&
				action !== 'untrack' &&
				action !== 'reactivate')
		) {
			return fail(400, { message: '상태 변경 요청을 읽지 못했어요.' });
		}

		const head = await getGoalPlanHead(repo, planId);
		if (head.missing) return fail(503, { message: PLAN_NOT_READY });
		if (head.error) {
			publicListError('goal.plans.status', head.error, ACTION_FAILED_MESSAGE);
			return fail(500, { message: ACTION_FAILED_MESSAGE });
		}
		if (!head.data || head.data.status === 'archived') {
			return fail(404, { message: '대상 목표 카드를 찾지 못했어요.' });
		}

		let targetStatus: 'inactive' | 'pending_review' | 'reviewed' | 'tracking';
		if (action === 'deactivate') {
			targetStatus = 'inactive';
		} else if (action === 'track') {
			if (head.data.status !== 'reviewed' && head.data.status !== 'tracking') {
				return fail(400, { message: 'AI 점검이 완료된 목표만 추적중으로 전환할 수 있어요.' });
			}
			targetStatus = 'tracking';
		} else if (action === 'untrack') {
			targetStatus = 'reviewed';
		} else {
			const rev = head.data.ai_reviewed_version ?? 0;
			targetStatus = rev >= head.data.version ? 'reviewed' : 'pending_review';
		}

		const res = await setGoalPlanStatus(repo, { id: planId, targetStatus });
		if (res.status === 'not_ready')
			return fail(503, { message: '목표 상태 전환 기능이 아직 준비되지 않았어요.' });
		if (res.status === 'not_found')
			return fail(404, { message: '대상 목표 카드를 찾지 못했어요.' });
		if (res.status === 'invalid_transition') return fail(400, { message: res.message });
		if (res.status === 'error') {
			publicListError('goal.plans.status', res.error, ACTION_FAILED_MESSAGE);
			return fail(500, { message: ACTION_FAILED_MESSAGE });
		}
		const fresh = await loadSavedPlans(repo);
		return {
			ok: true,
			id: res.id,
			status: res.planStatus,
			savedPlans: fresh.list
		};
	},

	/**
	 * G10 분기 논지 점검(세 질문 + 노트) 1건. 본문 = JSON {planId, answers, note, ref}. ref는 화면이 폼을 열 때 만든 uuid —
	 * 같은 제출을 다시 보내도(두 번 누름·재시도) client_ref가 같아 1건만 남는다. 기준일은 서버 시계(KST).
	 */
	thesisCheck: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		const repo = forUser(locals.supabase, user.id);
		const fd = await request.formData();
		const raw = fd.get('thesis');
		const bad = () => fail(400, { message: '점검 내용을 읽지 못했어요.' });
		if (typeof raw !== 'string' || raw.length === 0 || raw.length > 8192) return bad();
		let body: Record<string, unknown>;
		try {
			const j: unknown = JSON.parse(raw);
			if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('shape');
			body = j as Record<string, unknown>;
		} catch {
			return bad();
		}
		const { planId, answers, note, ref } = body;
		if (typeof planId !== 'string' || !UUID_RE.test(planId)) return bad();
		if (typeof ref !== 'string' || !THESIS_REF_RE.test(ref)) return bad();
		if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return bad();
		if (note !== undefined && note !== null && typeof note !== 'string') return bad();
		const t = checkThesis(answers as Record<string, string>, (note as string | null) ?? '');
		if (!t.ok) return fail(400, { message: t.message });

		const head = await getGoalPlanHead(repo, planId);
		if (head.missing) return fail(503, { message: THESIS_NOT_READY });
		if (head.error) {
			publicListError('goal.thesis.save', head.error, ACTION_FAILED_MESSAGE);
			return fail(500, { message: ACTION_FAILED_MESSAGE });
		}
		if (!head.data || head.data.status === 'archived' || head.data.status === 'inactive')
			return fail(409, { message: '점검할 활성 계획이 없어요. 새로고침해 주세요.' });
		const asOf = kstToday(Date.now());
		const r = await insertThesisCheck(repo, {
			plan_id: planId,
			plan_version: head.data.version,
			as_of: asOf,
			result: { ...t.answers, outcome: t.outcome, form_version: 1 },
			note: t.note,
			client_ref: 'web:thesis:' + ref
		});
		if (r.missing || r.notReady) return fail(503, { message: THESIS_NOT_READY });
		if (r.error || !r.data) {
			publicListError('goal.thesis.save', r.error, ACTION_FAILED_MESSAGE);
			return fail(500, { message: ACTION_FAILED_MESSAGE });
		}
		if (!r.data.created) {
			const stored = thesisItemFrom(r.data.row);
			const same =
				THESIS_QUESTIONS.every((q) => stored.answers[q.key] === t.answers[q.key]) &&
				(stored.note ?? null) === (t.note ?? null);
			if (!same)
				return fail(409, {
					code: 'CONFLICT',
					message: '같은 점검 번호로 다른 내용이 이미 기록돼 있어요. 새로고침해 확인해 주세요.'
				});
			return { ok: true, item: stored };
		}
		return {
			ok: true,
			item: {
				id: r.data.id,
				asOf,
				outcome: t.outcome,
				answers: t.answers,
				note: t.note,
				byBot: false
			}
		};
	}
};

async function loadGoalSeries(
	repo: ReturnType<typeof forUser>,
	baseKeys: readonly string[],
	holdingKeys: readonly string[]
): Promise<GoalSeriesState> {
	try {
		const [r, k] = await Promise.all([
			listReturnSeries(repo, { keys: baseKeys }),
			listReturnSeriesKeys(repo, holdingKeys)
		]);
		if (r.missing) return { status: 'unavailable' };
		const err = r.error ?? k.error;
		if (err) {
			publicListError('goal.return_series', err, INFO_LOAD_ERROR);
			return { status: 'unavailable' };
		}
		if (r.data.length === 0 && k.data.length === 0) return { status: 'empty' };
		const asOf = kstDateOf(new Date());
		return {
			status: 'ready',
			asOf,
			series: r.data.map((s) => toGoalSeries(s, asOf)),
			onRequest: [...k.data].sort()
		};
	} catch (e) {
		console.error('[goal.return_series] load threw', e instanceof Error ? e.message : String(e));
		return { status: 'unavailable' };
	}
}
