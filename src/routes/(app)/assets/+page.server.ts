import type { Actions, PageServerLoad } from './$types';
import {
	forUser,
	listPortfolioTrend,
	loadDashboardValuation,
	loadHousehold
} from '$lib/server/repo';
import { requireUser } from '$lib/server/web/requireUser';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import {
	handleArchiveItem,
	handleSaveAccount,
	handleSaveCells,
	handleSaveFlow,
	handleSaveSettings
} from '$lib/server/web/householdActions';
import { addMonths, kstMonth } from '$lib/household/model';
import { stockMonthly } from '$lib/household/calc';

/** 잔액은 최근 10년, 수입·지출 칸은 최근 3년 + 앞으로 1년까지 읽는다 */
const HH_BALANCE_MONTHS = 120;
const HH_VALUE_MONTHS = 36;

/**
 * 자산 › 자산·현금흐름 `/assets` (t502; B16 t576: `/portfolio/household`에서 이동, 옛 주소는 308).
 * 계좌·항목·월별 칸·가정값(hh_*) + 주식 평가금액(기존 valuation, 읽기만) + 주식 월별 기록(portfolio_snapshots 달마다 마지막 날).
 * 보유 기록은 읽기만 하고 쓰지 않는다. 표가 없으면 hhMissing=true(화면은 '준비 중').
 */
export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	const repo = forUser(locals.supabase, user.id);
	const month = kstMonth();
	const [hh, valuation, trend] = await Promise.all([
		loadHousehold(repo, {
			balancesFrom: addMonths(month, -(HH_BALANCE_MONTHS - 1)),
			valuesFrom: addMonths(month, -(HH_VALUE_MONTHS - 1)),
			to: addMonths(month, 12)
		}),
		loadDashboardValuation(repo),
		listPortfolioTrend(repo)
	]);
	const stockErr = publicListError('household.valuation', valuation.error, INFO_LOAD_ERROR);
	publicListError('household.trend', trend.error, INFO_LOAD_ERROR);
	return {
		title: '자산·현금흐름',
		month,
		hh: hh.data,
		hhMissing: hh.missing === true,
		hhError: publicListError('household.load', hh.error),
		stock: {
			nowKrw: valuation.data?.totalKrw ?? null,
			error: stockErr,
			monthly: trend.error ? [] : [...stockMonthly(trend.data)]
		}
	};
};

export const actions: Actions = {
	saveAccount: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		return handleSaveAccount(locals.supabase, user.id, await request.formData());
	},
	saveFlow: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		return handleSaveFlow(locals.supabase, user.id, await request.formData());
	},
	archiveItem: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		return handleArchiveItem(locals.supabase, user.id, await request.formData());
	},
	saveCells: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		return handleSaveCells(locals.supabase, user.id, await request.formData());
	},
	saveSettings: async ({ request, locals }) => {
		const user = requireUser(locals.user);
		return handleSaveSettings(locals.supabase, user.id, await request.formData());
	}
};
