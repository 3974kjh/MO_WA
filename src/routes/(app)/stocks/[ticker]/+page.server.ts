import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	forUser,
	getStockInstrument,
	getStockProfile,
	listBriefingMentions,
	listEquityReports,
	listJournalMentions,
	listQuoteSeries,
	listStockPositions,
	listTargetHistory,
	loadDashboardValuation
} from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { isHoliday } from '$lib/server/mcp/marketCalendar';
import {
	isProfileStale,
	normalizePayload,
	toPageProfile,
	type StockProfileState
} from '$lib/stocks/profile';
import { isRenderableProfile } from '$lib/stocks/profileShape';
import { isStockAsset, isTickerParam, latestBySlug, stockMemo } from '$lib/stocks/view';

/**
 * FE-11 `/stocks/[ticker]` 상세(표시 전용, 기록을 고치지 않음).
 * - 시세·지수 배열(ohlcv·bench)은 data에 싣지 않는다(devalue CPU 75~80%) — 봉 수만 싣고 차트는 /chart에서 받는다.
 * - 형식 밖 코드는 DB를 읽지 않고 404. 없는 종목·보관된 종목도 404(+error.svelte '없는 종목').
 * - bond·cash(결정 3)는 200 + 포트폴리오 안내만(다른 데이터는 읽지 않는다).
 * - 카드별로 따로 읽고 실패도 카드별(원문은 서버 로그만). 종목 행을 못 읽을 때만 전체 503.
 * - 묶음5b 종목 리포트(stock_profiles): 행 없음·테이블 적용 전 → 'none'(같게 취급), 읽기 실패 → 'error'.
 *   오래됨은 직전 KRX 영업일 19:00 KST 기준(B-6). 계산은 가볍다(파싱·비교만, MA·BB는 브라우저 청크).
 */
export const load: PageServerLoad = async ({ locals, params }) => {
	const user = requireUser(locals.user);
	if (!isTickerParam(params.ticker)) error(404, 'Not found');
	const repo = forUser(locals.supabase, user.id);
	const inst = await getStockInstrument(repo, params.ticker);
	if (inst.error) {
		publicListError('stock.instrument', inst.error, INFO_LOAD_ERROR);
		error(503, '잠시 후 다시 시도해 주세요.');
	}
	if (!inst.data || inst.data.archived_at) error(404, 'Not found');
	const { archived_at: _a, ...instrument } = inst.data;
	void _a;
	if (!isStockAsset(instrument.asset_type)) {
		return { title: instrument.name, instrument, portfolioOnly: true as const };
	}

	const [pos, series, reports, targets, mentions, journal, prof] = await Promise.all([
		listStockPositions(repo, instrument.id),
		listQuoteSeries(repo, instrument.id),
		listEquityReports(repo, instrument.ticker),
		listTargetHistory(repo, instrument.id),
		listBriefingMentions(repo, instrument.ticker),
		listJournalMentions(repo, instrument.ticker),
		getStockProfile(repo, instrument.id)
	]);
	const holding = pos.data.find((p) => p.status === 'holding') ?? null;
	// 비중·평가금액은 홈·포트폴리오와 같은 계산(전체 보유 × 최신가 × 환율). 보유일 때만 읽는다.
	const valuation = holding ? await loadDashboardValuation(repo) : null;
	const value = valuation?.data?.positions.find((v) => v.id === holding?.id)?.valueKrw ?? null;
	const err = (scope: string, e: Error | null | undefined) =>
		publicListError(`stock.${scope}`, e, INFO_LOAD_ERROR);
	// L-3: 읽을 때는 가벼운 모양·버전 검사만(L-r1-1: zod 전체 재검증은 콜드 ~10ms라 뺐다 — 내용 검증은 쓰기 때 끝남).
	// 깨진 행은 이 종목 리포트 카드만 'error'(페이지는 200). 예외를 던지지 않는다.
	const payload =
		prof.data && isRenderableProfile(prof.data.payload, prof.data.schema_version)
			? normalizePayload(prof.data.payload)
			: null;
	let profile: StockProfileState = { status: 'none' };
	if (prof.error) {
		err('profile', prof.error);
		profile = { status: 'error' };
	} else if (prof.data && !payload) {
		err('profile', new Error('stored stock profile failed validation'));
		profile = { status: 'error' };
	} else if (prof.data && payload) {
		// 시세·지수 배열은 data에서 뺀다(직렬화 CPU). 차트는 GET /stocks/[ticker]/chart로 따로 받는다.
		const { payload: pagePayload, chartRows } = toPageProfile(payload);
		profile = {
			status: 'ok',
			profile: {
				as_of: prof.data.as_of,
				generated_at: prof.data.generated_at,
				payload: pagePayload,
				chartRows
			},
			stale: isProfileStale(prof.data.generated_at, Date.now(), (d) => isHoliday('KRX', d))
		};
	}

	return {
		title: instrument.name,
		portfolioOnly: false as const,
		instrument,
		positions: pos.data,
		positionsError: err('positions', pos.error),
		series: series.data,
		seriesError: err('series', series.error),
		reports: latestBySlug(reports.data).map(({ meta: _m, ...r }) => (void _m, r)),
		memo: stockMemo(reports.data, instrument.ticker),
		reportsError: err('reports', reports.error),
		targets: targets.data,
		targetsError: err('targets', targets.error),
		mentions: mentions.data,
		journal: journal.data,
		mentionsError: err('mentions', mentions.error),
		journalError: err('journal', journal.error),
		holdingValue: value,
		totalKrw: valuation?.data?.totalKrw ?? null,
		valuationError: err('valuation', valuation?.error),
		profile
	};
};
