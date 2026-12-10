/**
 * Daily market feed — `submit_daily_market_feed` (scope `market:feed` only).
 * Spec: price-autoload-work/mcp-feed-design.md §2 (gates) / §3-3.
 *
 * Every gate is server-side. Any rejected row ⇒ the call writes nothing (dry_run returns the
 * full report, live throws VALIDATION with one issue per rejected row). Owner always comes from
 * the authenticated key's repo; instrument_id / currency / source / extra are server-decided.
 * No delete path exists (and the DB trigger blocks bot DELETE).
 */
import { z } from 'zod';
import {
	applyMarketFeedWrites,
	writeFxEstimatedFlags,
	type FxFlagWrite,
	listFeedIndicatorWindow,
	listFeedPriceWindow,
	listInstruments,
	FeedRowChangedError,
	type FeedIndicatorRow,
	type FeedPriceInsert,
	type FeedPricePatch,
	type FeedPriceRow,
	type FeedPriceWrite,
	type RepoClient
} from '$lib/server/repo';
import type { InstrumentRow } from '$lib/types/mowa.contract';
import { McpToolError } from '../errors';
import { PRICE_INDICATOR_KEYS } from '../indicatorKeys';
import {
	addDays,
	CALENDAR_EXPIRY_WARN_DAYS,
	daysUntilCalendarEnd,
	isInCalendarRange,
	isRealIsoDate,
	isTradingDay,
	isWeekend,
	kstDate,
	previousTradingDay,
	type MarketCalendarId
} from '../marketCalendar';
import { recordFeedSnapshot, type FeedSnapshotOutcome } from '$lib/server/web/portfolioSnapshot';
import {
	buildQualityNote,
	estimatedFx,
	estimatedTickers,
	feedNotesField,
	qualityField,
	qualityView,
	srcField
} from './feedQuality';
import {
	runFeedAlerts,
	type FeedAlertsOutcome,
	type PushDeps
} from '$lib/server/alerts/feedAlerts';
import { ALERT_STATE_KEY, type AlertPriceInput } from '$lib/server/alerts/priceAlerts';
import { filterToolsByScopes } from '../scopes';
import type { McpAffectedId, McpRuleIssue } from '../types';
import { dbErrorToMcpToolError, unwrapDb } from './db-error';
import {
	registerAuditedTool,
	type ToolHandlerInput,
	type ToolHandlerOutcome,
	type ToolRegistrationContext
} from './register';

/* ----------------------------------------------------------------------------------------- */
/* Constants (design decisions — change only with PM/user sign-off)                          */
/* ----------------------------------------------------------------------------------------- */

export const FEED_TOOL_NAME = 'submit_daily_market_feed';
/** Fixed source for every row the feed writes (user decision, design §2-3). */
export const FEED_SOURCE = 'fm:daily-feed';
/** Backfill rows the feed may also overwrite (design §2-2 덮어쓰기 범위). */
export const BACKFILL_SOURCE = 'notion:daily-brief';
const OVERWRITABLE_SOURCES = new Set<string>([FEED_SOURCE, BACKFILL_SOURCE]);

/** Feed allow-list (design §2-2 종목, initial 8). */
export const FEED_TICKERS = Object.freeze([
	'035420',
	'030200',
	'108490',
	'005380',
	'000660',
	'GOOGL',
	'QBTS',
	'SGOV'
] as const);
/** Investor-flow tickers (KRX five; units = shares). */
export const FLOW_TICKERS = Object.freeze([
	'035420',
	'030200',
	'108490',
	'005380',
	'000660'
] as const);
/** The daily feed carries price keys only (market-flow keys are a separate constant). */
export const FEED_INDICATOR_KEYS = PRICE_INDICATOR_KEYS;
type IndicatorKey = (typeof FEED_INDICATOR_KEYS)[number];

const MAX_MISSING_TICKERS = 1;
const JUMP_LIMIT: Readonly<Record<'KRX' | 'NYSE', number>> = { KRX: 0.3, NYSE: 0.5 };
const CHANGE_PCT_TOLERANCE = 0.3;
const EPS = 1e-9;
/** Lookback for previous closes / existing rows. */
const WINDOW_DAYS = 45;

type IndicatorRule = {
	cal: MarketCalendarId;
	min: number;
	max: number;
	/** kind of day-over-day limit */
	delta: { kind: 'pct'; limit: number } | { kind: 'abs'; limit: number };
	/** delta breach = warning + skip this row instead of rejection */
	deltaSoft?: boolean;
	crossCheck?: boolean;
};

const INDICATOR_RULES: Readonly<Record<IndicatorKey, IndicatorRule>> = {
	kospi: {
		cal: 'KRX',
		min: 1000,
		max: 20000,
		delta: { kind: 'pct', limit: 0.12 },
		crossCheck: true
	},
	kosdaq: {
		cal: 'KRX',
		min: 200,
		max: 3000,
		delta: { kind: 'pct', limit: 0.12 },
		crossCheck: true
	},
	usdkrw: { cal: 'KRX', min: 1200, max: 1500, delta: { kind: 'abs', limit: 25 } },
	ust10y: { cal: 'SIFMA', min: 0.5, max: 15, delta: { kind: 'abs', limit: 0.5 } },
	vix: { cal: 'NYSE', min: 5, max: 100, delta: { kind: 'pct', limit: 0.6 }, deltaSoft: true }
};

/** Rule ids (R-FEED-*) — referenced by tests and docs. */
export const FEED_RULES = {
	schema: 'R-FEED-01',
	date: 'R-FEED-02',
	asOf: 'R-FEED-03',
	calendar: 'R-FEED-04',
	ticker: 'R-FEED-05',
	coverage: 'R-FEED-06',
	jump: 'R-FEED-07',
	crossCheck: 'R-FEED-08',
	repeat: 'R-FEED-09',
	indicator: 'R-FEED-10',
	flows: 'R-FEED-11',
	overwrite: 'R-FEED-12',
	correction: 'R-FEED-13',
	feedId: 'R-FEED-14',
	warnCalendarExpiry: 'R-FEED-20',
	warnNoPrev: 'R-FEED-21',
	warnGap: 'R-FEED-22',
	warnVixSkip: 'R-FEED-23',
	warnDryRunOutOfRange: 'R-FEED-24',
	warnNullPct: 'R-FEED-25',
	warnNoBaselineSkip: 'R-FEED-26',
	missingDates: 'R-FEED-27',
	auditSummary: 'R-FEED-30',
	auditIntent: 'R-FEED-31',
	auditFailed: 'R-FEED-32',
	partialWrite: 'R-FEED-33',
	conflict: 'R-FEED-34',
	snapshotFailed: 'R-FEED-35',
	qualitySummary: 'R-FEED-36',
	fxFlagFailed: 'R-FEED-37'
} as const;

/* ----------------------------------------------------------------------------------------- */
/* Input schema (zod strict — unknown keys rejected at every level)                          */
/* ----------------------------------------------------------------------------------------- */

/** Decimal places of the shortest round-trip repr (JSON numbers arrive that way) — exact, no epsilon. */
function decimalPlaces(n: number): number {
	const s = String(Math.abs(n));
	const [mant = '', exp = '0'] = s.split('e');
	const frac = (mant.split('.')[1] ?? '').length;
	return Math.max(0, frac - Number(exp));
}

function maxDecimals(places: number) {
	return (n: number) => Number.isFinite(n) && decimalPlaces(n) <= places;
}

const isoDate = z
	.string()
	.max(10)
	.refine((v) => isRealIsoDate(v), { message: 'must be a real ISO date YYYY-MM-DD' });
const tickerStr = z
	.string()
	.min(1)
	.max(12)
	.regex(/^[A-Z0-9]{1,12}$/, 'ticker must be A-Z/0-9 only');
const closeNum = z
	.number()
	.finite()
	.positive()
	.max(1e9)
	.refine(maxDecimals(6), { message: 'at most 6 decimal places' });
const changePct = z
	.number()
	.finite()
	.min(-35)
	.max(35)
	.refine(maxDecimals(3), { message: 'change_pct: at most 3 decimal places' });
const sharesInt = z.number().int().min(-1e9).max(1e9);

export const feedPriceItemSchema = z.strictObject({
	ticker: tickerStr,
	as_of: isoDate,
	close: closeNum,
	change_pct: changePct,
	/** B2 선택: 대체·추정 표시(없으면 primary와 같다) */
	quality: qualityField,
	src: srcField
});

export const feedIndicatorItemSchema = z.strictObject({
	key: z.enum(FEED_INDICATOR_KEYS),
	as_of: isoDate,
	value: z
		.number()
		.finite()
		.min(-1e6)
		.max(1e6)
		.refine(maxDecimals(6), { message: 'at most 6 decimal places' }),
	change_pct: changePct.optional(),
	basis: z.literal('seoul_1530').optional(),
	quality: qualityField,
	src: srcField
});

export const feedFlowItemSchema = z.strictObject({
	ticker: tickerStr,
	base_date: isoDate,
	foreign_shares: sharesInt,
	inst_shares: sharesInt,
	status: z.enum(['confirmed', 'provisional']),
	src: z
		.string()
		.min(1)
		.max(32)
		.regex(/^[A-Za-z0-9_.:-]+$/, 'src: letters, digits, _ . : - only')
});

export const feedInputShape = {
	feed_date: isoDate,
	feed_id: z
		.string()
		.max(16)
		.regex(/^fm-\d{8}-[1-9]$/, 'feed_id must match fm-YYYYMMDD-N (N 1-9)'),
	dry_run: z.boolean(),
	prices: z.array(feedPriceItemSchema).max(20).optional(),
	indicators: z.array(feedIndicatorItemSchema).max(10).optional(),
	flows: z.array(feedFlowItemSchema).max(20).optional(),
	corrections: z
		.array(z.union([feedPriceItemSchema, feedIndicatorItemSchema]))
		.max(20)
		.optional(),
	/** B2 선택: 사람이 읽는 사정 메모(≤5개, 각 ≤120자). 감사 요약에만 남는다. */
	notes: feedNotesField
};

export const feedInputSchema = z.strictObject(feedInputShape);
export type FeedInput = z.infer<typeof feedInputSchema>;
type PriceItem = z.infer<typeof feedPriceItemSchema>;
type IndicatorItem = z.infer<typeof feedIndicatorItemSchema>;
type FlowItem = z.infer<typeof feedFlowItemSchema>;

/* ----------------------------------------------------------------------------------------- */
/* Plan types                                                                                */
/* ----------------------------------------------------------------------------------------- */

export type FeedRejection = { row: string; rule: string; message: string };

type PriceValues = {
	close: number;
	change_pct: number | null;
	currency: string;
	source: string | null;
};

type PriceOp = {
	kind: 'insert' | 'update';
	key: string;
	field: string;
	instrumentId: string;
	ticker: string;
	asOf: string;
	existing: FeedPriceRow | null;
	price?: {
		close: number;
		change_pct: number;
		currency: 'KRW' | 'USD';
		correction: boolean;
		/** B2: 대체·추정일 때만(primary는 저장하지 않는다) */
		quality?: 'fallback' | 'estimated';
		src?: string;
	};
	flow?: { foreign: number; inst: number; status: string; src: string };
	marker?: boolean;
	/** carries this call's indicator lock stamps (M2) */
	indStamp?: boolean;
	/** price values already equal (counted in `unchanged` unless something else is written) */
	noop?: boolean;
};

type IndicatorOp = {
	kind: 'insert' | 'update';
	field: string;
	key: IndicatorKey;
	asOf: string;
	value: number;
	change_pct: number | null;
	before: FeedIndicatorRow | null;
	correction: boolean;
	/** change_pct was derived by the server (input omitted it) */
	changeComputed?: boolean;
};

/** Indicator lock stamp kept in price rows' extra.feed_inds (no column on market_indicators). */
export type IndStamp = { feed_id: string; k: string; v: number };

export type FeedPlan = {
	rejected: FeedRejection[];
	warnings: McpRuleIssue[];
	priceOps: PriceOp[];
	indicatorOps: IndicatorOp[];
	/**
	 * B12: market_indicators.estimated 칸에 적을 usdkrw 표시(날짜별). 쓴 행: 추정 표시면 true, 표시 없이 새로 들어왔거나 값이 바뀌면 false.
	 * 변경 없음으로 넘긴 행은 추정 표시가 붙어 온 경우만 true(표시를 지우지 않는다 = 같은 날 요약 중 하나라도 추정이면 추정).
	 */
	fxFlags: FxFlagWrite[];
	unchanged: number;
	skipped: string[];
	correctionsApplied: boolean;
	/** Trading days with no stored data that explain a gap-related rejection/skip/warning. */
	missingDates: string[];
};

export type FeedState = {
	now: number;
	instruments: InstrumentRow[];
	priceRows: FeedPriceRow[];
	indicatorRows: FeedIndicatorRow[];
};

/* ----------------------------------------------------------------------------------------- */
/* Helpers                                                                                   */
/* ----------------------------------------------------------------------------------------- */

function sideOfMarket(market: string): 'KRX' | 'NYSE' | null {
	if (market === 'KRX') return 'KRX';
	if (['NASDAQ', 'NYSE', 'NYSEARCA', 'AMEX'].includes(market)) return 'NYSE';
	return null;
}

function sideOfTicker(ticker: string): 'KRX' | 'NYSE' {
	return /^\d{6}$/.test(ticker) ? 'KRX' : 'NYSE';
}

function near(a: number | null | undefined, b: number | null | undefined, eps = 1e-6): boolean {
	if (a === null || a === undefined || b === null || b === undefined) return a == b;
	return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
}

function fmt(n: number, digits = 4): string {
	return Number.isFinite(n) ? String(Number(n.toFixed(digits))) : String(n);
}

/** Trading days strictly between `older` and `newer` for a calendar. */
function tradingDaysStrictlyBetween(cal: MarketCalendarId, older: string, newer: string): string[] {
	const out: string[] = [];
	for (let d = addDays(older, 1); d < newer && out.length < 20; d = addDays(d, 1)) {
		if (isInCalendarRange(d) && isTradingDay(cal, d)) out.push(d);
	}
	return out;
}

type CorrectionMarker = { feed_date: string; feed_id: string };

function markersOf(extra: Record<string, unknown>): CorrectionMarker[] {
	const raw = extra.feed_corrections;
	if (!Array.isArray(raw)) return [];
	return raw.filter(
		(m): m is CorrectionMarker =>
			!!m &&
			typeof m === 'object' &&
			typeof (m as CorrectionMarker).feed_date === 'string' &&
			typeof (m as CorrectionMarker).feed_id === 'string'
	);
}

function indStampsOf(extra: Record<string, unknown>): IndStamp[] {
	const raw = extra.feed_inds;
	if (!Array.isArray(raw)) return [];
	return raw.filter(
		(m): m is IndStamp =>
			!!m &&
			typeof m === 'object' &&
			typeof (m as IndStamp).feed_id === 'string' &&
			typeof (m as IndStamp).k === 'string' &&
			typeof (m as IndStamp).v === 'number'
	);
}

type StoredFlow = { status?: string; feed_date?: string; feed_id?: string };

function flowsOf(extra: Record<string, unknown>): StoredFlow | null {
	const f = extra.flows;
	return f && typeof f === 'object' && !Array.isArray(f) ? (f as StoredFlow) : null;
}

/** Expected as_of for a market calendar on this feed_date (design §2-2 기대 as_of). */
function expectedAsOf(cal: MarketCalendarId, feedDate: string): string | null {
	if (cal === 'KRX') {
		return isInCalendarRange(feedDate) && isTradingDay('KRX', feedDate) ? feedDate : null;
	}
	return previousTradingDay(cal, feedDate);
}

/** Correction target: the trading day immediately before the normal expected as_of. */
function correctionAsOf(cal: MarketCalendarId, feedDate: string): string | null {
	if (cal === 'KRX') return previousTradingDay('KRX', feedDate);
	const base = previousTradingDay(cal, feedDate);
	return base ? previousTradingDay(cal, base) : null;
}

/* ----------------------------------------------------------------------------------------- */
/* Gate evaluation (pure — unit-testable without a database)                                 */
/* ----------------------------------------------------------------------------------------- */

export function planFeed(input: FeedInput, state: FeedState): FeedPlan {
	const rejected: FeedRejection[] = [];
	const warnings: McpRuleIssue[] = [];
	const skipped: string[] = [];
	const reject = (row: string, rule: string, message: string) =>
		rejected.push({ row, rule, message });
	const warn = (rule: string, message: string, field?: string) =>
		warnings.push({ rule, message, ...(field ? { field } : {}) });

	const gapDates = new Set<string>();
	const { feed_date: feedDate, feed_id: feedId, dry_run: dryRun } = input;
	const prices = input.prices ?? [];
	const indicators = input.indicators ?? [];
	const flows = input.flows ?? [];
	const corrections = input.corrections ?? [];

	// --- feed-level date gates -------------------------------------------------------------
	const today = kstDate(state.now);
	const yesterday = addDays(today, -1);
	if (feedDate !== today && feedDate !== yesterday) {
		const noData =
			isInCalendarRange(feedDate) &&
			!isWeekend(feedDate) &&
			(isTradingDay('KRX', feedDate) || isTradingDay('NYSE', feedDate)) &&
			!state.priceRows.some((r) => r.as_of === feedDate);
		if (noData) gapDates.add(feedDate);
		reject(
			'feed_date',
			FEED_RULES.date,
			`feed_date must be today (${today}) or yesterday (${yesterday}) in KST${noData ? `; ${feedDate} has no stored data and the feed does not backfill (PM one-off backfill)` : ''}`
		);
	}
	if (isWeekend(feedDate)) reject('feed_date', FEED_RULES.date, 'feed_date falls on a weekend');
	if (feedId.slice(3, 11) !== feedDate.replaceAll('-', '')) {
		reject('feed_id', FEED_RULES.date, 'feed_id date must equal feed_date');
	}
	const inRange =
		isInCalendarRange(feedDate) &&
		previousTradingDay('NYSE', feedDate) !== null &&
		correctionAsOf('NYSE', feedDate) !== null;
	if (!inRange) {
		if (dryRun) {
			warn(
				FEED_RULES.warnDryRunOutOfRange,
				'feed_date is outside the server holiday calendar; dry_run only'
			);
		} else {
			reject(
				'feed_date',
				FEED_RULES.calendar,
				'feed_date is outside the server holiday calendar; live writes refused'
			);
		}
	} else if (daysUntilCalendarEnd(feedDate) <= CALENDAR_EXPIRY_WARN_DAYS) {
		warn(
			FEED_RULES.warnCalendarExpiry,
			`server holiday calendar ends in ${daysUntilCalendarEnd(feedDate)} days; ask develop to extend it`
		);
	}

	// --- reference data ----------------------------------------------------------------------
	const instByTicker = new Map<string, InstrumentRow>();
	for (const i of state.instruments) {
		if (!i.archived_at) instByTicker.set(i.ticker, i);
	}
	const rowsByInst = new Map<string, FeedPriceRow[]>();
	for (const r of state.priceRows) {
		const list = rowsByInst.get(r.instrument_id) ?? [];
		list.push(r);
		rowsByInst.set(r.instrument_id, list);
	}
	for (const list of rowsByInst.values()) list.sort((a, b) => a.as_of.localeCompare(b.as_of));
	const indRowsByKey = new Map<string, FeedIndicatorRow[]>();
	for (const r of state.indicatorRows) {
		const list = indRowsByKey.get(r.key) ?? [];
		list.push(r);
		indRowsByKey.set(r.key, list);
	}
	for (const list of indRowsByKey.values()) list.sort((a, b) => a.as_of.localeCompare(b.as_of));

	// M3: baselines see this call's accepted corrections (corrections are evaluated first).
	const priceOverlay = new Map<string, { close: number; change_pct: number | null }>();
	const indOverlay = new Map<string, { value: number; change_pct: number | null }>();
	const backdated = feedDate !== today;
	const allStamps = state.priceRows.flatMap((r) => indStampsOf(r.extra));

	const priceAt = (instId: string, asOf: string) =>
		(rowsByInst.get(instId) ?? []).find((r) => r.as_of === asOf) ?? null;
	const priceBefore = (instId: string, asOf: string) => {
		const list = (rowsByInst.get(instId) ?? []).filter((r) => r.as_of < asOf);
		const row = list.length ? list[list.length - 1]! : null;
		const o = row ? priceOverlay.get(`${instId}|${row.as_of}`) : undefined;
		return row && o ? { ...row, close: o.close, change_pct: o.change_pct } : row;
	};
	const indAt = (key: string, asOf: string) =>
		(indRowsByKey.get(key) ?? []).find((r) => r.as_of === asOf) ?? null;
	const indBefore = (key: string, asOf: string) => {
		const list = (indRowsByKey.get(key) ?? []).filter((r) => r.as_of < asOf);
		const row = list.length ? list[list.length - 1]! : null;
		const o = row ? indOverlay.get(`${key}|${row.as_of}`) : undefined;
		return row && o ? { ...row, value: o.value, change_pct: o.change_pct } : row;
	};

	// Corrections already applied for this feed_date by another feed_id (once per feed_date).
	const priorCorrection = state.priceRows
		.flatMap((r) => markersOf(r.extra))
		.find((m) => m.feed_date === feedDate && m.feed_id !== feedId);

	const priceOps = new Map<string, PriceOp>();
	const indicatorOps: IndicatorOp[] = [];
	const fxFlags: FxFlagWrite[] = [];
	let unchanged = 0;

	// --- prices (normal + corrections) -------------------------------------------------------
	const seenPrice = new Set<string>();
	const skippedTickers = new Set<string>();
	const evalPrice = (item: PriceItem, field: string, correction: boolean) => {
		const dupKey = `${item.ticker}|${item.as_of}`;
		if (seenPrice.has(dupKey)) {
			reject(field, FEED_RULES.schema, `duplicate row for ${item.ticker} ${item.as_of}`);
			return;
		}
		seenPrice.add(dupKey);
		if (!(FEED_TICKERS as readonly string[]).includes(item.ticker)) {
			reject(field, FEED_RULES.ticker, `ticker ${item.ticker} is not in the feed allow-list`);
			return;
		}
		const inst = instByTicker.get(item.ticker);
		if (!inst || (inst.asset_type !== 'stock' && inst.asset_type !== 'etf')) {
			reject(
				field,
				FEED_RULES.ticker,
				`ticker ${item.ticker} is not an active stock/etf instrument of this owner`
			);
			return;
		}
		const side = sideOfMarket(inst.market);
		if (!side) {
			reject(field, FEED_RULES.ticker, `ticker ${item.ticker} market ${inst.market} is not fed`);
			return;
		}
		if (!isTradingDay(side, item.as_of)) {
			reject(field, FEED_RULES.asOf, `${side} is closed on ${item.as_of}`);
			return;
		}
		const expected = correction ? correctionAsOf(side, feedDate) : expectedAsOf(side, feedDate);
		if (expected === null) {
			reject(
				field,
				correction ? FEED_RULES.correction : FEED_RULES.asOf,
				correction
					? 'no previous trading day in calendar range'
					: `${side} has no trading session for feed_date ${feedDate}`
			);
			return;
		}
		if (item.as_of !== expected) {
			if (correction) {
				reject(
					field,
					FEED_RULES.correction,
					`corrections may only target the previous trading day ${expected}`
				);
			} else {
				reject(
					field,
					FEED_RULES.asOf,
					`as_of must be ${expected} for ${side} on feed_date ${feedDate} (older rows only via corrections, previous trading day only)`
				);
			}
			return;
		}
		const existing = priceAt(inst.id, item.as_of);
		if (correction) {
			if (!existing) {
				gapDates.add(item.as_of);
				reject(
					field,
					FEED_RULES.correction,
					`no existing row to correct for ${item.ticker} ${item.as_of} (missing date ${item.as_of}; the feed does not backfill)`
				);
				return;
			}
			const alreadyEqual =
				near(existing.close, item.close) &&
				near(existing.change_pct, item.change_pct, 1e-9) &&
				existing.currency === (side === 'KRX' ? 'KRW' : 'USD');
			if (alreadyEqual) {
				// Re-sent correction that is already in place: no-op, not a second correction.
				unchanged += 1;
				return;
			}
			if (priorCorrection) {
				reject(
					field,
					FEED_RULES.correction,
					`corrections for feed_date ${feedDate} were already applied by ${priorCorrection.feed_id}`
				);
				return;
			}
		}
		if (existing && !OVERWRITABLE_SOURCES.has(existing.source ?? '')) {
			reject(
				field,
				FEED_RULES.overwrite,
				`existing row source '${existing.source ?? 'manual'}' may not be overwritten by the feed`
			);
			return;
		}
		if (
			backdated &&
			!correction &&
			existing &&
			existing.source === FEED_SOURCE &&
			existing.extra.feed_id !== feedId &&
			!(
				near(existing.close, item.close) &&
				near(existing.change_pct, item.change_pct, 1e-9) &&
				existing.currency === (side === 'KRX' ? 'KRW' : 'USD')
			)
		) {
			// M1: an earlier feed_date can only be changed by corrections[] (once per feed_date),
			// never by re-sending it as normal rows under a new feed_id.
			reject(
				field,
				FEED_RULES.correction,
				`${item.ticker} ${item.as_of} was already written by ${String(existing.extra.feed_id ?? 'another feed')} for past feed_date ${feedDate}; changes go through corrections (once per feed_date)`
			);
			return;
		}
		const prev = priceBefore(inst.id, item.as_of);
		const prevTd = previousTradingDay(side, item.as_of);
		if (!prev) {
			// L3: no baseline ⇒ no jump/cross-check possible. A normal row is SKIPPED (explicit
			// R-FEED-26, the rest of the feed proceeds; coverage counts it as missing); a correction
			// is refused. First rows for a new ticker come from the manual seed path.
			if (prevTd) gapDates.add(prevTd);
			const why = `${item.ticker}: no previous close within ${WINDOW_DAYS} days to check against (missing ${prevTd ?? 'earlier'}); seed the first row manually`;
			if (correction) {
				reject(field, FEED_RULES.jump, `${why}; correction refused`);
			} else {
				warn(FEED_RULES.warnNoBaselineSkip, `${why}; row skipped`, field);
				skipped.push(field);
				skippedTickers.add(item.ticker);
			}
			return;
		} else {
			const ratio = item.close / prev.close - 1;
			if (Math.abs(ratio) > JUMP_LIMIT[side] + EPS) {
				reject(
					field,
					FEED_RULES.jump,
					`${item.ticker}: close ${item.close} moves ${fmt(ratio * 100, 2)}% vs previous close ${prev.close} (${prev.as_of}); limit ±${JUMP_LIMIT[side] * 100}%`
				);
				return;
			}
			if (prev.as_of === prevTd) {
				const computed = ratio * 100;
				if (Math.abs(computed - item.change_pct) > CHANGE_PCT_TOLERANCE + EPS) {
					reject(
						field,
						FEED_RULES.crossCheck,
						`${item.ticker}: change_pct ${item.change_pct} differs from computed ${fmt(computed, 3)} by more than ${CHANGE_PCT_TOLERANCE}%p`
					);
					return;
				}
				if (side === 'KRX' && near(item.close, prev.close) && item.change_pct !== 0) {
					reject(
						field,
						FEED_RULES.repeat,
						`${item.ticker}: close equals previous close but change_pct is ${item.change_pct} (holiday repeat?)`
					);
					return;
				}
			} else {
				const holes = tradingDaysStrictlyBetween(side, prev.as_of, item.as_of);
				holes.forEach((d) => gapDates.add(d));
				warn(
					FEED_RULES.warnGap,
					`${item.ticker}: previous close is from ${prev.as_of} (gap; missing ${holes.join(', ') || 'none'}); change_pct cross-check skipped`,
					field
				);
			}
		}
		const currency: 'KRW' | 'USD' = side === 'KRX' ? 'KRW' : 'USD';
		if (existing) {
			const same =
				near(existing.close, item.close) &&
				near(existing.change_pct, item.change_pct, 1e-9) &&
				existing.currency === currency;
			if (!same && existing.source === FEED_SOURCE && existing.extra.feed_id === feedId) {
				reject(
					field,
					FEED_RULES.feedId,
					`${feedId} already wrote different values for ${item.ticker} ${item.as_of}; use a new feed_id`
				);
				return;
			}
			// B2 리뷰(M-1): 값은 같아도 대체·추정 표시가 바뀌면(예: 추정값을 보낸 뒤 같은 값이 실제로 확인됨) 가격 행을
			// 다시 써서 extra.feed_quality를 맞춘다. 홈 백업 기록은 이 표시를 보고 추정값으로 기록하지 않는다.
			const nextQuality =
				item.quality === 'fallback' || item.quality === 'estimated' ? item.quality : undefined;
			const prevQuality =
				existing.extra.feed_quality === 'fallback' || existing.extra.feed_quality === 'estimated'
					? existing.extra.feed_quality
					: undefined;
			const qualityChanged = prevQuality !== nextQuality;
			if (same && !qualityChanged) {
				unchanged += 1;
				if (!correction) {
					priceOps.set(`${inst.id}|${item.as_of}`, {
						kind: 'update',
						key: `${item.ticker}|${item.as_of}`,
						field,
						instrumentId: inst.id,
						ticker: item.ticker,
						asOf: item.as_of,
						existing,
						noop: true
					});
				}
				return;
			}
		}
		priceOps.set(`${inst.id}|${item.as_of}`, {
			kind: existing ? 'update' : 'insert',
			key: `${item.ticker}|${item.as_of}`,
			field,
			instrumentId: inst.id,
			ticker: item.ticker,
			asOf: item.as_of,
			existing,
			price: {
				close: item.close,
				change_pct: item.change_pct,
				currency,
				correction,
				...(item.quality === 'fallback' || item.quality === 'estimated'
					? { quality: item.quality }
					: {}),
				...(item.src ? { src: item.src } : {})
			}
		});
		if (correction) {
			priceOverlay.set(`${inst.id}|${item.as_of}`, {
				close: item.close,
				change_pct: item.change_pct
			});
		}
	};

	// --- indicators (normal + corrections) -----------------------------------------------------
	const seenInd = new Set<string>();
	const evalIndicator = (item: IndicatorItem, field: string, correction: boolean) => {
		const dupKey = `${item.key}|${item.as_of}`;
		if (seenInd.has(dupKey)) {
			reject(field, FEED_RULES.schema, `duplicate row for ${item.key} ${item.as_of}`);
			return;
		}
		seenInd.add(dupKey);
		const rule = INDICATOR_RULES[item.key];
		if (item.key === 'usdkrw' && item.basis !== 'seoul_1530') {
			reject(
				field,
				FEED_RULES.indicator,
				'usdkrw requires basis "seoul_1530" (Seoul 15:30 close only)'
			);
			return;
		}
		if (item.key !== 'usdkrw' && item.basis !== undefined) {
			reject(field, FEED_RULES.indicator, `basis is only accepted for usdkrw`);
			return;
		}
		if (!isTradingDay(rule.cal, item.as_of)) {
			reject(field, FEED_RULES.asOf, `${rule.cal} is closed on ${item.as_of}`);
			return;
		}
		const expected = correction
			? correctionAsOf(rule.cal, feedDate)
			: expectedAsOf(rule.cal, feedDate);
		if (expected === null || item.as_of !== expected) {
			reject(
				field,
				correction ? FEED_RULES.correction : FEED_RULES.asOf,
				expected === null
					? `${item.key}: no ${correction ? 'previous ' : ''}session for feed_date ${feedDate}`
					: correction
						? `corrections may only target the previous trading day ${expected}`
						: `${item.key}: as_of must be ${expected} on feed_date ${feedDate}`
			);
			return;
		}
		if (item.value < rule.min || item.value > rule.max) {
			reject(
				field,
				FEED_RULES.indicator,
				`${item.key} ${item.value} outside ${rule.min}–${rule.max}`
			);
			return;
		}
		const existing = indAt(item.key, item.as_of);
		if (correction) {
			if (!existing) {
				gapDates.add(item.as_of);
				reject(
					field,
					FEED_RULES.correction,
					`no existing row to correct for ${item.key} ${item.as_of} (missing date ${item.as_of}; the feed does not backfill)`
				);
				return;
			}
			if (
				near(existing.value, item.value) &&
				(item.change_pct === undefined || near(existing.change_pct, item.change_pct, 1e-9))
			) {
				unchanged += 1;
				return;
			}
			if (priorCorrection) {
				reject(
					field,
					FEED_RULES.correction,
					`corrections for feed_date ${feedDate} were already applied by ${priorCorrection.feed_id}`
				);
				return;
			}
		}
		if (existing && !OVERWRITABLE_SOURCES.has(existing.source ?? '')) {
			reject(
				field,
				FEED_RULES.overwrite,
				`existing ${item.key} row source '${existing.source ?? 'manual'}' may not be overwritten by the feed`
			);
			return;
		}
		if (existing && existing.source === FEED_SOURCE) {
			// M2: indicators have no feed_id column — the lock lives in price rows' extra.feed_inds.
			const here = `${item.key}|${item.as_of}`;
			const mine = allStamps.filter((st) => st.k === here && st.feed_id === feedId);
			const differs = !near(existing.value, item.value);
			if (differs && mine.some((st) => !near(st.v, item.value))) {
				reject(
					field,
					FEED_RULES.feedId,
					`${feedId} already wrote a different ${item.key} for ${item.as_of}; use a new feed_id`
				);
				return;
			}
			if (differs && backdated && !correction && mine.length === 0) {
				reject(
					field,
					FEED_RULES.correction,
					`${item.key} ${item.as_of} was already written by the feed for past feed_date ${feedDate}; changes go through corrections (once per feed_date)`
				);
				return;
			}
		}
		const prev = indBefore(item.key, item.as_of);
		if (!prev) {
			warn(
				FEED_RULES.warnNoPrev,
				`${item.key}: no previous value; day-over-day check skipped`,
				field
			);
		} else {
			const breach =
				rule.delta.kind === 'abs'
					? Math.abs(item.value - prev.value) > rule.delta.limit + EPS
					: Math.abs(item.value / prev.value - 1) > rule.delta.limit + EPS;
			if (breach) {
				const msg =
					rule.delta.kind === 'abs'
						? `${item.key} ${item.value} moves ${fmt(item.value - prev.value)} vs previous ${prev.value} (${prev.as_of}); limit ±${rule.delta.limit}`
						: `${item.key} ${item.value} moves ${fmt((item.value / prev.value - 1) * 100, 2)}% vs previous ${prev.value} (${prev.as_of}); limit ±${rule.delta.limit * 100}%`;
				if (rule.deltaSoft) {
					warn(FEED_RULES.warnVixSkip, `${msg} — row skipped`, field);
					skipped.push(field);
					return;
				}
				reject(field, FEED_RULES.indicator, msg);
				return;
			}
			if (
				rule.crossCheck &&
				item.change_pct !== undefined &&
				prev.as_of === previousTradingDay(rule.cal, item.as_of)
			) {
				const computed = (item.value / prev.value - 1) * 100;
				if (Math.abs(computed - item.change_pct) > CHANGE_PCT_TOLERANCE + EPS) {
					reject(
						field,
						FEED_RULES.crossCheck,
						`${item.key}: change_pct ${item.change_pct} differs from computed ${fmt(computed, 3)} by more than ${CHANGE_PCT_TOLERANCE}%p`
					);
					return;
				}
			}
		}
		// L2: never leave change_pct silently NULL — derive it when the input omitted it and a
		// previous-session value exists; otherwise record an explicit NULL (and say so).
		let changePctVal: number | null = item.change_pct ?? null;
		let changeComputed = false;
		if (changePctVal === null && prev && prev.as_of === previousTradingDay(rule.cal, item.as_of)) {
			changePctVal = Number(((item.value / prev.value - 1) * 100).toFixed(3));
			changeComputed = true;
		}
		if (
			existing &&
			near(existing.value, item.value) &&
			(changePctVal === null || near(existing.change_pct, changePctVal, 1e-9))
		) {
			unchanged += 1;
			if (item.key === 'usdkrw' && item.quality === 'estimated')
				fxFlags.push({ as_of: item.as_of, estimated: true });
			return;
		}
		if (changePctVal === null) {
			warn(
				FEED_RULES.warnNullPct,
				`${item.key}: change_pct not provided and not derivable; recorded as explicit NULL`,
				field
			);
		}
		if (item.key === 'usdkrw') {
			// 이 호출이 방금 쓰는 행이라 feed_id 조건을 붙인다(그 사이 다른 호출이 덮었으면 이 표시는 적히지 않는다; B12 L-1)
			if (item.quality === 'estimated')
				fxFlags.push({ as_of: item.as_of, estimated: true, feed_id: feedId });
			else if (!existing || !near(existing.value, item.value))
				fxFlags.push({ as_of: item.as_of, estimated: false, feed_id: feedId });
		}
		indicatorOps.push({
			kind: existing ? 'update' : 'insert',
			field,
			key: item.key,
			asOf: item.as_of,
			value: item.value,
			change_pct: changePctVal,
			before: existing,
			correction,
			changeComputed
		});
		if (correction)
			indOverlay.set(`${item.key}|${item.as_of}`, { value: item.value, change_pct: changePctVal });
	};

	// Order matters (M3): corrections first so today's rows are checked against the corrected
	// baseline, then today's prices, coverage, indicators.
	corrections.forEach((c, i) => {
		const field = `corrections[${i}]`;
		if ('ticker' in c) evalPrice(c, field, true);
		else evalIndicator(c, field, true);
	});

	prices.forEach((p, i) => evalPrice(p, `prices[${i}]`, false));

	// --- coverage ------------------------------------------------------------------------------
	const krxOpen = expectedAsOf('KRX', feedDate) !== null;
	const usOpen = expectedAsOf('NYSE', feedDate) !== null;
	const expectedTickers = FEED_TICKERS.filter((t) => {
		const inst = instByTicker.get(t);
		const side = inst ? (sideOfMarket(inst.market) ?? sideOfTicker(t)) : sideOfTicker(t);
		return side === 'KRX' ? krxOpen : usOpen;
	});
	const present = new Set(prices.filter((p) => !skippedTickers.has(p.ticker)).map((p) => p.ticker));
	const missing = expectedTickers.filter((t) => !present.has(t));
	if (expectedTickers.length > 0 && missing.length > MAX_MISSING_TICKERS) {
		reject(
			'prices',
			FEED_RULES.coverage,
			`coverage: ${expectedTickers.length - missing.length}/${expectedTickers.length} expected tickers; missing ${missing.join(', ')} (at most ${MAX_MISSING_TICKERS} may be missing)`
		);
	}

	indicators.forEach((it, i) => evalIndicator(it, `indicators[${i}]`, false));

	// --- flows --------------------------------------------------------------------------------
	const seenFlow = new Set<string>();
	const krxToday = expectedAsOf('KRX', feedDate);
	const krxPrev = previousTradingDay('KRX', feedDate);
	flows.forEach((f: FlowItem, i) => {
		const field = `flows[${i}]`;
		const dupKey = `${f.ticker}|${f.base_date}`;
		if (seenFlow.has(dupKey)) {
			reject(field, FEED_RULES.schema, `duplicate flow row for ${f.ticker} ${f.base_date}`);
			return;
		}
		seenFlow.add(dupKey);
		if (!(FLOW_TICKERS as readonly string[]).includes(f.ticker)) {
			reject(field, FEED_RULES.flows, `flows accepted only for ${FLOW_TICKERS.join(', ')}`);
			return;
		}
		const inst = instByTicker.get(f.ticker);
		if (!inst || inst.market !== 'KRX') {
			reject(
				field,
				FEED_RULES.ticker,
				`ticker ${f.ticker} is not an active KRX instrument of this owner`
			);
			return;
		}
		if (f.base_date !== krxToday && f.base_date !== krxPrev) {
			reject(
				field,
				FEED_RULES.flows,
				`base_date must be a KRX trading day: ${[krxPrev, krxToday].filter(Boolean).join(' or ')}`
			);
			return;
		}
		const opKey = `${inst.id}|${f.base_date}`;
		const pending = priceOps.get(opKey);
		const existing = priceAt(inst.id, f.base_date);
		if (!existing && !(pending && pending.kind === 'insert')) {
			gapDates.add(f.base_date);
			reject(
				field,
				FEED_RULES.flows,
				`no price row for ${f.ticker} ${f.base_date} (missing date ${f.base_date}); flows only update an existing price row`
			);
			return;
		}
		if (existing && !OVERWRITABLE_SOURCES.has(existing.source ?? '')) {
			reject(
				field,
				FEED_RULES.overwrite,
				`existing row source '${existing.source ?? 'manual'}' may not be overwritten by the feed`
			);
			return;
		}
		const prevFlow = existing ? flowsOf(existing.extra) : null;
		if (existing && prevFlow) {
			const sameValues =
				near(existing.foreign_net_buy, f.foreign_shares) &&
				near(existing.inst_net_buy, f.inst_shares);
			if (!(sameValues && prevFlow.status === f.status) && prevFlow.feed_id === feedId) {
				reject(
					field,
					FEED_RULES.feedId,
					`${feedId} already wrote different flows for ${f.ticker} ${f.base_date}; use a new feed_id`
				);
				return;
			}
			if (prevFlow.status === 'confirmed' && f.status === 'provisional') {
				reject(
					field,
					FEED_RULES.flows,
					`${f.ticker} ${f.base_date} is already confirmed; provisional cannot replace it`
				);
				return;
			}
			if (sameValues && prevFlow.status === f.status) {
				unchanged += 1;
				return;
			}
			if (prevFlow.status === 'confirmed' && prevFlow.feed_date !== feedDate) {
				reject(
					field,
					FEED_RULES.flows,
					`${f.ticker} ${f.base_date} confirmed flows are locked (set on ${prevFlow.feed_date ?? 'unknown'})`
				);
				return;
			}
		}
		const flow = { foreign: f.foreign_shares, inst: f.inst_shares, status: f.status, src: f.src };
		if (pending) {
			pending.flow = flow;
			return;
		}
		priceOps.set(opKey, {
			kind: 'update',
			key: `${f.ticker}|${f.base_date}`,
			field,
			instrumentId: inst.id,
			ticker: f.ticker,
			asOf: f.base_date,
			existing,
			flow
		});
	});

	// --- correction marker (once per feed_date, survives later rewrites) ----------------------
	const correctionsApplied =
		[...priceOps.values()].some((op) => op.price?.correction) ||
		indicatorOps.some((op) => op.correction);
	if (correctionsApplied) {
		for (const op of priceOps.values()) {
			if (op.price?.correction) continue;
			const has = op.existing
				? markersOf(op.existing.extra).some((m) => m.feed_date === feedDate)
				: false;
			if (!has) op.marker = true;
		}
	}

	// M2: every row written in a call that writes indicators carries the indicator lock stamps.
	if (indicatorOps.length > 0) for (const op of priceOps.values()) op.indStamp = true;

	// Drop pure "touch" ops that change nothing; a no-op row that now carries flows or the
	// marker is written, so it no longer counts as unchanged.
	const finalPriceOps = [...priceOps.values()].filter(
		(op) => op.price || op.flow || op.marker || op.indStamp
	);
	unchanged -= finalPriceOps.filter((op) => op.noop).length;

	return {
		rejected,
		warnings,
		priceOps: finalPriceOps,
		indicatorOps,
		fxFlags,
		unchanged,
		skipped,
		correctionsApplied,
		missingDates: [...gapDates].sort()
	};
}

/* ----------------------------------------------------------------------------------------- */
/* Write payloads                                                                            */
/* ----------------------------------------------------------------------------------------- */

function pickValues(row: FeedPriceRow | null): PriceValues | null {
	if (!row) return null;
	return {
		close: row.close,
		change_pct: row.change_pct,
		currency: row.currency,
		source: row.source
	};
}

function buildExtra(
	op: PriceOp,
	feedDate: string,
	feedId: string,
	stamps: readonly IndStamp[]
): Record<string, unknown> {
	const old = op.existing?.extra ?? {};
	const markers = markersOf(old);
	const addMarker = op.marker || op.price?.correction;
	const nextMarkers = addMarker
		? [
				...markers.filter((m) => !(m.feed_date === feedDate && m.feed_id === feedId)),
				{ feed_date: feedDate, feed_id: feedId }
			].slice(-10)
		: markers;
	let extra: Record<string, unknown>;
	if (op.price) {
		// Replace (design §2-3) — but carry forward flows + correction markers.
		extra = { feed_id: feedId };
		// B2: 대체·추정 표시는 이 값에만 붙는다(교체하면 이전 표시는 사라진다)
		if (op.price.quality) extra.feed_quality = op.price.quality;
		if (op.price.src) extra.feed_src = op.price.src;
		if (old.flows !== undefined) extra.flows = old.flows;
		if (op.price.correction && op.existing) {
			extra.prev = {
				close: op.existing.close,
				change_pct: op.existing.change_pct,
				source: op.existing.source,
				...(typeof old.feed_id === 'string' ? { feed_id: old.feed_id } : {})
			};
		}
	} else {
		extra = { ...old };
	}
	if (nextMarkers.length) extra.feed_corrections = nextMarkers;
	// M2 lock stamps: carried forward on every rewrite; this call's stamps replace same (feed_id,k).
	const oldStamps = indStampsOf(old);
	const nextStamps = op.indStamp
		? [
				...oldStamps.filter((o) => !stamps.some((n) => n.feed_id === o.feed_id && n.k === o.k)),
				...stamps
			].slice(-MAX_IND_STAMPS)
		: oldStamps;
	if (nextStamps.length) extra.feed_inds = nextStamps;
	if (op.flow) {
		extra.flows = {
			status: op.flow.status,
			src: op.flow.src,
			feed_id: feedId,
			feed_date: feedDate,
			unit: 'shares'
		};
	}
	return extra;
}

function describePriceOp(op: PriceOp) {
	const after: Record<string, unknown> = {};
	if (op.price) {
		after.close = op.price.close;
		after.change_pct = op.price.change_pct;
		after.currency = op.price.currency;
		after.source = FEED_SOURCE;
		if (op.price.correction) after.correction = true;
		if (op.price.quality) after.quality = op.price.quality;
	}
	if (op.flow) {
		after.foreign_net_buy = op.flow.foreign;
		after.inst_net_buy = op.flow.inst;
		after.flow_status = op.flow.status;
	}
	if (op.marker) after.correction_marker = true;
	const before = op.existing
		? {
				...pickValues(op.existing),
				...(op.flow
					? { foreign_net_buy: op.existing.foreign_net_buy, inst_net_buy: op.existing.inst_net_buy }
					: {})
			}
		: null;
	return { table: 'price_snapshots', key: op.key, field: op.field, before, after };
}

function describeIndicatorOp(op: IndicatorOp) {
	return {
		table: 'market_indicators',
		key: `${op.key}|${op.asOf}`,
		field: op.field,
		before: op.before
			? { value: op.before.value, change_pct: op.before.change_pct, source: op.before.source }
			: null,
		after: {
			value: op.value,
			change_pct: op.change_pct,
			source: FEED_SOURCE,
			...(op.changeComputed ? { change_pct_computed: true } : {}),
			...(op.correction ? { correction: true } : {})
		}
	};
}

/* ----------------------------------------------------------------------------------------- */
/* Handler                                                                                   */
/* ----------------------------------------------------------------------------------------- */

function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for feed tool');
	return repo;
}

/** Injectable clock for tests. */
export const feedClock = { now: () => Date.now() };

const MAX_PROVENANCE_NOTES = 40;
const MAX_IND_STAMPS = 12;

/** 짝 없는 서로게이트(고립된 UTF-16 코드 유닛). */
function isLoneSurrogate(ch: string): boolean {
	if (ch.length !== 1) return false;
	const c = ch.charCodeAt(0);
	return c >= 0xd800 && c <= 0xdfff;
}

/**
 * 감사 메모를 코드포인트 단위로 자른다. 서로게이트 쌍을 나누지 않고,
 * 입력에 있던 짝 없는 서로게이트는 빼서 jsonb가 행을 거절하지 않게 한다.
 * `max`는 코드포인트 수(말줄임표 포함). 넘치면 `max - 1` 글자 + `…`.
 */
export function clip(text: string, max: number): string {
	const chars: string[] = [];
	for (const ch of text) {
		if (!isLoneSurrogate(ch)) chars.push(ch);
	}
	if (chars.length <= max) return chars.join('');
	return `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * Audit-only provenance: what every row this call is about to overwrite holds now (value, source,
 * source_bot_id, flows, extra). Built from the plan BEFORE any write. Over the cap, a final note
 * says how many were left out.
 */
export function provenanceNotes(plan: FeedPlan): McpRuleIssue[] {
	const all: McpRuleIssue[] = [];
	for (const op of plan.priceOps) {
		if (op.kind !== 'update' || !op.existing) continue;
		const e = op.existing;
		const before = {
			close: e.close,
			change_pct: e.change_pct,
			currency: e.currency,
			source: e.source,
			source_bot_id: e.source_bot_id,
			foreign_net_buy: e.foreign_net_buy,
			inst_net_buy: e.inst_net_buy,
			extra: e.extra
		};
		all.push({
			rule: FEED_RULES.auditSummary,
			field: op.field,
			message: clip(`update price_snapshots ${op.key} before=${JSON.stringify(before)}`, 700)
		});
	}
	for (const op of plan.indicatorOps) {
		if (op.kind !== 'update' || !op.before) continue;
		const b = op.before;
		all.push({
			rule: FEED_RULES.auditSummary,
			field: op.field,
			message: clip(
				`update market_indicators ${op.key}|${op.asOf} before=${JSON.stringify({ value: b.value, change_pct: b.change_pct, source: b.source, source_bot_id: b.source_bot_id })}`,
				700
			)
		});
	}
	if (all.length <= MAX_PROVENANCE_NOTES) return all;
	return [
		...all.slice(0, MAX_PROVENANCE_NOTES),
		{
			rule: FEED_RULES.auditSummary,
			message: `provenance truncated: ${all.length - MAX_PROVENANCE_NOTES} more updates not listed (total ${all.length})`
		}
	];
}

type WriteProgress = { priceUpdates: number; priceInserts: number; indicators: number };

/** Turn a mid-write failure into an explicit, retry-guiding error that keeps the before-values. */
function writeFailure(
	err: unknown,
	progress: WriteProgress,
	planned: { priceUpdates: number; priceInserts: number; indicators: number },
	notes: McpRuleIssue[]
): McpToolError {
	const code = (err as { code?: unknown } | null)?.code;
	const conflict = err instanceof FeedRowChangedError || code === '23505' || code === 'MW034';
	const mapped = conflict ? null : dbErrorToMcpToolError(err);
	const done = `price updates ${progress.priceUpdates}/${planned.priceUpdates}, price inserts ${progress.priceInserts}/${planned.priceInserts}, indicators ${progress.indicators}/${planned.indicators}`;
	const advice = `the write was rolled back (${done}); resend the same feed_id`;
	const out = conflict
		? new McpToolError('CONFLICT', [
				{
					rule: FEED_RULES.conflict,
					message: `a row changed or already exists (concurrent submit?); ${advice}`
				}
			])
		: new McpToolError(mapped?.code ?? 'INTERNAL', [
				...(mapped?.errors ?? []),
				{ rule: FEED_RULES.partialWrite, message: advice }
			]);
	out.auditNotes = [
		...notes,
		{ rule: FEED_RULES.partialWrite, message: `${advice} [${conflict ? 'conflict' : 'db_error'}]` }
	];
	return out;
}

/**
 * 추정값(전날 값 반복 등)으로 보내진 종목의 instrument id 집합(B2: 항목별 `quality:'estimated'`).
 * 칸을 안 보내면 비어 있다(모든 값은 기록 대상). 대체값(`fallback`)은 다른 출처의 실제 종가라 건너뛰지 않는다.
 * 이 값을 가진 보유 종목이 있으면 자산 기록(recordFeedSnapshot)은 그날을 건너뛴다.
 */
export function estimatedFeedInstrumentIds(
	args: { prices?: ReadonlyArray<{ ticker: string; quality?: string }> },
	instruments: readonly InstrumentRow[]
): ReadonlySet<string> {
	const tickers = estimatedTickers({
		prices: (args.prices ?? []) as {
			ticker: string;
			quality?: 'primary' | 'fallback' | 'estimated';
		}[]
	});
	if (tickers.size === 0) return new Set<string>();
	return new Set(instruments.filter((i) => tickers.has(i.ticker)).map((i) => i.id));
}

const snapshotView = (s: FeedSnapshotOutcome) => ({
	as_of: s.as_of,
	recorded: s.recorded,
	reason: s.reason,
	...(s.error_stage ? { error_stage: s.error_stage } : {}),
	...(s.error_code ? { error_code: s.error_code } : {})
});

/** B4: 받아들인(건너뛰지 않은) 오늘 가격만 알림 판정에 넘긴다. 통화는 시장으로 정한다(KRX=원, 미국=달러). */
export function alertPricesFromArgs(
	args: {
		prices?: ReadonlyArray<{
			ticker: string;
			as_of: string;
			close: number;
			quality?: 'primary' | 'fallback' | 'estimated';
		}>;
	},
	skipped: readonly string[]
): AlertPriceInput[] {
	const skip = new Set(skipped);
	return (args.prices ?? [])
		.filter((_, i) => !skip.has(`prices[${i}]`))
		.map((p) => ({
			ticker: p.ticker,
			as_of: p.as_of,
			close: p.close,
			currency: sideOfTicker(p.ticker) === 'KRX' ? 'KRW' : 'USD',
			quality: p.quality
		}));
}

const alertsView = (o: FeedAlertsOutcome) => ({ alerts: o.alerts, alerts_meta: o.meta });

export async function submitDailyMarketFeedHandler(
	input: ToolHandlerInput,
	push: PushDeps = { vapid: null }
): Promise<ToolHandlerOutcome> {
	if (input.ruleIds.includes('R-PERM-03')) {
		throw new McpToolError('VALIDATION', [
			{
				rule: 'R-PERM-03',
				field: 'owner_id',
				message: 'identity fields are server-owned; the owner comes from the key'
			}
		]);
	}
	const parsed = feedInputSchema.safeParse(input.args);
	if (!parsed.success) {
		throw new McpToolError(
			'VALIDATION',
			parsed.error.issues.slice(0, 20).map((iss) => ({
				rule: FEED_RULES.schema,
				field: iss.path.join('.').slice(0, 80) || '(root)',
				// unknown-key messages echo caller-supplied key names — keep them short
				message: iss.message.slice(0, 160)
			}))
		);
	}
	const args = parsed.data;
	const repo = requireRepo(input.repo);

	const instruments = unwrapDb(await listInstruments(repo));
	const feedInstruments = instruments.filter((i) =>
		(FEED_TICKERS as readonly string[]).includes(i.ticker)
	);
	const from = addDays(args.feed_date, -WINDOW_DAYS);
	const priceRows = unwrapDb(
		await listFeedPriceWindow(
			repo,
			feedInstruments.map((i) => i.id),
			from,
			args.feed_date
		)
	);
	const indicatorRows = unwrapDb(
		await listFeedIndicatorWindow(repo, FEED_INDICATOR_KEYS, from, args.feed_date)
	);

	const plan = planFeed(args, {
		now: feedClock.now(),
		instruments: feedInstruments,
		priceRows,
		indicatorRows
	});

	const inserts = [
		...plan.priceOps.filter((o) => o.kind === 'insert').map(describePriceOp),
		...plan.indicatorOps.filter((o) => o.kind === 'insert').map(describeIndicatorOp)
	];
	const updates = [
		...plan.priceOps.filter((o) => o.kind === 'update').map(describePriceOp),
		...plan.indicatorOps.filter((o) => o.kind === 'update').map(describeIndicatorOp)
	];
	const summary = (dry: boolean, ok: boolean) => ({
		rule: FEED_RULES.auditSummary,
		message: `dry_run=${dry} ok=${ok} insert=${inserts.length} update=${updates.length} unchanged=${plan.unchanged} rejected=${plan.rejected.length} skipped=${plan.skipped.length} corrections=${plan.correctionsApplied}`
	});

	const alertInput = (dryRun: boolean) => ({
		feedDate: args.feed_date,
		dryRun,
		prices: alertPricesFromArgs(args, plan.skipped),
		instruments: instruments.map((i) => ({ id: i.id, ticker: i.ticker, name: i.name }))
	});

	if (args.dry_run) {
		// B4: 알림 미리 보기(거부가 없을 때만). 상태를 쓰지 않고 푸시도 보내지 않는다.
		const preview =
			plan.rejected.length === 0 ? await runFeedAlerts(repo, alertInput(true), push) : null;
		return {
			data: {
				dry_run: true,
				feed_id: args.feed_id,
				feed_date: args.feed_date,
				would_insert: inserts,
				would_update: updates,
				unchanged: plan.unchanged,
				skipped: plan.skipped,
				rejected: plan.rejected,
				missing_dates: plan.missingDates,
				warnings: plan.warnings,
				quality: qualityView(args, plan.skipped),
				...(preview ? alertsView(preview) : {})
			},
			ruleIds: [...new Set(plan.rejected.map((r) => r.rule))],
			auditNotes: [summary(true, plan.rejected.length === 0)]
		};
	}

	if (plan.rejected.length > 0) {
		throw new McpToolError('VALIDATION', [
			...plan.rejected.map((r) => ({ rule: r.rule, field: r.row, message: r.message })),
			...(plan.missingDates.length
				? [
						{
							rule: FEED_RULES.missingDates,
							field: 'missing_dates',
							message: `missing trading date(s) with no stored data: ${plan.missingDates.join(', ')} — the feed does not backfill; ask the PM for a one-off backfill`
						}
					]
				: [])
		]);
	}

	// Live write. Order: price updates → price inserts → indicators. Not a single transaction:
	// a failure part-way is converged by retrying the same feed_id (idempotent: written rows
	// compare unchanged, the rest are applied). Corrections run with the marker already stamped
	// on today's rows in the same pass.
	// L6: the audit row is stored BEFORE the first data write; if it cannot be stored
	// nothing is written (auditIntent rejects). Before-values live on the already-written
	// intent row; the outcome (or mid-write error) row keeps a short pointer so a failed
	// final audit insert cannot lose the memo (mcp-feed-nits-b89b940 Nit).
	const provenance = provenanceNotes(plan);
	const intentNotes: McpRuleIssue[] = [
		{
			rule: FEED_RULES.auditIntent,
			message: 'pre-write intent; before-values are recorded on this row (계획 시점에 읽은 값)'
		},
		...provenance
	];
	const outcomeNotes: McpRuleIssue[] = [
		summary(false, true),
		// B2: 현황판이 읽는 도착 요약(JSON, rule_ids에는 안 들어간다). 대체·추정 표시 칸이 없어도 항상 남긴다.
		buildQualityNote(args, plan.skipped),
		{
			rule: FEED_RULES.auditSummary,
			message: 'before-values are recorded on the :intent audit row'
		}
	];
	await input.auditIntent(intentNotes);

	const stamps: IndStamp[] = plan.indicatorOps.map((op) => ({
		feed_id: args.feed_id,
		k: `${op.key}|${op.asOf}`,
		v: op.value
	}));
	const affected: McpAffectedId[] = [];
	// L-1/L-a: today's rows (markers + indicator stamps) are applied BEFORE correction
	// updates, then indicators, all inside apply_market_feed (one transaction). A concurrent
	// loser fails CAS / unique key and nothing from that call is committed.
	const todayOps = plan.priceOps.filter((o) => o.kind === 'update' && !o.price?.correction);
	const correctionOps = plan.priceOps.filter((o) => o.kind === 'update' && o.price?.correction);
	const insertOps = plan.priceOps.filter((o) => o.kind === 'insert' && o.price);
	const progress: WriteProgress = { priceUpdates: 0, priceInserts: 0, indicators: 0 };
	const toWrite = (op: PriceOp): FeedPriceWrite => {
		const patch: FeedPricePatch = {
			extra: buildExtra(op, args.feed_date, args.feed_id, stamps)
		};
		if (op.price) {
			patch.close = op.price.close;
			patch.change_pct = op.price.change_pct;
			patch.currency = op.price.currency;
			patch.source = FEED_SOURCE;
		}
		if (op.flow) {
			patch.foreign_net_buy = op.flow.foreign;
			patch.inst_net_buy = op.flow.inst;
		}
		const e = op.existing!;
		return {
			id: e.id,
			patch,
			expect: {
				close: e.close,
				source: e.source,
				foreign_net_buy: e.foreign_net_buy,
				inst_net_buy: e.inst_net_buy,
				extra: e.extra
			}
		};
	};
	try {
		const insertRows: FeedPriceInsert[] = insertOps.map((op) => ({
			instrument_id: op.instrumentId,
			as_of: op.asOf,
			close: op.price!.close,
			change_pct: op.price!.change_pct,
			currency: op.price!.currency,
			source: FEED_SOURCE,
			extra: buildExtra(op, args.feed_date, args.feed_id, stamps),
			...(op.flow ? { foreign_net_buy: op.flow.foreign, inst_net_buy: op.flow.inst } : {})
		}));
		const r = await applyMarketFeedWrites(repo, {
			feedId: args.feed_id,
			priceUpdates: todayOps.map(toWrite),
			priceInserts: insertRows,
			priceCorrections: correctionOps.map(toWrite),
			// change_pct is always sent (number or explicit null): a batch with mixed keys must
			// not turn an omitted value into a silent NULL (L2).
			indicators: plan.indicatorOps.map((op) => ({
				key: op.key,
				as_of: op.asOf,
				value: op.value,
				change_pct: op.change_pct,
				source: FEED_SOURCE
			}))
		});
		if (r.error) throw r.error;
		progress.priceUpdates = r.priceUpdated;
		progress.priceInserts = r.priceInsertedIds.length;
		progress.indicators = r.indicators;
		for (const op of [...todayOps, ...correctionOps])
			affected.push({ table: 'price_snapshots', id: String(op.existing!.id) });
		for (const id of r.priceInsertedIds)
			affected.push({ table: 'price_snapshots', id: String(id) });
		for (const op of plan.indicatorOps)
			affected.push({ table: 'market_indicators', id: `${op.key}:${op.asOf}` });
	} catch (err) {
		throw writeFailure(
			err,
			progress,
			{
				priceUpdates: todayOps.length + correctionOps.length,
				priceInserts: insertOps.length,
				indicators: plan.indicatorOps.length
			},
			outcomeNotes
		);
	}

	// B12: usdkrw 행의 추정 표시를 market_indicators.estimated 칸에도 적는다(RPC 뒤 별도 UPDATE; RPC 본문은 그대로).
	// 칸이 아직 없으면 조용히 건너뛴다(마이그레이션 전 배포 안전). 실패해도 피드는 성공이다: 값이 바뀐 행의 칸은 DB 트리거
	// (b_market_indicators_estimated_guard)가 RPC 시점에 이미 null로 만들어 두므로(옛 표시가 새 값 위에 남지 않는다; L-1)
	// 읽는 쪽이 예전처럼 R-FEED-36 요약(메모)으로 판단하고, 같은 피드를 다시 보내면 칸이 채워진다.
	const fxFlags = await writeFxEstimatedFlags(repo, plan.fxFlags).catch((err: unknown) => ({
		written: 0,
		missing: false,
		error: err instanceof Error ? err : new Error('fx flag write failed')
	}));
	if (fxFlags.error) {
		console.error('[feed] fx estimated flag write failed', fxFlags.error.message.slice(0, 200));
		outcomeNotes.push({
			rule: FEED_RULES.fxFlagFailed,
			message:
				'usdkrw estimated flag column was not updated; the feed itself succeeded. A changed value leaves the flag null (the database trigger clears it), so readers use the R-FEED-36 summary for that day; resend the same feed to fill the flag'
		});
	}

	// B1: 피드가 끝난 뒤 그날(feed_date) 총 평가금액 1행을 남긴다. 실패해도 위 피드 쓰기는 그대로 성공이다.
	const snapshot = await recordFeedSnapshot(repo, {
		asOf: args.feed_date,
		feedId: args.feed_id,
		estimatedInstrumentIds: estimatedFeedInstrumentIds(args, feedInstruments),
		estimatedFx: estimatedFx(args)
	});
	if (snapshot.recorded)
		affected.push({ table: 'portfolio_snapshots', id: `KRW:${snapshot.as_of}` });
	if (snapshot.reason === 'error') {
		outcomeNotes.push({
			rule: FEED_RULES.snapshotFailed,
			// 사실만 적는다: 그날 기존 행은 그대로이고, 홈 백업은 오늘(KST)·피드 행이 아직 없을 때만 적는다(Nit-1)
			message:
				`portfolio snapshot for ${snapshot.as_of} was not recorded ` +
				`(stage=${snapshot.error_stage ?? 'unexpected'}${snapshot.error_code ? `, code=${snapshot.error_code}` : ''}); ` +
				'the feed itself succeeded. Any existing snapshot row for that date is left unchanged. ' +
				'Resending the same feed retries the snapshot; the home page only writes a backup for today (KST) ' +
				'when no feed-recorded row exists yet.'
		});
	}

	// B4: 감시가·목표가 알림. 판정·상태 저장·푸시 예약 어느 것이 실패해도 피드는 성공(던지지 않는다).
	// 푸시는 응답 뒤(waitUntil)에만 나간다. 오늘 알림 수는 현황판용 R-FEED-36 요약(al)에 넣는다.
	const alertOutcome = await runFeedAlerts(repo, alertInput(false), push);
	if (alertOutcome.stateSaved) affected.push({ table: 'app_settings', id: ALERT_STATE_KEY });
	// 판정·상태 저장이 실패했으면 al을 남기지 않는다(현황판에 '오늘 알림 0건'이 거짓으로 보이지 않게, B4 리뷰 Nit-4)
	const alertsKnown = !alertOutcome.meta.error && alertOutcome.meta.state !== 'error';
	outcomeNotes[1] = buildQualityNote(
		args,
		plan.skipped,
		alertsKnown ? alertOutcome.meta.today_count : undefined
	);

	return {
		data: {
			dry_run: false,
			feed_id: args.feed_id,
			feed_date: args.feed_date,
			snapshot: snapshotView(snapshot),
			inserted: inserts,
			updated: updates,
			unchanged: plan.unchanged,
			skipped: plan.skipped,
			rejected: [],
			missing_dates: plan.missingDates,
			warnings: plan.warnings,
			quality: qualityView(args, plan.skipped),
			...alertsView(alertOutcome)
		},
		affectedIds: affected,
		// Summary + pointer only; the before-value memo is already on the :intent row.
		auditNotes: outcomeNotes,
		auditRequired: true
	};
}

export function registerFeedTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([FEED_TOOL_NAME], reg.ctx));
	if (!allowed.has(FEED_TOOL_NAME)) return;
	registerAuditedTool(reg, {
		name: 'submit_daily_market_feed',
		title: 'Submit daily market feed',
		description:
			'일일 시세 피드 1건(scope market:feed 전용). 한 번에 하나만 호출하고, 재시도는 이전 응답을 받은 뒤 같은 feed_id로 순차 진행한다(병렬 금지). ' +
			'dry_run 필수: true면 검증과 바뀔 내용만 돌려주고 쓰지 않는다. ' +
			'서버 게이트(R-FEED-01~14): strict 입력·ISO 날짜, feed_date=오늘/어제(KST)·주말 거부, 시장별 기대 as_of와 휴장 달력(KRX·NYSE·SIFMA), ' +
			'허용 8종목·기대 종목 중 최대 1개 결측, 급변(KRX ±30%·미국 ±50%)·등락률 교차 확인 0.3%p, 지표 범위·usdkrw 서울 15:30·전일 ±25원, ' +
			'수급 5종목(주 단위, 기존 가격 행의 수급 칸만), 정정은 직전 거래일·feed_date당 1회, source=fm:daily-feed 고정, 삭제 없음. ' +
			'직전 종가가 없는 종목·지난 feed_date 재전송(다른 feed_id)은 거부(정정은 corrections로 1회). 같은 feed_id는 지표 포함 값 변경 불가. 감사 기록(쓰기 전 이전 값 포함)을 못 남기면 쓰지 않고 오류. ' +
			'거부가 하나라도 있으면 아무것도 쓰지 않는다(live는 VALIDATION). 소유자는 키에서만 정한다(R-PERM-03). ' +
			'선택 칸(안 보내도 동작): prices·indicators·corrections 항목의 quality(primary 기본 | fallback=다른 출처의 실제 값 | estimated=추정·전날 값 반복)와 src(출처 이름, 영문·숫자·_.:- 최대 32자), 피드 전체 notes(한 줄 문장 ≤5개, 각 ≤120자; 제어·서식·줄바꿈 문자와 한글 채움 문자, 공백만 있는 문장은 입력 검증 오류(-32602)로 거부. 이모지 ZWJ 조합·태그 깃발은 허용). ' +
			'estimated 보유 종목 가격, 또는 달러 보유가 있을 때 estimated usdkrw(원화 환산에 쓰임)가 있으면 그날 자산 기록을 건너뛴다(snapshot.reason=estimated_price). 다른 지표의 estimated는 자산 기록과 무관. ' +
			'값이 같아도 표시가 바뀌면 그 가격 행을 다시 쓴다(추정값이 실제 값으로 확인되면 표시 없이 다시 보내면 됨). ' +
			'홈 현황판은 이 표시를 읽어 "대체값"·"추정값"으로 보여 준다(R-FEED-36 감사 요약). 응답 quality에 표시된 항목과 notes가 돌아온다. ' +
			'알림(B4): 성공한 피드 뒤 감시가 3% 이내·감시가 도달(보유·계획 종목, 관찰만 제외)과 공식 목표가 도달(보유 종목)을 계산해 응답 alerts[](text는 그대로 전달 가능한 한 줄)와 alerts_meta(today_count·skipped·push)로 돌려준다. ' +
			'같은 알림은 하루 한 번(조건에 새로 들어올 때만), estimated 가격으로는 알리지 않고 skipped에 남기며, fallback 가격 알림에는 "대체값 기준"이 붙는다. dry_run은 미리 보기만(상태 저장·푸시 없음). 폰 푸시는 응답 뒤에 나가고 실패해도 피드는 성공.',
		inputSchema: feedInputShape,
		strictInput: true,
		annotations: { idempotentHint: true, destructiveHint: false },
		handler: (input) => submitDailyMarketFeedHandler(input, reg.push)
	});
}
