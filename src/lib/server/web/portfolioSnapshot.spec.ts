import { describe, expect, it } from 'vitest';
import { snapshotSkipReason } from './portfolioSnapshot';

const card = (instrument_id: string, qty = 1, status = 'holding') => ({
	instrument_id,
	qty,
	status
});
const val = (...asOfs: Array<string | null>) => ({
	positions: asOfs.map((latestAsOf) => ({ valueKrw: 1, latestAsOf }))
});

describe('snapshotSkipReason', () => {
	it('allows a normal day (no estimated marks exist in the contract yet)', () => {
		expect(
			snapshotSkipReason([card('a')], val('2026-12-09', '2026-12-08'), { asOf: '2026-12-09' })
		).toBeNull();
	});

	it('skips when a held instrument was sent as an estimate (future contract hook)', () => {
		const est = new Set(['b']);
		expect(
			snapshotSkipReason([card('a'), card('b')], val('2026-12-09', '2026-12-09'), {
				asOf: '2026-12-09',
				estimatedInstrumentIds: est
			})
		).toBe('estimated_price');
	});

	it('ignores estimates on planned, closed or zero-quantity rows', () => {
		const est = new Set(['b']);
		expect(
			snapshotSkipReason([card('b', 1, 'planned'), card('b', 0)], val('2026-12-09'), {
				asOf: '2026-12-09',
				estimatedInstrumentIds: est
			})
		).toBeNull();
	});

	it('skips a past feed_date when newer prices are already stored', () => {
		expect(snapshotSkipReason([card('a')], val('2026-12-10'), { asOf: '2026-12-09' })).toBe(
			'later_prices_exist'
		);
	});
});
