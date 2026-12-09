import { describe, expect, it } from 'vitest';
import { realizedTrade, summarizeRealized, type SellInput } from './realized';

const sell = (o: Partial<SellInput> = {}): SellInput => ({
	id: 's1',
	entry_date: '2026-12-01',
	instrument_id: 'i-1',
	ticker: '005930',
	name: '삼성전자',
	price: 110_000,
	qty: 10,
	avg_price: 100_000,
	currency: 'KRW',
	...o
});
const noFx = new Map<string, number>();

describe('realizedTrade — 원화', () => {
	it('(매도가 − 평균 단가) × 수량, 평균 단가 대비 %', () => {
		const t = realizedTrade(sell(), noFx)!;
		expect(t).toMatchObject({ pnl: 100_000, krw: 100_000, krwState: 'krw' });
		expect(t.pct).toBeCloseTo(10, 10);
	});
	it('손실은 음수', () => {
		expect(realizedTrade(sell({ price: 90_000 }), noFx)).toMatchObject({
			pnl: -100_000,
			krw: -100_000
		});
	});
	it('본전은 0', () => {
		expect(realizedTrade(sell({ price: 100_000 }), noFx)!.pnl).toBe(0);
	});
	it('부동소수점 잡음은 2자리로 정리', () => {
		expect(realizedTrade(sell({ price: 0.3, avg_price: 0.1, qty: 3 }), noFx)!.pnl).toBe(0.6);
	});
});

describe('realizedTrade — 평균 단가가 없을 때(어림값 금지)', () => {
	it.each([[null], [0], [-5], [Number.NaN]])('avg_price=%s → 손익 없음', (avg) => {
		const t = realizedTrade(sell({ avg_price: avg as number | null }), noFx)!;
		expect(t).toMatchObject({ pnl: null, krw: null, krwState: 'no_avg', avg: null });
	});
});

describe('realizedTrade — 달러', () => {
	const usd = sell({
		currency: 'USD',
		price: 300,
		avg_price: 250,
		qty: 4,
		entry_date: '2026-12-01'
	});
	it('그날 확정 환율이 있으면 원화로 환산, 달러 손익도 그대로', () => {
		const t = realizedTrade(usd, new Map([['2026-12-01', 1400]]))!;
		expect(t).toMatchObject({ pnl: 200, krw: 280_000, krwState: 'converted' });
	});
	it('그날 환율이 없으면 환산 불가(다른 날 환율로 대신하지 않는다)', () => {
		const t = realizedTrade(
			usd,
			new Map([
				['2026-11-30', 1400],
				['2026-12-02', 1410]
			])
		)!;
		expect(t).toMatchObject({ pnl: 200, krw: null, krwState: 'no_fx' });
	});
	it('환율이 0·이상하면 환산 불가', () => {
		expect(realizedTrade(usd, new Map([['2026-12-01', 0]]))!.krwState).toBe('no_fx');
	});
});

describe('realizedTrade — 입력 이상', () => {
	it.each([
		['통화 없음', { currency: null }],
		['통화 이상', { currency: 'JPY' }],
		['가격 0', { price: 0 }],
		['수량 null', { qty: null }],
		['수량 음수', { qty: -1 }]
	])('%s → 건너뜀', (_n, o) => {
		expect(realizedTrade(sell(o), noFx)).toBeNull();
	});
});

describe('summarizeRealized', () => {
	const fx = new Map([['2026-12-02', 1400]]);
	const rows: SellInput[] = [
		sell({ id: 'a', entry_date: '2026-11-10', price: 110_000 }), // +100,000
		sell({ id: 'b', entry_date: '2026-11-20', price: 95_000 }), // -50,000
		sell({ id: 'c', entry_date: '2026-12-01', price: 100_000 }), // 0 본전
		// 같은 종목 부분 매도 2건(각자 그 시점 평균 단가)
		sell({ id: 'd', entry_date: '2026-12-01', price: 120_000, qty: 5, avg_price: 100_000 }), // +100,000
		sell({ id: 'e', entry_date: '2026-12-03', price: 130_000, qty: 5, avg_price: 110_000 }), // +100,000
		// 달러 2건: 환율 있는 날 / 없는 날
		sell({
			id: 'f',
			instrument_id: 'i-2',
			ticker: 'GOOGL',
			name: '알파벳',
			currency: 'USD',
			entry_date: '2026-12-02',
			price: 300,
			avg_price: 250,
			qty: 2
		}), // +100 USD = 140,000원
		sell({
			id: 'g',
			instrument_id: 'i-2',
			ticker: 'GOOGL',
			name: '알파벳',
			currency: 'USD',
			entry_date: '2026-12-04',
			price: 280,
			avg_price: 250,
			qty: 1
		}), // +30 USD 환산 불가
		// 평균 단가 없음
		sell({ id: 'h', entry_date: '2026-12-05', avg_price: null })
	];
	const s = summarizeRealized(rows, fx);

	it('건수·승률(본전은 이익이 아님)·평균 단가 없음', () => {
		expect(s.counted).toBe(7);
		expect(s.missingAvg).toBe(1);
		expect(s.wins).toBe(5);
		expect(s.winRate).toBeCloseTo(5 / 7, 10);
	});
	it('원화 합 = 원화 매도 + 환산 가능한 달러 매도, 환산 불가는 따로', () => {
		expect(s.totalKrw).toBe(100_000 - 50_000 + 0 + 100_000 + 100_000 + 140_000);
		expect(s.noFx).toBe(1);
		expect(s.usd).toEqual({ pnl: 130, n: 2 });
	});
	it('월별 합은 환산 가능한 손익만', () => {
		expect(s.months).toEqual([
			{ month: '2026-11', krw: 50_000, n: 2 },
			{ month: '2026-12', krw: 340_000, n: 4 }
		]);
	});
	it('종목별: 건수·승수·원화·달러', () => {
		const g = s.stocks.find((x) => x.ticker === 'GOOGL')!;
		expect(g).toMatchObject({ n: 2, wins: 2, krw: 140_000, usd: 130, usdN: 2, noFx: 1 });
		const k = s.stocks.find((x) => x.ticker === '005930')!;
		expect(k).toMatchObject({ n: 5, wins: 3, krw: 250_000, usd: 0, usdN: 0 });
		expect(s.stocks[0]!.ticker).toBe('005930'); // |원화 손익| 큰 순
	});
	it('최근 날짜 순 정렬(같은 날은 id 순)', () => {
		expect(s.trades.map((t) => t.id)).toEqual(['h', 'g', 'e', 'f', 'c', 'd', 'b', 'a']);
	});
	it('매도 없음 → 빈 상태(승률 null)', () => {
		expect(summarizeRealized([], noFx)).toMatchObject({
			counted: 0,
			winRate: null,
			totalKrw: 0,
			months: [],
			stocks: []
		});
	});
	it('손익 계산된 게 하나도 없으면(전부 평균 단가 없음) 승률 null', () => {
		const r = summarizeRealized([sell({ avg_price: null })], noFx);
		expect(r).toMatchObject({ counted: 0, missingAvg: 1, winRate: null });
	});
});

describe('B5 리뷰 M-1 · Nit — 추정 환율과 잘못된 매도', () => {
	const usdSell = sell({
		id: 'sg',
		instrument_id: 'i-s',
		ticker: 'SGOV',
		name: 'SGOV',
		currency: 'USD',
		entry_date: '2026-12-09',
		price: 101,
		avg_price: 100,
		qty: 10
	});
	const fx = new Map([['2026-12-09', 1330]]);
	it('그날 환율이 추정값이면 값이 있어도 환산 불가(estFx로 센다)', () => {
		expect(realizedTrade(usdSell, fx, new Set(['2026-12-09']))).toMatchObject({
			pnl: 10,
			krw: null,
			krwState: 'no_fx'
		});
		const s = summarizeRealized([usdSell], fx, new Set(['2026-12-09']));
		expect(s).toMatchObject({ totalKrw: 0, noFx: 1, estFx: 1, usd: { pnl: 10, n: 1 } });
		expect(s.months).toEqual([]);
	});
	it('추정 표시가 없는 날은 그대로 환산(estFx 0)', () => {
		const s = summarizeRealized([usdSell], fx, new Set(['2026-12-08']));
		expect(s).toMatchObject({ totalKrw: 13_300, noFx: 0, estFx: 0 });
	});
	it('가격·수량·통화가 잘못된 매도는 invalid로 센다(평균 단가 없음과 따로)', () => {
		const s = summarizeRealized(
			[
				sell({ id: 'ok' }),
				sell({ id: 'p0', price: 0 }),
				sell({ id: 'q', qty: null }),
				sell({ id: 'c', currency: 'JPY' }),
				sell({ id: 'na', avg_price: null })
			],
			noFx
		);
		expect(s).toMatchObject({ counted: 1, missingAvg: 1, invalid: 3 });
		expect(s.trades.map((t) => t.id).sort()).toEqual(['na', 'ok']);
	});
});
