import type { PageServerLoad } from './$types';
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
	getReSyncAsOf,
	loadDashboardValuation,
	loadHousehold,
	listReBriefs,
	listReSubscriptions,
	listReMarketStats,
	listRecentComplexSnapshots,
	listReComplexesForMap,
	listUpcomingSubscriptions,
	type ReBriefListItem
} from '$lib/server/repo';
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
			budget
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
			budget: null as BudgetPageData | null
		};
	}

	const [cx, run] = await Promise.all([
		listReComplexesForMap(repo),
		getReSyncAsOf(repo, 'complexes')
	]);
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
	if (isWatch && !error) {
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
		budget: null as BudgetPageData | null
	};
};
