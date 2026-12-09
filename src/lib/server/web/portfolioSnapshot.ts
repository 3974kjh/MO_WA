/**
 * B1 자산 자동 기록 — 일일 시세 피드(submit_daily_market_feed)가 끝난 뒤 그날(거래일) 총 평가금액 1행을 남긴다.
 *
 * - 평가금액은 홈과 같은 코드(listPositionCards → loadDashboardValuation → snapshotToRecord)로 계산한다.
 * - 하루 한 행: portfolio_snapshots (owner, as_of) 유일. 같은 날 홈이 먼저 적은 행(web_home_view)은 피드 값으로 바뀐다.
 *   피드가 안 온 날은 홈을 열 때 기록하는 기존 방식이 백업으로 남는다(homeBlocks.loadTrendBlock).
 * - 어떤 이유로든 이 함수가 실패해도 피드 쓰기는 이미 끝난 뒤이므로 피드 결과를 바꾸지 않는다(결과 객체로만 알린다).
 * - 보유(positions)는 읽기만 한다. 기록 스위치(app_settings.asset_trend_recording)가 꺼져 있으면 쓰지 않는다.
 */
import {
	getPortfolioTrendPointOn,
	isAssetTrendRecordingOn,
	listPositionCards,
	loadDashboardValuation,
	recordPortfolioTrendPoint,
	type PositionCard,
	type RepoClient
} from '$lib/server/repo';
import {
	SNAPSHOT_SOURCE_FEED,
	snapshotToRecord,
	type TrendPoint,
	type ValuationLike
} from '$lib/dashboard/assetTrend';

export type FeedSnapshotReason =
	| 'recorded'
	| 'unchanged'
	| 'switch_off'
	| 'no_valuation'
	| 'estimated_price'
	| 'later_prices_exist'
	| 'error';

export type FeedSnapshotOutcome = { as_of: string; recorded: boolean; reason: FeedSnapshotReason };

export type FeedSnapshotInput = {
	/** 기록할 거래일(피드의 feed_date) */
	asOf: string;
	feedId: string;
	/**
	 * 추정값(전날 값 반복 등)으로 보내진 종목의 instrument id. 지금 피드 계약에는 구분 칸이 없어 항상 비어 있다.
	 * 계약에 표시가 생기면 호출하는 쪽이 여기만 채우면, 그 종목을 가진 날은 기록을 건너뛴다.
	 */
	estimatedInstrumentIds?: ReadonlySet<string>;
};

/** 피드가 끝난 시점의 가격으로 이 날짜를 기록해도 되는지(순수 함수). 안 되면 이유를 돌려준다. */
export function snapshotSkipReason(
	cards: readonly Pick<PositionCard, 'instrument_id' | 'status' | 'qty'>[],
	valuation: Pick<ValuationLike, 'positions'>,
	input: Pick<FeedSnapshotInput, 'asOf' | 'estimatedInstrumentIds'>
): FeedSnapshotReason | null {
	const est = input.estimatedInstrumentIds;
	if (est && est.size > 0) {
		for (const c of cards) {
			if (c.status === 'holding' && (c.qty ?? 0) > 0 && est.has(c.instrument_id))
				return 'estimated_price';
		}
	}
	// 지난 날짜 피드를 다시 보내는 경우: 보유 종목에 그 날짜보다 새 가격이 이미 있으면 "그날의 평가금액"이 아니다.
	for (const p of valuation.positions) {
		if (p.latestAsOf && p.latestAsOf > input.asOf) return 'later_prices_exist';
	}
	return null;
}

export async function recordFeedSnapshot(
	repo: RepoClient,
	input: FeedSnapshotInput
): Promise<FeedSnapshotOutcome> {
	const out = (recorded: boolean, reason: FeedSnapshotReason): FeedSnapshotOutcome => ({
		as_of: input.asOf,
		recorded,
		reason
	});
	try {
		if (!(await isAssetTrendRecordingOn(repo))) return out(false, 'switch_off');

		const cards = await listPositionCards(repo);
		if (cards.error) return out(false, 'error');
		const val = await loadDashboardValuation(repo, cards.data);
		if (val.error || !val.data) return out(false, val.error ? 'error' : 'no_valuation');

		const skip = snapshotSkipReason(cards.data, val.data, input);
		if (skip) return out(false, skip);

		const prev = await getPortfolioTrendPointOn(repo, input.asOf);
		if (prev.error) return out(false, 'error');
		// 같은 날 같은 값이라도 홈이 남긴 행이면 출처를 피드로 바꿔 쓴다(그래야 홈 백업이 다시 덮어쓰지 않는다).
		const existing: TrendPoint[] =
			prev.data && prev.data.source === SNAPSHOT_SOURCE_FEED
				? [{ as_of: input.asOf, total: prev.data.total }]
				: [];
		const row = snapshotToRecord(val.data, input.asOf, existing, {
			source: SNAPSHOT_SOURCE_FEED,
			feed_id: input.feedId
		});
		if (!row) {
			return existing.length > 0 ? out(false, 'unchanged') : out(false, 'no_valuation');
		}
		const res = await recordPortfolioTrendPoint(repo, row);
		return res.error ? out(false, 'error') : out(true, 'recorded');
	} catch {
		return out(false, 'error');
	}
}
