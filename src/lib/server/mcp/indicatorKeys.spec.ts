import { describe, expect, it } from 'vitest';
import { FEED_INDICATOR_KEYS } from './tools/feed';
import {
	ENABLED_MARKET_FLOW_INDICATOR_KEYS,
	MARKET_FLOW_INDICATOR_KEYS,
	PRICE_INDICATOR_KEYS,
	REGISTERED_INDICATOR_KEYS
} from './indicatorKeys';

describe('indicatorKeys', () => {
	it('price keys are exactly the five registered DB keys (behavior unchanged)', () => {
		expect([...PRICE_INDICATOR_KEYS]).toEqual(['kospi', 'kosdaq', 'usdkrw', 'ust10y', 'vix']);
		expect([...REGISTERED_INDICATOR_KEYS].sort()).toEqual([...PRICE_INDICATOR_KEYS].sort());
	});

	it('the daily feed accepts price keys only', () => {
		expect([...FEED_INDICATOR_KEYS]).toEqual([...PRICE_INDICATOR_KEYS]);
	});

	it('market-flow keys are separate from price keys and not accepted yet', () => {
		expect(MARKET_FLOW_INDICATOR_KEYS).toHaveLength(6);
		expect(new Set(MARKET_FLOW_INDICATOR_KEYS).size).toBe(6);
		for (const k of MARKET_FLOW_INDICATOR_KEYS) {
			expect((PRICE_INDICATOR_KEYS as readonly string[]).includes(k)).toBe(false);
			expect(k).toMatch(/^(kospi|kosdaq)_flow_(foreign|inst|retail)$/);
			expect(REGISTERED_INDICATOR_KEYS.has(k)).toBe(false);
			expect((FEED_INDICATOR_KEYS as readonly string[]).includes(k)).toBe(false);
		}
		expect(ENABLED_MARKET_FLOW_INDICATOR_KEYS).toHaveLength(0);
	});
});
