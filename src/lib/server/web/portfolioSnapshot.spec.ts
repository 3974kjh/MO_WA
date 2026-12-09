import { describe, expect, it } from 'vitest';
import { safeErrorInfo, snapshotSkipReason } from './portfolioSnapshot';

const card = (instrument_id: string, qty = 1, status = 'holding') => ({
	instrument_id,
	qty,
	status
});
const val = (...asOfs: Array<string | null>) => ({
	positions: asOfs.map((latestAsOf) => ({ valueKrw: 1, latestAsOf }))
});

describe('snapshotSkipReason', () => {
	it('allows a normal day (no estimated marks)', () => {
		expect(
			snapshotSkipReason([card('a')], val('2026-12-09', '2026-12-08'), { asOf: '2026-12-09' })
		).toBeNull();
	});

	it('skips when a held instrument was sent as an estimate', () => {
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

	it('B2 L-4: estimated FX skips only when a USD position is held (planned/zero-qty USD rows do not count)', () => {
		const usd = (status = 'holding', qty = 1) => ({
			...card('u', qty, status),
			currency: 'USD' as const
		});
		const krw = { ...card('k'), currency: 'KRW' as const };
		const v = val('2026-12-09');
		const fx = { asOf: '2026-12-09', estimatedFx: true };
		expect(snapshotSkipReason([krw, usd()], v, fx)).toBe('estimated_price');
		expect(snapshotSkipReason([krw], v, fx)).toBeNull();
		expect(snapshotSkipReason([krw, usd('planned'), usd('holding', 0)], v, fx)).toBeNull();
		expect(snapshotSkipReason([krw, usd()], v, { asOf: '2026-12-09' })).toBeNull();
	});

	it('skips a past feed_date when newer prices are already stored', () => {
		expect(snapshotSkipReason([card('a')], val('2026-12-10'), { asOf: '2026-12-09' })).toBe(
			'later_prices_exist'
		);
	});
});

describe('safeErrorInfo (Nit-2: 원인은 남기되 비밀값은 가린다)', () => {
	it('code·message만 남기고 details/hint는 버린다', () => {
		const info = safeErrorInfo({
			code: '23505',
			message: 'duplicate key',
			details: 'Key (owner_id)=(x) already exists',
			hint: 'h'
		});
		expect(info).toEqual({ code: '23505', message: 'duplicate key' });
	});
	it('UUID·URL·토큰처럼 긴 문자열을 가리고 길이를 자른다', () => {
		const jwtish = 'eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz0123456789';
		const info = safeErrorInfo(
			new Error(
				`fail for 0f8c2b1a-1234-4abc-9def-0123456789ab via postgres://u:p@h:5432/db key ${jwtish} ` +
					'x'.repeat(300)
			)
		);
		expect(info.message).not.toContain('0f8c2b1a');
		expect(info.message).not.toContain('postgres://');
		expect(info.message).not.toContain('u:p@h');
		expect(info.message).not.toContain(jwtish);
		expect(info.message).toContain('[id]');
		expect(info.message).toContain('[url]');
		expect(info.message.length).toBeLessThanOrEqual(200);
		expect(info.code).toBeUndefined();
	});
	it('던진 값이 오류 객체가 아니어도 문구를 만든다', () => {
		expect(safeErrorInfo('boom').message).toBe('boom');
		expect(safeErrorInfo(null).message).toBe('unknown');
	});
});
