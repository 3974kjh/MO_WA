import { describe, expect, it } from 'vitest';
import type { WidgetHolding } from '$lib/server/repo/widget.repo';
import { buildWidgetSummary, pctText, wonText } from './widgetSummary';

const h = (over: Partial<WidgetHolding>): WidgetHolding => ({
	id: 'p',
	instrument_id: 'i',
	currency: 'KRW',
	qty: 10,
	avg_price: 1000,
	name: '종목',
	ticker: '000000',
	price: 1000,
	price_as_of: '2026-12-08',
	change_pct: 0,
	...over
});
const NOW = new Date('2026-12-08T09:42:10Z'); // KST 18:42:10

describe('formatters', () => {
	it('pctText uses ASCII signs and 2 decimals', () => {
		expect(pctText(1.234)).toBe('+1.23%');
		expect(pctText(-0.5)).toBe('-0.50%');
		expect(pctText(0.001)).toBe('0.00%');
		expect(pctText(null)).toBe('-');
	});
	it('wonText follows the app abbreviation rules', () => {
		expect(wonText(24_141_484)).toBe('2,414만 원');
		expect(wonText(243_105_000)).toBe('2억 4,311만원');
		expect(wonText(-227)).toBe('-227원');
		expect(wonText(1_234_567, true)).toBe('+123만 원');
		expect(wonText(1_234_567)).toBe('123만 원');
		expect(wonText(null)).toBe('-');
	});
});

describe('buildWidgetSummary', () => {
	it('computes exact total / pnl / day change for KRW holdings', () => {
		const s = buildWidgetSummary(
			[
				h({
					id: 'a',
					instrument_id: 'ia',
					name: '가',
					qty: 10,
					avg_price: 1000,
					price: 1100,
					change_pct: 10
				}),
				h({
					id: 'b',
					instrument_id: 'ib',
					name: '나',
					qty: 5,
					avg_price: 2000,
					price: 1800,
					change_pct: -10
				})
			],
			null,
			{ now: NOW }
		);
		// 11,000 + 9,000
		expect(s.total_krw).toBe(20000);
		expect(s.total_full).toBe('20,000원');
		// cost 10,000 + 10,000 → pnl 0
		expect(s.pnl_krw).toBe(0);
		expect(s.pnl_pct).toBe(0);
		expect(s.pnl_sign).toBe(0);
		// prev: 11000/1.1=10000, 9000/0.9=10000 → day 0
		expect(s.day_krw).toBe(0);
		expect(s.top.map((t) => t.name)).toEqual(['가', '나']);
		expect(s.top[0]).toMatchObject({
			chg: 10,
			chg_text: '+10.00%',
			chg_sign: 1,
			ret_text: '+10.00%'
		});
		expect(s.top[1]).toMatchObject({ chg: -10, chg_sign: -1, ret_text: '-10.00%' });
		expect(s.updated).toBe('12/8 18:42');
		expect(s.updated_iso).toBe('2026-12-08T18:42:10+09:00');
		expect(s.asof).toBe('2026-12-08');
		expect(s.asof_text).toBe('12/8');
	});

	it('converts USD holdings with usdkrw and keeps the same pnl basis as home', () => {
		const s = buildWidgetSummary(
			[h({ currency: 'USD', qty: 2, avg_price: 100, price: 110, change_pct: 1 })],
			{ value: 1400, as_of: '2026-12-08' },
			{ now: NOW }
		);
		expect(s.total_krw).toBe(308000);
		expect(s.pnl_krw).toBe(28000);
		expect(s.pnl_pct).toBe(10);
		expect(s.usdkrw).toBe(1400);
	});

	it('does not invent values: USD without fx, or a missing change_pct → null', () => {
		const s = buildWidgetSummary(
			[
				h({ id: 'a', instrument_id: 'ia', price: 1100, change_pct: null }),
				h({ id: 'b', instrument_id: 'ib', currency: 'USD', price: 10, change_pct: 1 })
			],
			null,
			{ now: NOW }
		);
		expect(s.count).toBe(2);
		expect(s.priced).toBe(1); // USD without fx is not priced, not zero
		expect(s.total_krw).toBe(11000);
		expect(s.day_krw).toBeNull(); // 하나라도 전일 대비가 없으면 오늘 손익은 비운다
		expect(s.day_text).toBe('-');
		expect(s.day_sign).toBe(0);
	});

	it('empty holdings → all null/dash, no crash', () => {
		const s = buildWidgetSummary([], null, { now: NOW });
		expect(s.total_krw).toBeNull();
		expect(s.total_text).toBe('-');
		expect(s.top).toEqual([]);
		expect(s.asof).toBeNull();
	});

	it('limits top to 5 by value and hides amounts when asked', () => {
		const many = Array.from({ length: 7 }, (_, i) =>
			h({ id: `p${i}`, instrument_id: `i${i}`, name: `n${i}`, price: 1000 + i * 100 })
		);
		const s = buildWidgetSummary(many, null, { amounts: false, now: NOW });
		expect(s.top).toHaveLength(5);
		expect(s.top[0].name).toBe('n6');
		expect(s.total_krw).toBeNull();
		expect(s.total_text).toBe('-');
		expect(s.top[0].value_krw).toBeNull();
		expect(s.pnl_pct_text).not.toBe('-');
	});

	it('output is flat and small', () => {
		const s = buildWidgetSummary(
			Array.from({ length: 5 }, (_, i) => h({ id: `p${i}`, instrument_id: `i${i}` })),
			null,
			{ now: NOW }
		);
		expect(JSON.stringify(s).length).toBeLessThan(2000);
	});
});
