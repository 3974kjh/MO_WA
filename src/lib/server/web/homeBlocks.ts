/**
 * 홈 스트리밍 블록(확인 대기 · 최근 브리핑 · 코스피 추이 · 자산 추이) 로더 + 지연 로드 블록(데이터 도착 현황판 status).
 * 홈 load(`(app)/+page.server.ts`)와 카드별 [다시 시도] GET(`(app)/home-block/[block]/+server.ts`)이 같이 쓴다.
 * 오류 원문은 서버 로그에만 남기고 화면에는 일반 문구만 보낸다(publicListError).
 */
import {
	HOME_BRIEFINGS_PAGE,
	HOME_QUEUE_PAGE,
	HOME_SERIES_DAYS
} from '$lib/server/domain/web/homePage';
import {
	countHomeQueue,
	forUser,
	getLatestDailyBrief,
	getPortfolioTrendPointOn,
	listFeedAudit,
	listReSyncAudit,
	listReSyncRuns,
	isAssetTrendRecordingOn,
	listPortfolioTrend,
	listEstimatedPriceKeys,
	readFxEstimatedFlags,
	recordHomeTrendPoint,
	listBriefingsWithKospi,
	listIndicatorSeries,
	listInstrumentLabels,
	listPositionCards,
	listPrincipleQueue,
	listQueueProposals,
	type InstrumentLabel,
	type PositionCard
} from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import {
	HOME_QUEUE_PARTIAL_NOTE,
	isHomeQueueStatus,
	mergeHomeQueue,
	queueChanges,
	queueCurrency,
	type HomeBriefingsBlock,
	type HomeQueueBlock,
	type HomeQueueItem,
	type HomeSeriesBlock
} from '$lib/dashboard/home';
import { isInCalendarRange, isTradingDay, isWeekend } from '$lib/server/mcp/marketCalendar';
import { judgeStatus, kstDay, parseFeedNote, type HomeStatusBlock } from '$lib/status/model';
import {
	kstToday,
	SNAPSHOT_SOURCE_FEED,
	snapshotToRecord,
	withToday,
	type HomeTrendBlock,
	type ValuationLike
} from '$lib/dashboard/assetTrend';

export type RepoClient = ReturnType<typeof forUser>;
export type PositionsResult = { data: PositionCard[]; error: Error | null };
export type QueueCountResult = Awaited<ReturnType<typeof countHomeQueue>>;

/**
 * 스트리밍 블록은 절대 reject하지 않는다(처리 안 된 rejection 없음). 예상 못 한 throw도 서버 로그에만
 * 남기고(원문은 화면에 보내지 않음) 그 블록의 오류 상태로 바꾼다.
 */
export function settle<T>(work: Promise<T>, logKey: string, onError: () => T): Promise<T> {
	return work.catch((err: unknown) => {
		publicListError(logKey, err instanceof Error ? err : new Error(String(err)), INFO_LOAD_ERROR);
		return onError();
	});
}

/**
 * 확인 대기 카드(포지션 P- + 원칙 R- 요청 pending·on_hold 최신순 3건 + pending 건수 pill).
 * 건수(countP)는 홈 load가 첫 응답용으로 이미 시작한 조회를 같이 쓴다(다시 세지 않는다).
 */
export async function loadQueueBlock(
	repo: RepoClient,
	positionsP: Promise<PositionsResult>,
	countP: Promise<QueueCountResult>
): Promise<HomeQueueBlock> {
	const [queue, principleQueue, pending, positionsRes] = await Promise.all([
		listQueueProposals(repo, HOME_QUEUE_PAGE),
		listPrincipleQueue(repo, HOME_QUEUE_PAGE),
		countP,
		positionsP
	]);
	const positionCards = positionsRes.error ? [] : (positionsRes.data ?? []);
	const queueCards = queue.error ? [] : (queue.data?.items ?? []);
	const positionInstrument = new Map(positionCards.map((p) => [p.id, p.instrument_id]));
	const queueInstrument = (c: { instrument_id: string | null; position_id: string | null }) =>
		c.instrument_id ?? (c.position_id ? (positionInstrument.get(c.position_id) ?? null) : null);

	// 종목 이름: 포지션 조회에 붙어 온 이름을 먼저 쓰고, 포지션에 없는 종목만 따로 읽는다(대개 0건 → 요청 없음).
	const labelById = new Map<string, InstrumentLabel>();
	for (const p of positionCards) if (p.label) labelById.set(p.instrument_id, p.label);
	const missing = queueCards
		.map(queueInstrument)
		.filter((id): id is string => id != null && !labelById.has(id));
	if (missing.length) {
		const labels = await listInstrumentLabels(repo, missing);
		publicListError('home.instruments', labels.error, INFO_LOAD_ERROR);
		for (const l of labels.data ?? []) labelById.set(l.id, l);
	}

	const positionCurrency = new Map(positionCards.map((p) => [p.id, p.currency]));
	// 같은 종목의 포지션 통화(이미 읽은 값). 신규 매수 요청처럼 포지션 연결이 없을 때만 쓴다.
	const instrumentCurrency = new Map(positionCards.map((p) => [p.instrument_id, p.currency]));

	const positionQueueItems: HomeQueueItem[] = queueCards
		.filter((c) => isHomeQueueStatus(c.status))
		.map((c) => {
			const instrumentId = queueInstrument(c);
			const l = instrumentId ? labelById.get(instrumentId) : undefined;
			// 통화를 모르면 KRW로 짐작하지 않는다(null → 화면에서 기호 없이 숫자만).
			const fallback =
				(c.position_id && positionCurrency.get(c.position_id)) ||
				(instrumentId && instrumentCurrency.get(instrumentId)) ||
				null;
			return {
				kind: 'position',
				id: c.id,
				status: c.status as HomeQueueItem['status'],
				change_type: c.change_type,
				name: l?.name ?? null,
				ticker: l?.ticker ?? null,
				clause_ref: null,
				currency: queueCurrency(c.proposed_values, c.current_values, fallback),
				changes: queueChanges(c.proposed_values, c.current_values),
				created_at: c.created_at
			};
		});
	const principleCards = principleQueue.error ? [] : (principleQueue.data?.items ?? []);
	const principleQueueItems: HomeQueueItem[] = principleCards
		.filter((c) => isHomeQueueStatus(c.status))
		.map((c) => ({
			kind: 'principle',
			id: c.id,
			status: c.status as HomeQueueItem['status'],
			change_type: 'principle',
			name: null,
			ticker: null,
			clause_ref: c.clause_ref?.trim() || null,
			currency: 'KRW',
			changes: [],
			created_at: c.created_at
		}));
	const queueItems = mergeHomeQueue(positionQueueItems, principleQueueItems, HOME_QUEUE_PAGE.limit);
	const queueTotal =
		(queue.error ? 0 : (queue.data?.total ?? positionQueueItems.length)) +
		(principleQueue.error ? 0 : (principleQueue.data?.total ?? principleQueueItems.length));
	// 오류 원문은 서버 로그에만. 둘 다 실패면 카드 오류, 한쪽만이면 안내 한 줄(과소 표시임을 밝힌다).
	const positionQueueError = publicListError('home.queue', queue.error, INFO_LOAD_ERROR);
	const principleQueueError = publicListError(
		'home.queue.principles',
		principleQueue.error,
		INFO_LOAD_ERROR
	);
	const pendingError = publicListError('home.queue.pending', pending.error, INFO_LOAD_ERROR);
	const queueError = positionQueueError && principleQueueError ? INFO_LOAD_ERROR : null;
	const queueNote = queueError
		? null
		: principleQueueError
			? HOME_QUEUE_PARTIAL_NOTE.principle
			: positionQueueError
				? HOME_QUEUE_PARTIAL_NOTE.position
				: pendingError
					? HOME_QUEUE_PARTIAL_NOTE.count
					: null;
	return {
		queue: {
			items: queueItems,
			total: queueTotal,
			pendingCount: pending.error || !pending.data ? null : pending.data.pending
		},
		queueError,
		queueNote
	};
}

export async function loadBriefingsBlock(repo: RepoClient): Promise<HomeBriefingsBlock> {
	const res = await listBriefingsWithKospi(repo, HOME_BRIEFINGS_PAGE);
	// 화면 계약은 그대로, 오류는 서버 로그에만(원문은 클라이언트로 보내지 않는다).
	const briefingsError = publicListError('home.briefings', res.error, INFO_LOAD_ERROR);
	return {
		recentBriefings: res.error ? [] : (res.data?.items ?? []).slice(0, 5),
		briefingsError
	};
}

export async function loadSeriesBlock(repo: RepoClient): Promise<HomeSeriesBlock> {
	const res = await listIndicatorSeries(repo, 'kospi', HOME_SERIES_DAYS);
	return {
		kospiSeries: res.error ? [] : res.data,
		kospiSeriesError: publicListError('home.kospiSeries', res.error, INFO_LOAD_ERROR)
	};
}

/** 홈 백업 기록이 확인하는 보유 종목(보유 중 + 수량 > 0)의 최신가 (종목, 날짜) 쌍. 최신가가 없으면 뺀다. */
export function heldPricePairs(
	cards: readonly Pick<PositionCard, 'instrument_id' | 'status' | 'qty' | 'latest_price_as_of'>[]
): Array<{ instrument_id: string; as_of: string }> {
	const out: Array<{ instrument_id: string; as_of: string }> = [];
	for (const c of cards) {
		if (c.status !== 'holding' || !((c.qty ?? 0) > 0) || !c.latest_price_as_of) continue;
		out.push({ instrument_id: c.instrument_id, as_of: c.latest_price_as_of });
	}
	return out;
}

/**
 * 가장 최근 피드 요약(R-FEED-36) 중 환율 기준일(feed_date = usdkrwAsOf)의 것이 usdkrw를 추정값으로 표시했는지.
 * 같은 날짜를 다시 보내 표시가 바뀌었으면 가장 새 요약을 따른다(감사 행은 최신순).
 */
export function fxEstimatedInNotes(
	rows: ReadonlyArray<{ result: string; warnings: unknown }>,
	usdkrwAsOf: string | null
): boolean {
	if (!usdkrwAsOf) return false;
	for (const r of rows) {
		if (r.result !== 'ok') continue;
		const n = parseFeedNote(r.warnings);
		if (!n || n.feed_date !== usdkrwAsOf) continue;
		return n.fb.some((m) => m.k === 'usdkrw' && m.q === 'estimated');
	}
	return false;
}

/**
 * B2 리뷰 M-1: 홈 백업 기록 직전 검사. 보유 종목 최신가 중 추정값(price_snapshots.extra.feed_quality='estimated')이
 * 있거나, 달러 보유가 있는데 지금 환율이 추정값으로 온 것이면 기록하지 않는다(피드의 estimated_price 건너뛰기와 같은 규칙).
 * 확인용 읽기가 실패하면 기록하지 않는 쪽(추정값을 남길 위험보다 하루 빠지는 쪽이 낫다; 피드가 오면 피드가 기록).
 */
async function homeRecordBlocked(
	repo: RepoClient,
	cards: readonly PositionCard[],
	usdkrwAsOf: string | null
): Promise<boolean> {
	const pairs = heldPricePairs(cards);
	const hasUsd = cards.some(
		(c) => c.status === 'holding' && (c.qty ?? 0) > 0 && c.currency === 'USD'
	);
	const [est, flag] = await Promise.all([
		listEstimatedPriceKeys(repo, pairs),
		hasUsd && usdkrwAsOf
			? readFxEstimatedFlags(repo, [usdkrwAsOf])
			: Promise.resolve({ data: new Map<string, boolean>(), missing: false, error: null })
	]);
	if (est.error || flag.error) {
		publicListError('home.trend.estimatedCheck', est.error ?? flag.error, INFO_LOAD_ERROR);
		return true;
	}
	if (est.data.size > 0) return true;
	if (!hasUsd) return false;
	// B12: 환율 기준일의 추정 표시 칸이 true/false로 정해져 있으면 그대로 따른다. 칸이 없거나 null이면 예전처럼 피드 요약(메모)을 본다.
	const decided = usdkrwAsOf ? flag.data.get(usdkrwAsOf) : undefined;
	if (decided !== undefined) return decided;
	const audit = await listFeedAudit(repo, Date.now());
	if (audit.error) {
		publicListError('home.trend.estimatedCheck', audit.error, INFO_LOAD_ERROR);
		return true;
	}
	return fxEstimatedInNotes(audit.data, usdkrwAsOf);
}

/**
 * t500 전체 자산 추이. portfolio_snapshots에 실제로 남은 날만 싣는다(추정·채우기 없음).
 * valuationP가 있고 기록 스위치가 켜져 있으면, 모든 보유 종목 평가금액이 계산될 때만 오늘(KST) 1행을 기록한다.
 * 단, 시세 피드(B1)가 오늘 행을 이미 남겼으면 쓰지 않는다 — 이 홈 기록은 피드가 안 온 날의 백업이다.
 * B2 리뷰: 보유 종목 최신가·환율이 추정값이면 쓰지 않는다(M-1), 쓰기는 피드 행을 덮지 못하는 조건부 쓰기다(B1 L-1).
 * 보유 카드(cardsP)를 못 받으면 추정값 여부를 확인할 수 없으므로 쓰지 않는다.
 * 기록 실패는 서버 로그에만 남기고 읽은 기록은 그대로 보인다. [다시 시도] 경로는 valuationP 없이 읽기만.
 */
export async function loadTrendBlock(
	repo: RepoClient,
	valuationP?: Promise<{ data: ValuationLike | null; error: Error | null }>,
	cardsP?: Promise<PositionsResult>
): Promise<HomeTrendBlock> {
	const [series, recording, valuation] = await Promise.all([
		listPortfolioTrend(repo),
		valuationP ? isAssetTrendRecordingOn(repo) : Promise.resolve(false),
		valuationP ?? Promise.resolve(null)
	]);
	if (series.error) {
		return {
			points: [],
			recording,
			trendError: publicListError('home.trend', series.error, INFO_LOAD_ERROR)
		};
	}
	let points = series.data;
	if (recording && valuation && !valuation.error && cardsP) {
		const today = kstToday();
		const row = snapshotToRecord(valuation.data, today, points);
		const cards = row ? await cardsP : null;
		if (row && cards && !cards.error) {
			// B1: 시세 피드가 이미 오늘 행을 남겼으면 그 값이 우선이다(홈 기록은 피드가 안 온 날의 백업).
			const [feedRow, blocked] = await Promise.all([
				getPortfolioTrendPointOn(repo, today),
				homeRecordBlocked(repo, cards.data, valuation.data?.usdkrwAsOf ?? null)
			]);
			if (feedRow.data?.source === SNAPSHOT_SOURCE_FEED || blocked)
				return { points, recording, trendError: null };
			const res = await recordHomeTrendPoint(repo, row);
			if (res.error) publicListError('home.trend.record', res.error, INFO_LOAD_ERROR);
			else if (res.written)
				points = withToday(points, { as_of: row.as_of, total: row.total_value });
		}
	}
	return { points, recording, trendError: null };
}

/** 오늘(KST)이 KRX 영업일인지. 달력 범위 밖이면 주말만 거른다(휴장일을 모르므로 있다고 가정하지 않는다). */
export function isScheduledDay(today: string): boolean {
	return isInCalendarRange(today) ? isTradingDay('KRX', today) : !isWeekend(today);
}

/**
 * B2 오늘 데이터 도착 현황판. 기존 기록만 읽는다(일간 브리핑·시세 피드/부동산 동기화 감사 기록·re_sync_runs).
 * 읽기 4번을 한꺼번에 하고 판정은 순수 함수(judgeStatus). 한 곳이라도 못 읽으면 그 블록 전체를 오류 상태로 돌려
 * 잘못된 '늦음'을 보이지 않는다(원문 오류는 서버 로그에만).
 */
export async function loadStatusBlock(
	repo: RepoClient,
	now: number = Date.now()
): Promise<HomeStatusBlock> {
	const today = kstDay(now);
	const sinceToday = new Date(Date.parse(`${today}T00:00:00+09:00`)).toISOString();
	const [brief, feed, reAudit, reRuns] = await Promise.all([
		getLatestDailyBrief(repo),
		listFeedAudit(repo, now),
		listReSyncAudit(repo, sinceToday),
		listReSyncRuns(repo)
	]);
	const failed = [
		publicListError('home.status.brief', brief.error, INFO_LOAD_ERROR),
		publicListError('home.status.feed', feed.error, INFO_LOAD_ERROR),
		publicListError('home.status.reAudit', reAudit.error, INFO_LOAD_ERROR),
		publicListError('home.status.reRuns', reRuns.error, INFO_LOAD_ERROR)
	].find((m) => m);
	if (failed) return { ...STATUS_BLOCK_FAILED, today };
	return judgeStatus({
		now,
		scheduled: isScheduledDay(today),
		brief: brief.data,
		feed: feed.data,
		reAudit: reAudit.data,
		reRuns: reRuns.data
	});
}

/** 실패 대체값(그 카드만 오류 상태). */
export const QUEUE_BLOCK_FAILED: HomeQueueBlock = {
	queue: { items: [], total: 0, pendingCount: null },
	queueError: INFO_LOAD_ERROR,
	queueNote: null
};
export const BRIEFINGS_BLOCK_FAILED: HomeBriefingsBlock = {
	recentBriefings: [],
	briefingsError: INFO_LOAD_ERROR
};
export const SERIES_BLOCK_FAILED: HomeSeriesBlock = {
	kospiSeries: [],
	kospiSeriesError: INFO_LOAD_ERROR
};

export const TREND_BLOCK_FAILED: HomeTrendBlock = {
	points: [],
	recording: false,
	trendError: INFO_LOAD_ERROR
};

export const STATUS_BLOCK_FAILED: HomeStatusBlock = {
	today: '',
	lines: [],
	summary: { arrived: 0, total: 0, tone: 'ok', marked: 0 },
	statusError: INFO_LOAD_ERROR
};

export const HOME_BLOCKS = ['queue', 'briefings', 'series', 'trend', 'status'] as const;
export type HomeBlockName = (typeof HOME_BLOCKS)[number];
export function isHomeBlockName(v: string): v is HomeBlockName {
	return (HOME_BLOCKS as readonly string[]).includes(v);
}

/** 카드 하나만 다시 읽기([다시 시도]). reject하지 않는다. */
export function loadHomeBlock(
	repo: RepoClient,
	name: HomeBlockName
): Promise<
	HomeQueueBlock | HomeBriefingsBlock | HomeSeriesBlock | HomeTrendBlock | HomeStatusBlock
> {
	if (name === 'queue') {
		return settle(
			loadQueueBlock(repo, listPositionCards(repo), countHomeQueue(repo)),
			'home.queue.block',
			() => QUEUE_BLOCK_FAILED
		);
	}
	if (name === 'briefings') {
		return settle(loadBriefingsBlock(repo), 'home.briefings.block', () => BRIEFINGS_BLOCK_FAILED);
	}
	if (name === 'trend') {
		return settle(loadTrendBlock(repo), 'home.trend.block', () => TREND_BLOCK_FAILED);
	}
	if (name === 'status') {
		return settle(loadStatusBlock(repo), 'home.status.block', () => STATUS_BLOCK_FAILED);
	}
	return settle(loadSeriesBlock(repo), 'home.kospiSeries.block', () => SERIES_BLOCK_FAILED);
}
