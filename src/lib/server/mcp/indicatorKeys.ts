/**
 * market_indicators key constants (single source for server-side key allow-lists).
 *
 * - PRICE_INDICATOR_KEYS: the five keys that exist in market_indicator_keys today
 *   (index levels, FX, US yield, VIX). The daily feed (FEED_INDICATOR_KEYS) and
 *   record_market_indicators accept exactly these.
 * - MARKET_FLOW_INDICATOR_KEYS: market-wide investor flows (KOSPI/KOSDAQ, unit 억원) as
 *   {market}_flow_{investor}. Kept as a separate constant so the flow keys never leak into the
 *   price-key lists. They are NOT accepted yet: turning them on needs (1) INSERT of the six rows
 *   into market_indicator_keys (data change, PM-applied) and (2) listing them in
 *   ENABLED_MARKET_FLOW_INDICATOR_KEYS below (this is the only code switch).
 *   Per-ticker flows are unrelated: they live in price_snapshots.foreign_net_buy / inst_net_buy.
 */

export const PRICE_INDICATOR_KEYS = ['kospi', 'kosdaq', 'usdkrw', 'ust10y', 'vix'] as const;
export type PriceIndicatorKey = (typeof PRICE_INDICATOR_KEYS)[number];

export const MARKET_FLOW_INDICATOR_KEYS = [
	'kospi_flow_foreign',
	'kospi_flow_inst',
	'kospi_flow_retail',
	'kosdaq_flow_foreign',
	'kosdaq_flow_inst',
	'kosdaq_flow_retail'
] as const;
export type MarketFlowIndicatorKey = (typeof MARKET_FLOW_INDICATOR_KEYS)[number];
/** Unit of every MARKET_FLOW_INDICATOR_KEYS row (net buy, KRW 100 million). */
export const MARKET_FLOW_INDICATOR_UNIT = '억원';

/** Flow keys that record_market_indicators accepts. Empty until the DB keys exist. */
export const ENABLED_MARKET_FLOW_INDICATOR_KEYS: readonly MarketFlowIndicatorKey[] = [];

/** Keys record_market_indicators accepts (R-VAL-I03 allow-list). */
export const REGISTERED_INDICATOR_KEYS: ReadonlySet<string> = new Set<string>([
	...PRICE_INDICATOR_KEYS,
	...ENABLED_MARKET_FLOW_INDICATOR_KEYS
]);
