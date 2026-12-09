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

/** reason=error일 때 어느 단계에서 실패했는지(원인 추적용, 비밀값 없음) */
export type FeedSnapshotErrorStage =
	| 'positions'
	| 'valuation'
	| 'existing_row'
	| 'write'
	| 'unexpected';

export type FeedSnapshotOutcome = {
	as_of: string;
	recorded: boolean;
	reason: FeedSnapshotReason;
	/** reason=error일 때만 */
	error_stage?: FeedSnapshotErrorStage;
	/** reason=error이고 DB 오류 코드(예: 42501)가 있을 때만. 메시지 원문은 서버 로그에만 남긴다 */
	error_code?: string;
};

const LOG_SCOPE = 'portfolioSnapshot';
const MAX_LOG_MESSAGE = 200;

/**
 * 로그에 남길 오류 문구: code·message만(세부 details/hint/요청 정보는 버림), 길이 제한,
 * 토큰처럼 보이는 긴 문자열·UUID·URL은 가린다(키·소유자 id·DB 주소가 섞여도 새지 않게).
 */
export function safeErrorInfo(err: unknown): { code?: string; message: string } {
	const e = (err && typeof err === 'object' ? err : {}) as { code?: unknown; message?: unknown };
	const raw = e.message != null ? String(e.message) : err == null ? 'unknown' : String(err);
	const message = raw
		.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
		.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
		.replace(/[A-Za-z0-9_\-.+/=]{32,}/g, '[redacted]')
		.slice(0, MAX_LOG_MESSAGE);
	const code = e.code == null ? undefined : String(e.code).slice(0, 16);
	return code ? { code, message } : { message };
}

export type FeedSnapshotInput = {
	/** 기록할 거래일(피드의 feed_date) */
	asOf: string;
	feedId: string;
	/**
	 * 추정값(전날 값 반복 등)으로 보내진 종목의 instrument id(B2: 피드 항목 `quality:'estimated'`).
	 * 그 종목을 보유한 날은 기록을 건너뛴다.
	 */
	estimatedInstrumentIds?: ReadonlySet<string>;
	/**
	 * 환율(usdkrw)이 추정값으로 왔는지(B2 리뷰 L-4). 달러 보유 종목이 있으면 원화 환산이 추정 환율에 좌우되므로
	 * 그날은 기록하지 않는다(reason은 같은 `estimated_price`). 달러 보유가 없으면 무관.
	 */
	estimatedFx?: boolean;
};

/** 피드가 끝난 시점의 가격으로 이 날짜를 기록해도 되는지(순수 함수). 안 되면 이유를 돌려준다. */
export function snapshotSkipReason(
	cards: readonly (Pick<PositionCard, 'instrument_id' | 'status' | 'qty'> &
		Partial<Pick<PositionCard, 'currency'>>)[],
	valuation: Pick<ValuationLike, 'positions'>,
	input: Pick<FeedSnapshotInput, 'asOf' | 'estimatedInstrumentIds' | 'estimatedFx'>
): FeedSnapshotReason | null {
	const held = (c: (typeof cards)[number]) => c.status === 'holding' && (c.qty ?? 0) > 0;
	if (input.estimatedFx && cards.some((c) => held(c) && c.currency === 'USD'))
		return 'estimated_price';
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
	// 실패 원인을 버리지 않는다: 서버 로그에 단계·코드·가린 문구 한 줄, 결과에는 단계·코드만
	const fail = (stage: FeedSnapshotErrorStage, err: unknown): FeedSnapshotOutcome => {
		const info = safeErrorInfo(err);
		console.error(`[${LOG_SCOPE}] feed snapshot not recorded`, {
			as_of: input.asOf,
			stage,
			...info
		});
		return {
			...out(false, 'error'),
			error_stage: stage,
			...(info.code ? { error_code: info.code } : {})
		};
	};
	try {
		if (!(await isAssetTrendRecordingOn(repo))) return out(false, 'switch_off');

		const cards = await listPositionCards(repo);
		if (cards.error) return fail('positions', cards.error);
		const val = await loadDashboardValuation(repo, cards.data);
		if (val.error) return fail('valuation', val.error);
		if (!val.data) return out(false, 'no_valuation');

		const skip = snapshotSkipReason(cards.data, val.data, input);
		if (skip) return out(false, skip);

		const prev = await getPortfolioTrendPointOn(repo, input.asOf);
		if (prev.error) return fail('existing_row', prev.error);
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
		return res.error ? fail('write', res.error) : out(true, 'recorded');
	} catch (err) {
		return fail('unexpected', err);
	}
}
