import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	countHomeQueue,
	forUser,
	getLatestIndicator,
	listPositionCards,
	loadDashboardValuation
} from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import {
	BRIEFINGS_BLOCK_FAILED,
	QUEUE_BLOCK_FAILED,
	SERIES_BLOCK_FAILED,
	TREND_BLOCK_FAILED,
	loadBriefingsBlock,
	loadQueueBlock,
	loadSeriesBlock,
	loadTrendBlock,
	settle
} from '$lib/server/web/homeBlocks';
import {
	HOME_TICKERS,
	type HomeIndicator,
	type HomePosition,
	type HomeQueueHead,
	type HomeTickerKey
} from '$lib/dashboard/home';

/**
 * 홈(`/`) — (app) 셸 안. FE-03(I-8) 대시보드 load.
 * L-8: `?page` / `?pageSize`를 받지 않는다(브리핑 1쪽 5건, 확인 대기 1쪽 3건 고정).
 * 오류 원문은 서버 로그에만 남기고 화면에는 일반 문구만 보낸다(publicListError).
 * 값이 없으면 빈 배열/null — 화면은 빈 상태를 보이고 시안 샘플 수치로 채우지 않는다.
 *
 * 첫 화면 속도: 보유 요약·감시 가격·보유 종목(포지션 + 최신가 + 종목 이름)과 지수·환율만 기다리고,
 * 확인 대기·최근 브리핑(오늘 요약 헤드라인)·코스피 추이는 기다리지 않는 Promise로 내려 화면이 먼저 뜬 뒤
 * 채운다(SvelteKit 스트리밍). 스트리밍 블록은 reject하지 않고, 실패하면 그 카드만 오류 상태가 된다.
 * 확인 대기: 포지션(P-)·투자 원칙 개정(R-) 요청 pending + on_hold를 최신순으로 합쳐 3건.
 *   건수(합·pending)만 첫 응답(queueHead, countHomeQueue)에 싣고 목록은 스트리밍한다. 한쪽만 못 읽으면 카드 전체를 오류로 바꾸지 않고
 *   읽힌 항목과 짧은 안내(queueNote)를 보인다. 둘 다 못 읽을 때만 queueError.
 * 로그아웃은 전용 경로 `/logout`(LOGOUT_PATH) — 여기로 action을 옮기지 않는다.
 */
export const load: PageServerLoad = async ({ locals }) => {
	// 셸의 pending 건수 조회를 기다리지 않는다(같은 조회를 확인 대기 블록에서 다시 한다 — 셸 값에는 오류 구분이 없다).
	// 로그인 가드는 루트 레이아웃과 여기 둘 다 있다.
	if (!locals.user?.id) redirect(303, '/login');

	const repo = forUser(locals.supabase, locals.user.id);
	const positionsP = listPositionCards(repo);
	const indicatorsP = Promise.all(HOME_TICKERS.map((t) => getLatestIndicator(repo, t.key)));
	// 확인 대기 건수만 첫 응답에 싣는다(스켈레톤 행 수·pill). 포지션과 같은 첫 왕복이라 기다림이 늘지 않는다.
	const queueCountP = countHomeQueue(repo);

	// 기다리지 않는 블록(스트리밍). 위쪽 값을 기다리기 전에 시작해 같은 시점에 요청이 나간다.
	const queueBlock = settle(
		loadQueueBlock(repo, positionsP, queueCountP),
		'home.queue.block',
		() => QUEUE_BLOCK_FAILED
	);
	const briefingsBlock = settle(
		loadBriefingsBlock(repo),
		'home.briefings.block',
		() => BRIEFINGS_BLOCK_FAILED
	);
	const seriesBlock = settle(
		loadSeriesBlock(repo),
		'home.kospiSeries.block',
		() => SERIES_BLOCK_FAILED
	);

	// 평가금액: 포지션(최신가 포함)과 환율 티커 조회가 끝나면 바로 계산한다(추가 요청 없음).
	// 환율은 위 티커 조회에서 이미 읽었다(같은 getLatestIndicator('usdkrw')) — 다시 읽지 않는다.
	const valuationP = Promise.all([positionsP, indicatorsP]).then(([pr, ir]) =>
		pr.error
			? { data: null, error: pr.error }
			: loadDashboardValuation(
					repo,
					pr.data ?? [],
					ir[HOME_TICKERS.findIndex((t) => t.key === 'usdkrw')]
				)
	);
	// t500 자산 추이(스트리밍): 기록을 읽고, 켜져 있으면 오늘 평가금액 1행을 남긴다. 첫 화면은 기다리지 않는다.
	const trendBlock = settle(
		loadTrendBlock(repo, valuationP, positionsP),
		'home.trend.block',
		() => TREND_BLOCK_FAILED
	);

	const [positionsRes, indicatorRes, queueCount] = await Promise.all([
		positionsP,
		indicatorsP,
		queueCountP
	]);
	// 건수 원문 오류는 확인 대기 블록이 로그에 남긴다(같은 결과) — 여기서는 값만.
	const queueHead: HomeQueueHead = {
		total: queueCount.error || !queueCount.data ? null : queueCount.data.total,
		pending: queueCount.error || !queueCount.data ? null : queueCount.data.pending
	};
	const positionCards = positionsRes.error ? [] : (positionsRes.data ?? []);

	const valuation = await valuationP;
	const valueById = new Map((valuation.data?.positions ?? []).map((v) => [v.id, v.valueKrw]));

	const positions: HomePosition[] = positionCards.map((p) => {
		const l = p.label;
		return {
			id: p.id,
			instrument_id: p.instrument_id,
			name: l?.name ?? null,
			ticker: l?.ticker ?? null,
			asset_type: l?.asset_type ?? null,
			status: p.status,
			currency: p.currency,
			qty: p.qty,
			avg_price: p.avg_price,
			trigger_price: p.trigger_price,
			trigger_direction: p.trigger_direction === 'above' ? 'above' : 'below',
			watch_only: Boolean(p.watch_only),
			price: p.latest_price,
			price_as_of: p.latest_price_as_of,
			value_krw: valueById.get(p.id) ?? null
		};
	});

	const tickers = {} as Record<HomeTickerKey, HomeIndicator | null>;
	let tickerFailed = false;
	HOME_TICKERS.forEach((t, i) => {
		const r = indicatorRes[i];
		if (r.error) {
			publicListError(`home.ticker.${t.key}`, r.error, INFO_LOAD_ERROR);
			tickerFailed = true;
		}
		tickers[t.key] = r.error ? null : (r.data ?? null);
	});

	return {
		user: {
			id: locals.user.id,
			email: locals.user.email ?? null
		},
		valuation: valuation.data,
		valuationError: publicListError('home.valuation', valuation.error, INFO_LOAD_ERROR),
		positions,
		positionsError: positionsRes.error ? INFO_LOAD_ERROR : null,
		kospi: tickers.kospi,
		tickers,
		tickersError: tickerFailed ? INFO_LOAD_ERROR : null,
		// 첫 응답: 확인 대기 건수(pending+on_hold 합, pending). 목록은 아래 스트리밍.
		queueHead,
		// 스트리밍(기다리지 않음): 확인 대기 · 최근 브리핑(오늘 요약 헤드라인 포함) · 코스피 추이
		queueBlock,
		briefingsBlock,
		seriesBlock,
		trendBlock
	};
};
