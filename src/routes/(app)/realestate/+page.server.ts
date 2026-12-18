import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { buildComplexMapModel } from '$lib/maps/points';
import { buildTrendModel, parseTrendQuery, type TrendModel } from '$lib/realestate/trend';
import { COMPLEX_TABS, parseRealestateQuery } from '$lib/realestate/view';
import { buildCandidates, buildHhBudget, type BudgetPageData } from '$lib/realestate/budgetData';
import { addMonths, kstMonth } from '$lib/household/model';
import { buildSubsModel, type SubsModel } from '$lib/realestate/subs';
import {
	addDays,
	buildWeekly,
	weeklyIsEmpty,
	WEEK_DAYS,
	type WeeklyModel
} from '$lib/realestate/weekly';
import {
	forUser,
	getReCriteria,
	getReJeonseCriteria,
	getReSyncAsOf,
	loadDashboardValuation,
	loadHousehold,
	listReBriefs,
	listReSubscriptions,
	listReMarketStats,
	listRecentComplexSnapshots,
	listReComplexesForMap,
	listUpcomingSubscriptions,
	saveReCriteria,
	type ReBriefListItem,
	type RepoClient
} from '$lib/server/repo';
import { ACTION_FAILED_MESSAGE } from '$lib/server/web/actionErrors';
import {
	CRITERIA_MAX_BYTES,
	DEFAULT_CRITERIA,
	validateCriteria,
	type Criteria
} from '$lib/realestate/criteria';
import { DEFAULT_JEONSE_CRITERIA, type JeonseCriteria } from '$lib/realestate/jeonseCriteria';
import { INFO_LOAD_ERROR, LIST_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { readNaverMapKeyId } from '$lib/server/web/naverMapKey';
import { requireUser } from '$lib/server/web/requireUser';

/**
 * FE-12 `/realestate` ① 오늘 브리핑 · ② 시세 동향 · ④ 관심 단지 · ⑤ 지도 · B6 예산 탭(읽기 전용).
 * - 예산(B6): 가계 요약(순자산·월 저축 숫자만)과 후보 단지(최신 실거래 중앙값·호가)를 읽는다. 쓰기 없음, 계산은 브라우저. 탭마다 그 탭의 자료만 읽는다
 * (청약 탭은 re_subscriptions 보관 안 된 공고 + 청약 동기화 완료일을 읽는다 — t520u).
 * - 브리핑: reports(kind=realestate_brief, 보관 제외, 최신순) 제목·요약만(본문 열 없음).
 * - 시세 동향: re_market_stats 한 출처·주기·지표(`?src&cad&metric`)를 최신 기준일부터 필요한 열만.
 * - 둘 다 못 읽으면 그 탭만 일반 문구 오류(원문은 서버 로그만).
 * - 단지 목록을 못 읽으면 탭 전체 오류(원문은 서버 로그만). 가격 스냅샷만 실패하면 가격 없이 보인다.
 * - 네이버 지도 Client ID는 이 load에서만 내려준다(없으면 null → 폴백). 정적 HTML·번들에 박지 않는다.
 */
/** 탭 맨 위 '매수 기준' 한 줄과 패널이 쓰는 값. 저장된 적이 없으면 기본값(isDefault) */
export interface CriteriaView {
	value: Criteria;
	isDefault: boolean;
	/** 낙관적 잠금용 — 저장할 때 그대로 돌려보낸다(저장된 적 없으면 null) */
	updatedAt: string | null;
	updatedBy: string | null;
	/** 읽지 못함(원문은 서버 로그만). 이 상태에선 패널에서 저장하지 못한다 */
	error: boolean;
}
async function loadCriteria(repo: RepoClient): Promise<CriteriaView> {
	try {
		const res = await getReCriteria(repo);
		if (res.error) {
			publicListError('realestate.criteria', res.error, INFO_LOAD_ERROR);
			return {
				value: DEFAULT_CRITERIA,
				isDefault: true,
				updatedAt: null,
				updatedBy: null,
				error: true
			};
		}
		const row = res.data;
		return {
			value: row?.criteria ?? DEFAULT_CRITERIA,
			isDefault: !row?.criteria,
			updatedAt: row?.updatedAt ?? null,
			updatedBy: row?.updatedBy ?? null,
			error: false
		};
	} catch (e) {
		publicListError('realestate.criteria', e, INFO_LOAD_ERROR);
		return {
			value: DEFAULT_CRITERIA,
			isDefault: true,
			updatedAt: null,
			updatedBy: null,
			error: true
		};
	}
}

/** re-deal-type: 거래유형으로 단지 행을 고른다(칸이 없으면 전부 매매로 읽혀 온다) */
const byDeal = <T extends { deal_type?: string | null }>(rows: T[], deal: 'sale' | 'jeonse'): T[] =>
	rows.filter((r) => (r.deal_type === 'jeonse' ? 'jeonse' : 'sale') === deal);

export interface JeonseCriteriaView {
	value: JeonseCriteria;
	isDefault: boolean;
}
async function loadJeonseCriteria(repo: RepoClient): Promise<JeonseCriteriaView> {
	try {
		const res = await getReJeonseCriteria(repo);
		if (res.error) publicListError('realestate.jeonseCriteria', res.error, INFO_LOAD_ERROR);
		return { value: res.data ?? DEFAULT_JEONSE_CRITERIA, isDefault: !res.data };
	} catch (e) {
		publicListError('realestate.jeonseCriteria', e, INFO_LOAD_ERROR);
		return { value: DEFAULT_JEONSE_CRITERIA, isDefault: true };
	}
}

/** 예산 탭이 읽는 가계 잔액 기간(가계 화면과 같은 10년) */
const HH_BALANCE_MONTHS = 120;

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const repo = forUser(locals.supabase, user.id);
	const query = parseRealestateQuery(url.searchParams);
	const now = new Date();
	const loadedAt = now.toISOString();
	/** 오늘(KST) 날짜 — 최신 브리핑이 오늘 것인지 구분하는 데만 쓴다 */
	const todayKst = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
	// 매수 기준 한 줄(모든 탭 맨 위): 탭 자료와 서로 기다리지 않게 먼저 시작한다
	const criteriaP = loadCriteria(repo);

	if (query.tab === 'budget') {
		const month = kstMonth();
		const [cx, run, hh, valuation] = await Promise.all([
			listReComplexesForMap(repo),
			getReSyncAsOf(repo, 'complexes'),
			loadHousehold(repo, {
				balancesFrom: addMonths(month, -(HH_BALANCE_MONTHS - 1)),
				valuesFrom: month,
				to: addMonths(month, 1)
			}),
			loadDashboardValuation(repo)
		]);
		const candError = publicListError('realestate.budget.complexes', cx.error, LIST_LOAD_ERROR);
		// re-deal-type: 예산 후보는 매매 단지만(전세 행의 보증금을 매매가로 보지 않게)
		cx.data = byDeal(cx.data, 'sale');
		const snaps = candError
			? null
			: await listRecentComplexSnapshots(
					repo,
					cx.data.map((c) => c.id),
					todayKst
				);
		// 가격을 못 읽어도 단지는 보인다(가격 없음으로 판정). 원문은 서버 로그만
		publicListError('realestate.budget.snapshots', snaps?.error ?? null, INFO_LOAD_ERROR);
		publicListError('realestate.budget.valuation', valuation.error, INFO_LOAD_ERROR);
		const hhErr = publicListError('realestate.budget.household', hh.error, INFO_LOAD_ERROR);
		const cands = candError
			? { items: [], priceAsOf: null }
			: buildCandidates(
					cx.data,
					snaps?.error ? [] : (snaps?.data ?? []),
					run.error ? null : run.data
				);
		const budget: BudgetPageData = {
			hh: hh.data
				? buildHhBudget(hh.data, valuation.error ? null : (valuation.data?.totalKrw ?? null), month)
				: null,
			hhState: hh.missing === true ? 'missing' : hhErr ? 'error' : 'ok',
			candidates: cands.items,
			candError,
			priceAsOf: cands.priceAsOf
		};
		return {
			title: '부동산',
			query,
			loadedAt,
			todayKst,
			error: null,
			priceError: null,
			mapKeyId: null,
			items: [],
			goneCount: 0,
			syncAsOf: null,
			located: 0,
			missing: 0,
			priceAsOf: null,
			briefs: [] as ReBriefListItem[],
			trend: null as TrendModel | null,
			subs: null as SubsModel | null,
			weekly: null as WeeklyModel | null,
			trendQuery: parseTrendQuery(url.searchParams),
			budget,
			criteria: await criteriaP
		};
	}

	if (!COMPLEX_TABS.has(query.tab)) {
		let briefs: ReBriefListItem[] = [];
		let trend: TrendModel | null = null;
		let subs: SubsModel | null = null;
		let error: string | null = null;
		const trendQuery = parseTrendQuery(url.searchParams);
		if (query.tab === 'brief') {
			const res = await listReBriefs(repo);
			error = publicListError('realestate.briefs', res.error, LIST_LOAD_ERROR);
			if (!error) briefs = res.data;
		} else if (query.tab === 'trend') {
			const res = await listReMarketStats(repo, trendQuery);
			error = publicListError('realestate.stats', res.error, LIST_LOAD_ERROR);
			if (!error) trend = buildTrendModel(res.data);
		} else if (query.tab === 'subs') {
			const [res, run] = await Promise.all([
				listReSubscriptions(repo),
				getReSyncAsOf(repo, 'subscriptions')
			]);
			error = publicListError('realestate.subs', res.error, LIST_LOAD_ERROR);
			if (!error) subs = buildSubsModel(res.data, run.error ? null : run.data, todayKst);
		}
		return {
			title: '부동산',
			query,
			loadedAt,
			todayKst,
			error,
			priceError: null,
			mapKeyId: null,
			items: [],
			goneCount: 0,
			syncAsOf: null,
			located: 0,
			missing: 0,
			priceAsOf: null,
			briefs,
			trend,
			subs,
			weekly: null as WeeklyModel | null,
			trendQuery,
			budget: null as BudgetPageData | null,
			criteria: await criteriaP
		};
	}

	const deal = query.deal;
	const jeonse = deal === 'jeonse';
	const [cx, run, jeonseCriteria] = await Promise.all([
		listReComplexesForMap(repo),
		getReSyncAsOf(repo, jeonse ? 'complexes_jeonse' : 'complexes'),
		jeonse ? loadJeonseCriteria(repo) : Promise.resolve(null)
	]);
	// re-deal-type: 고른 거래유형의 단지만(기본 매매)
	cx.data = byDeal(cx.data, deal);
	const error = publicListError('realestate.complexes', cx.error, LIST_LOAD_ERROR);
	const isWatch = query.tab === 'watch';
	// 가격 스냅샷(날짜 창+이어 읽기)과, 관심 단지 탭의 '이번 주 변화'에 쓰는 청약 읽기는 서로 기다리지 않는다.
	const [snaps, upcoming, subsRun] = error
		? [null, null, null]
		: await Promise.all([
				listRecentComplexSnapshots(
					repo,
					cx.data.map((c) => c.id),
					todayKst
				),
				isWatch ? listUpcomingSubscriptions(repo, todayKst, addDays(todayKst, WEEK_DAYS)) : null,
				isWatch ? getReSyncAsOf(repo, 'subscriptions') : null
			]);
	const priceError = snaps
		? publicListError('realestate.snapshots', snaps.error, INFO_LOAD_ERROR)
		: null;
	const model = error
		? { items: [], goneCount: 0, syncAsOf: null, located: 0, missing: 0, priceAsOf: null }
		: buildComplexMapModel(
				cx.data,
				snaps?.error ? [] : (snaps?.data ?? []),
				run.error ? null : run.data
			);

	// 이번 주 변화(관심 단지 탭만). 청약 읽기가 실패해도 카드의 나머지는 보이고 그 묶음만 빠진다(원문은 서버 로그만).
	let weekly: WeeklyModel | null = null;
	if (isWatch && !error && !jeonse) {
		if (upcoming) publicListError('realestate.weekly.subs', upcoming.error, INFO_LOAD_ERROR);
		const built = buildWeekly({
			today: todayKst,
			complexes: cx.data,
			snapshots: snaps?.error ? [] : (snaps?.data ?? []),
			syncAsOf: run.error ? null : run.data,
			subs: upcoming && !upcoming.error ? upcoming.data : [],
			subsSyncAsOf: subsRun && !subsRun.error ? subsRun.data : null
		});
		weekly = weeklyIsEmpty(built) ? null : built;
	}

	return {
		title: '부동산',
		query,
		loadedAt,
		todayKst,
		error,
		priceError,
		// 키는 지도 탭에서만 내려준다(다른 탭 응답에는 없음)
		mapKeyId: query.tab === 'map' ? readNaverMapKeyId() : null,
		...model,
		briefs: [] as ReBriefListItem[],
		trend: null as TrendModel | null,
		subs: null as SubsModel | null,
		weekly,
		trendQuery: parseTrendQuery(url.searchParams),
		budget: null as BudgetPageData | null,
		criteria: await criteriaP,
		deal,
		jeonseCriteria
	};
};

/**
 * 매수 기준 저장(화면). 사용자 세션(RLS)으로 app_settings(re_criteria) 한 행만 쓴다 — 범위 밖 값은 저장하지 않고 사유를 돌려준다.
 * expected = 화면이 마지막으로 읽은 저장 시각(없으면 빈 값): 그 사이 봇이 바꿨으면 409(덮어쓰지 않음).
 */
export const actions: Actions = {
	saveCriteria: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		const form = await request.formData();
		const rawText = form.get('criteria');
		const expected = String(form.get('expected') ?? '').trim() || null;
		if (typeof rawText !== 'string' || rawText.length > CRITERIA_MAX_BYTES * 3)
			return fail(400, { ok: false as const, message: '기준 값이 올바르지 않아요.', issues: [] });
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch {
			return fail(400, { ok: false as const, message: '기준 값이 올바르지 않아요.', issues: [] });
		}
		const v = validateCriteria(parsed);
		if (!v.ok)
			return fail(400, {
				ok: false as const,
				message: v.issues[0]?.message ?? '기준 값이 올바르지 않아요.',
				issues: v.issues
			});
		if (expected !== null && !Number.isFinite(Date.parse(expected)))
			return fail(400, { ok: false as const, message: '기준 값이 올바르지 않아요.', issues: [] });
		const res = await saveReCriteria(forUser(locals.supabase, user.id), {
			criteria: v.value,
			updatedBy: 'web',
			expectedUpdatedAt: expected
		});
		if (res.status === 'conflict')
			return fail(409, {
				ok: false as const,
				code: 'CONFLICT' as const,
				message: '그 사이 다른 곳에서 기준이 바뀌었어요. 새로 불러온 값을 확인해 주세요.',
				issues: []
			});
		if (res.status === 'error') {
			publicListError('realestate.criteria.save', res.error, ACTION_FAILED_MESSAGE);
			return fail(500, { ok: false as const, message: ACTION_FAILED_MESSAGE, issues: [] });
		}
		return { ok: true as const, status: res.status, updatedAt: res.updatedAt };
	}
};
