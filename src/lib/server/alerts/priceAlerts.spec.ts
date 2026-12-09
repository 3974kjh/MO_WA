/**
 * B4 알림 판정: 3% 근접 경계, 방향(below/above), 관찰 전용 제외, 중복(같은 날·조건 안 머묾·재진입), 추정값 제외, 대체값 표시, 목표가.
 */
import { describe, expect, it } from 'vitest';
import {
	emptyAlertState,
	evaluateAlerts,
	parseAlertState,
	pushMessage,
	type AlertPositionInput,
	type AlertPriceInput,
	type AlertState
} from './priceAlerts';

const INST = [
	{ id: 'i1', ticker: '005930', name: '삼성전자' },
	{ id: 'i2', ticker: 'GOOGL', name: '알파벳' },
	{ id: 'i3', ticker: '000660', name: 'SK하이닉스' }
];
const pos = (o: Partial<AlertPositionInput> = {}): AlertPositionInput => ({
	instrument_id: 'i1',
	status: 'holding',
	currency: 'KRW',
	trigger_price: 100_000,
	trigger_direction: 'below',
	watch_only: false,
	...o
});
const px = (close: number, o: Partial<AlertPriceInput> = {}): AlertPriceInput => ({
	ticker: '005930',
	as_of: '2026-12-10',
	close,
	currency: 'KRW',
	...o
});
const run = (
	positions: AlertPositionInput[],
	prices: AlertPriceInput[],
	state: AlertState = emptyAlertState(),
	targets: { instrument_id: string; target_price: number; currency: 'KRW' | 'USD' }[] = [],
	feedDate = '2026-12-10'
) => evaluateAlerts({ feedDate, positions, instruments: INST, prices, targets, state });
const kinds = (r: ReturnType<typeof run>) => r.alerts.map((a) => `${a.ticker}:${a.kind}`);

describe('경계값 · 방향', () => {
	it('below: 3.000% 정확히 = 근접, 3.001% = 없음, 정확히 같음 = 도달, 아래 = 도달', () => {
		expect(kinds(run([pos()], [px(103_000)]))).toEqual(['005930:near']);
		expect(kinds(run([pos()], [px(103_001)]))).toEqual([]);
		expect(kinds(run([pos()], [px(100_000)]))).toEqual(['005930:hit']);
		expect(kinds(run([pos()], [px(95_000)]))).toEqual(['005930:hit']);
		const near = run([pos()], [px(101_500)]).alerts[0]!;
		expect(near).toMatchObject({
			dist_pct: 1.5,
			trigger: 100_000,
			direction: 'below',
			quality: 'primary'
		});
	});
	it('above: 감시가 이상이면 도달, 3% 아래까지 근접(97,000 = 3.000%), 그보다 아래는 없음', () => {
		const p = pos({ trigger_direction: 'above' });
		expect(kinds(run([p], [px(97_000)]))).toEqual(['005930:near']);
		expect(kinds(run([p], [px(96_999)]))).toEqual([]);
		expect(kinds(run([p], [px(100_000)]))).toEqual(['005930:hit']);
		expect(kinds(run([p], [px(105_000)]))).toEqual(['005930:hit']);
		// 같은 가격이라도 방향이 다르면 다르게
		expect(kinds(run([pos()], [px(105_000)]))).toEqual([]);
	});
	it('관찰 전용·감시가 없음·보관(입력 제외)·종가 없음·통화 다름은 알리지 않는다', () => {
		expect(kinds(run([pos({ watch_only: true, trigger_price: null })], [px(90_000)]))).toEqual([]);
		expect(kinds(run([pos({ trigger_price: null })], [px(90_000)]))).toEqual([]);
		expect(kinds(run([pos()], [px(90_000, { ticker: '000660' })]))).toEqual([]);
		expect(kinds(run([pos()], [px(90_000, { currency: 'USD' })]))).toEqual([]);
	});
});

describe('중복 방지(alert_state)', () => {
	it('같은 날 다시 보내도(같은 feed 재전송) 1번만 · 상태가 바뀌지 않으면 changed=false', () => {
		const a = run([pos()], [px(99_000)]);
		expect(kinds(a)).toEqual(['005930:hit']);
		expect(a.changed).toBe(true);
		expect(a.next.k['005930|holding|hit']).toEqual({ a: '2026-12-10', f: '2026-12-10', in: true });
		const b = run([pos()], [px(99_000)], a.next);
		expect(kinds(b)).toEqual([]);
		expect(b.changed).toBe(false);
		expect(b.todayCount).toBe(1);
	});
	it('조건 안에 머무는 동안 다음 날에도 다시 안 보내고, 벗어났다 다시 들어오면 다시 알린다', () => {
		const d1 = run([pos()], [px(99_000)]);
		const d2 = run([pos()], [px(98_000, { as_of: '2026-12-11' })], d1.next, [], '2026-12-11');
		expect(kinds(d2)).toEqual([]);
		expect(d2.todayCount).toBe(0);
		const d3 = run([pos()], [px(110_000, { as_of: '2026-12-14' })], d2.next, [], '2026-12-14');
		expect(kinds(d3)).toEqual([]);
		expect(d3.next.k['005930|holding|hit']!.in).toBe(false);
		const d4 = run([pos()], [px(100_000, { as_of: '2026-12-15' })], d3.next, [], '2026-12-15');
		expect(kinds(d4)).toEqual(['005930:hit']);
	});
	it('같은 날 정정으로 조건을 벗어났다 돌아와도 그날 두 번 알리지 않는다', () => {
		const a = run([pos()], [px(99_000)]);
		const b = run([pos()], [px(120_000)], a.next);
		const c = run([pos()], [px(99_000)], b.next);
		expect(kinds(c)).toEqual([]);
	});
	it('근접 → 도달은 각각 한 번씩 · 도달에서 3% 안으로 되돌아온 건 근접으로 다시 안 알림', () => {
		const d1 = run([pos()], [px(102_000)]);
		expect(kinds(d1)).toEqual(['005930:near']);
		const d2 = run([pos()], [px(99_000, { as_of: '2026-12-11' })], d1.next, [], '2026-12-11');
		expect(kinds(d2)).toEqual(['005930:hit']);
		const d3 = run([pos()], [px(101_000, { as_of: '2026-12-14' })], d2.next, [], '2026-12-14');
		expect(kinds(d3)).toEqual([]);
	});
	it('보유와 매수 계획은 따로 센다 · 깨진 상태는 빈 상태로', () => {
		const r = run([pos(), pos({ status: 'planned', trigger_price: 101_000 })], [px(100_500)]);
		expect(r.alerts.map((a) => `${a.status}:${a.kind}`)).toEqual(['holding:near', 'planned:hit']);
		expect(parseAlertState('x')).toEqual(emptyAlertState());
		expect(parseAlertState({ v: 1, k: { a: { a: 'bad', in: 'yes' } } })).toEqual({
			v: 1,
			k: { a: { a: undefined, f: undefined, in: false } }
		});
	});
});

describe('품질(estimated · fallback)', () => {
	it('추정(estimated) 종가로는 알리지 않고 상태도 그대로(skipped에 남김)', () => {
		const r = run([pos()], [px(90_000, { quality: 'estimated' })]);
		expect(r.alerts).toEqual([]);
		expect(r.skipped).toEqual([{ ticker: '005930', reason: 'estimated' }]);
		expect(r.changed).toBe(false);
		// 다음 날 실제 값이 오면 그때 알린다
		const n = run([pos()], [px(90_000, { as_of: '2026-12-11' })], r.next, [], '2026-12-11');
		expect(kinds(n)).toEqual(['005930:hit']);
	});
	it('대체값(fallback)으로 판정한 알림은 quality=fallback + "대체값 기준"', () => {
		const a = run([pos()], [px(99_000, { quality: 'fallback' })]).alerts[0]!;
		expect(a.quality).toBe('fallback');
		expect(a.text).toContain('대체값 기준');
		const b = run([pos()], [px(99_000)]).alerts[0]!;
		expect(b.text).not.toContain('대체값');
	});
});

describe('목표가', () => {
	const T = [{ instrument_id: 'i1', target_price: 120_000, currency: 'KRW' as const }];
	it('보유 종목의 공식 목표가 이상이면 도달(경계 포함) · 계획은 제외 · 통화 다르면 제외', () => {
		expect(kinds(run([pos({ trigger_price: null })], [px(120_000)], undefined, T))).toEqual([
			'005930:target'
		]);
		expect(kinds(run([pos({ trigger_price: null })], [px(119_999)], undefined, T))).toEqual([]);
		expect(
			kinds(run([pos({ status: 'planned', trigger_price: null })], [px(130_000)], undefined, T))
		).toEqual([]);
		expect(
			kinds(
				run([pos({ trigger_price: null })], [px(130_000)], undefined, [
					{ ...T[0]!, currency: 'USD' }
				])
			)
		).toEqual([]);
		// 관찰 전용 보유도 목표가는 본다
		expect(
			kinds(run([pos({ watch_only: true, trigger_price: null })], [px(125_000)], undefined, T))
		).toEqual(['005930:target']);
	});
	it('감시가 도달과 목표가 도달이 함께면 둘 다(종류별 따로 중복 방지)', () => {
		const r = run(
			[pos({ trigger_price: 110_000, trigger_direction: 'above' })],
			[px(121_000)],
			undefined,
			T
		);
		expect(kinds(r)).toEqual(['005930:hit', '005930:target']);
		expect(r.todayCount).toBe(2);
	});
});

describe('문장 · 푸시 묶음', () => {
	it('한 건이면 그 종목 화면, 여러 종목이면 종목 목록 · 4건 넘으면 외 n건', () => {
		const one = run([pos()], [px(99_000)]).alerts;
		expect(one[0]!.text).toBe(
			'삼성전자 감시가 도달 · 종가 99,000원 (2026-12-10) · 감시가 100,000원 이하'
		);
		expect(pushMessage(one)).toEqual({
			title: 'MO_WA 감시가 도달',
			body: one[0]!.text,
			url: '/stocks/005930',
			tag: 'alerts-2026-12-10'
		});
		const usd = run(
			[
				pos({
					instrument_id: 'i2',
					currency: 'USD',
					trigger_price: 300,
					trigger_direction: 'above'
				})
			],
			[px(295, { ticker: 'GOOGL', currency: 'USD', as_of: '2026-12-09' })]
		).alerts[0]!;
		expect(usd.text).toBe(
			'알파벳 감시가 3% 이내 · 종가 $295.00 (2026-12-09) · 감시가 $300.00 이상 · 남은 거리 1.67%'
		);
		const many = Array.from({ length: 6 }, (_, i) => ({
			...one[0]!,
			ticker: `T${i}`,
			text: `t${i}`
		}));
		const m = pushMessage(many)!;
		expect(m.title).toBe('MO_WA 가격 알림 6건');
		expect(m.url).toBe('/stocks');
		expect(m.body).toBe('t0\nt1\nt2\nt3\n외 2건');
		expect(pushMessage([])).toBeNull();
	});
});
