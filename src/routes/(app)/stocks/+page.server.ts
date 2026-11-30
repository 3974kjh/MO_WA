import type { PageServerLoad } from './$types';
import {
	forUser,
	getLatestIndicator,
	listEquityReports,
	listLatestQuotes,
	listStockInstruments,
	listStockPositions,
	listStockProfileSummaries
} from '$lib/server/repo';
import { isHoliday } from '$lib/server/mcp/marketCalendar';
import { boardProfileCells, type BoardProfileCell } from '$lib/stocks/profile';
import { INFO_LOAD_ERROR, LIST_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { buildStockBoard } from '$lib/server/web/stocksBoard';
import { parseStocksQuery } from '$lib/stocks/view';

/**
 * FE-11 `/stocks` 보드(표시 전용). `?q=&f=all|hold|watch&sort=default|chg|trig` — 허용 밖 값은 기본값.
 * 종목·포지션·시세 중 하나라도 못 읽으면 보드 전체 오류(원문은 서버 로그만). 리포트·환율만 실패하면
 * 그 값 없이 보인다(리포트 배지 없음 · 달러 종목 평가금액 없음).
 * 묶음5b: 종목 리포트 요약(의견 · 12M 지수 대비)은 부가 정보 — 테이블 적용 전·읽기 실패면 열 자체를 숨긴다.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const repo = forUser(locals.supabase, user.id);
	const query = parseStocksQuery(url.searchParams);
	const loadedAt = new Date().toISOString();

	const [inst, pos, reports, fx] = await Promise.all([
		listStockInstruments(repo),
		listStockPositions(repo),
		listEquityReports(repo),
		getLatestIndicator(repo, 'usdkrw')
	]);
	const ids = inst.error ? [] : inst.data.map((i) => i.id);
	const [quotes, profs] = inst.error
		? [null, null]
		: await Promise.all([listLatestQuotes(repo, ids), listStockProfileSummaries(repo, ids)]);
	publicListError('stocks.profiles', profs?.error, INFO_LOAD_ERROR);
	const profiles: Record<string, BoardProfileCell> =
		profs && !profs.error && !inst.error
			? boardProfileCells(
					profs.data,
					new Map(inst.data.map((i) => [i.id, i.ticker])),
					Date.now(),
					(d) => isHoliday('KRX', d)
				)
			: {};
	const error = publicListError(
		'stocks.board',
		inst.error ?? pos.error ?? quotes?.error,
		LIST_LOAD_ERROR
	);
	const reportsError = publicListError('stocks.reports', reports.error, INFO_LOAD_ERROR);
	publicListError('stocks.fx', fx.error, INFO_LOAD_ERROR);
	const board = error
		? { rows: [], drafts: [] }
		: buildStockBoard({
				instruments: inst.data,
				positions: pos.data,
				quotes: quotes?.data ?? [],
				reports: reports.data,
				usdkrw: fx.data ? { value: fx.data.value, as_of: fx.data.as_of } : null
			});
	return { title: '종목', query, loadedAt, error, reportsError, profiles, ...board };
};
