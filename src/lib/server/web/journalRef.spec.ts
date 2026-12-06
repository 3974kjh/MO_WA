import { describe, expect, it } from 'vitest';
import { isRefInstrumentId, readBuyPlan, readProfilePlan } from './journalRef';

const row = (over: Record<string, unknown> = {}) =>
	({
		id: 'r',
		kind: 'equity_analysis',
		slug: 's',
		title: 't',
		report_date: '2026-11-20',
		subtype: 'buy_plan',
		horizon: null,
		target_return_pct: null,
		stop_line: null,
		tranches: null,
		body_md: null,
		...over
	}) as Parameters<typeof readBuyPlan>[0];

describe('journal ref readers', () => {
	it('id format', () => {
		expect(isRefInstrumentId('b0000000-0000-4000-8000-000000000003')).toBe(true);
		expect(isRefInstrumentId('005930')).toBe(false);
		expect(isRefInstrumentId(null)).toBe(false);
	});
	it('profile plan keeps only well-formed steps and triggers', () => {
		const p = readProfilePlan('2026-12-04', {
			status: 'x',
			steps: [{ label: '1회차', ratio_pct: 10, filled: true, condition: ' ' }, { label: 2 }],
			triggers: [
				{ price: 5, direction: 'below', label: 'a' },
				{ price: -1, direction: 'below' },
				{ price: 3, direction: 'side' }
			]
		});
		expect(p?.steps).toEqual([{ label: '1회차', ratio_pct: 10, filled: true, condition: null }]);
		expect(p?.triggers).toEqual([{ price: 5, direction: 'below', label: 'a' }]);
		expect(readProfilePlan('d', null)).toBeNull();
		expect(readProfilePlan('d', { steps: [], triggers: [] })).toBeNull();
	});
	it('buy plan meta: keeps valid fields only, never fills defaults', () => {
		expect(readBuyPlan(row())).toBeNull();
		const bp = readBuyPlan(
			row({
				horizon: { term: 'long' },
				target_return_pct: 30,
				stop_line: { pct: 5, price: 49000 },
				tranches: [{ weight_pct: 10, scheduled_date: '2026-13-40x' }, { weight_pct: 0 }]
			})
		);
		expect(bp).toMatchObject({
			term: 'long',
			target_return_pct: 30,
			stop_pct: null,
			stop_price: 49000
		});
		expect(bp?.tranches).toEqual([{ weight_pct: 10, scheduled_date: null, condition: null }]);
	});
});
