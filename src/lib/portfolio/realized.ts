/**
 * B5 실현손익(순수 함수). 원천은 매도 일지(kind='sell')의 price·qty·avg_price(매도 시점 평균 단가)·currency 뿐이다.
 * - 손익 = (매도가 − 평균 단가) × 수량. 세금·수수료는 넣지 않는다(정확한 값이 없음).
 * - 평균 단가가 없거나 값이 이상하면 그 매도는 계산에서 빼고 건수만 알린다(어림값을 쓰지 않는다).
 * - 달러 매도는 달러 손익을 그대로 보이고, 원화 환산은 **그 매도일에 확정된 usdkrw가 있을 때만** 한다. 없으면 환산 불가.
 *   그날 피드가 usdkrw를 추정값으로 표시했으면(estFx) 값이 있어도 환산 불가(B5 리뷰 M-1, 추정 대체 없음).
 * - 가격·수량·통화가 잘못된 매도는 계산에서 빼고 '제외' 건수(invalid)로 알린다(B5 리뷰 Nit).
 * - 승률 = 이익 매도(손익 > 0) 수 / 계산된 매도 수. 본전(0)은 이익으로 세지 않는다.
 */

export type SellInput = {
	id: string;
	entry_date: string;
	instrument_id: string;
	ticker: string;
	name: string;
	price: number | null;
	qty: number | null;
	avg_price: number | null;
	currency: string | null;
};

/** 그날(YYYY-MM-DD) 저장된 usdkrw. 없는 날은 키가 없다. */
export type FxByDate = ReadonlyMap<string, number>;
/** 피드 요약이 usdkrw를 추정값으로 표시한 날짜(값이 있어도 환산에 안 쓴다) */
export type EstFxDates = ReadonlySet<string>;
const NO_EST: EstFxDates = new Set();

export type KrwState = 'krw' | 'converted' | 'no_fx' | 'no_avg';

export type RealizedTrade = {
	id: string;
	date: string;
	instrument_id: string;
	ticker: string;
	name: string;
	currency: 'KRW' | 'USD';
	qty: number;
	price: number;
	avg: number | null;
	/** 통화 그대로의 손익. 평균 단가가 없으면 null */
	pnl: number | null;
	/** 평균 단가 대비 % */
	pct: number | null;
	/** 원화 손익(원화 매도 = pnl, 달러 매도 = pnl × 그날 usdkrw). 계산 못 하면 null */
	krw: number | null;
	krwState: KrwState;
};

export type MonthBar = { month: string; krw: number; n: number };
export type StockRow = {
	instrument_id: string;
	ticker: string;
	name: string;
	n: number;
	wins: number;
	/** 원화 환산 가능한 손익 합 */
	krw: number;
	/** 달러 매도의 달러 손익 합 */
	usd: number;
	usdN: number;
	noFx: number;
};

export type RealizedSummary = {
	trades: RealizedTrade[];
	/** 손익을 계산한 매도 수(평균 단가 있음) */
	counted: number;
	/** 평균 단가가 없어 뺀 매도 수 */
	missingAvg: number;
	wins: number;
	/** 0~1, 계산된 매도가 없으면 null */
	winRate: number | null;
	/** 원화 손익 합(원화 매도 + 환산 가능한 달러 매도) */
	totalKrw: number;
	/** 달러 매도의 달러 손익 합과 건수 */
	usd: { pnl: number; n: number };
	/** 그날 확정 usdkrw가 없어 원화로 못 바꾼 달러 매도 수(추정 환율인 날 포함) */
	noFx: number;
	/** noFx 중 그날 환율이 추정값이라 뺀 수 */
	estFx: number;
	/** 가격·수량·통화가 잘못돼 뺀 매도 수 */
	invalid: number;
	months: MonthBar[];
	stocks: StockRow[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const pos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

export function realizedTrade(
	s: SellInput,
	fx: FxByDate,
	estFx: EstFxDates = NO_EST
): RealizedTrade | null {
	const currency: 'KRW' | 'USD' | null =
		s.currency === 'KRW' ? 'KRW' : s.currency === 'USD' ? 'USD' : null;
	if (!currency) return null;
	if (!pos(s.price) || !pos(s.qty)) return null;
	const base = {
		id: s.id,
		date: s.entry_date,
		instrument_id: s.instrument_id,
		ticker: s.ticker,
		name: s.name,
		currency,
		qty: s.qty,
		price: s.price
	};
	if (!pos(s.avg_price)) {
		return { ...base, avg: null, pnl: null, pct: null, krw: null, krwState: 'no_avg' };
	}
	const pnl = r2((s.price - s.avg_price) * s.qty);
	const pct = (s.price / s.avg_price - 1) * 100;
	if (currency === 'KRW') return { ...base, avg: s.avg_price, pnl, pct, krw: pnl, krwState: 'krw' };
	const rate = estFx.has(s.entry_date) ? undefined : fx.get(s.entry_date);
	if (!pos(rate)) return { ...base, avg: s.avg_price, pnl, pct, krw: null, krwState: 'no_fx' };
	return { ...base, avg: s.avg_price, pnl, pct, krw: r2(pnl * rate), krwState: 'converted' };
}

export function summarizeRealized(
	sells: readonly SellInput[],
	fx: FxByDate,
	estFx: EstFxDates = NO_EST
): RealizedSummary {
	const all = sells.map((s) => realizedTrade(s, fx, estFx));
	const trades = all
		.filter((t): t is RealizedTrade => t !== null)
		.sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? 1 : -1));
	const counted = trades.filter((t) => t.pnl !== null);
	const wins = counted.filter((t) => (t.pnl ?? 0) > 0).length;
	const usdTrades = counted.filter((t) => t.currency === 'USD');
	const monthMap = new Map<string, MonthBar>();
	const stockMap = new Map<string, StockRow>();
	let totalKrw = 0;
	for (const t of counted) {
		if (t.krw !== null) {
			totalKrw += t.krw;
			const m = t.date.slice(0, 7);
			const bar = monthMap.get(m) ?? { month: m, krw: 0, n: 0 };
			bar.krw = r2(bar.krw + t.krw);
			bar.n += 1;
			monthMap.set(m, bar);
		}
		const s = stockMap.get(t.instrument_id) ?? {
			instrument_id: t.instrument_id,
			ticker: t.ticker,
			name: t.name,
			n: 0,
			wins: 0,
			krw: 0,
			usd: 0,
			usdN: 0,
			noFx: 0
		};
		s.n += 1;
		if ((t.pnl ?? 0) > 0) s.wins += 1;
		if (t.krw !== null) s.krw = r2(s.krw + t.krw);
		if (t.currency === 'USD') {
			s.usd = r2(s.usd + (t.pnl ?? 0));
			s.usdN += 1;
			if (t.krwState === 'no_fx') s.noFx += 1;
		}
		stockMap.set(t.instrument_id, s);
	}
	return {
		trades,
		counted: counted.length,
		missingAvg: trades.length - counted.length,
		wins,
		winRate: counted.length ? wins / counted.length : null,
		totalKrw: r2(totalKrw),
		usd: { pnl: r2(usdTrades.reduce((a, t) => a + (t.pnl ?? 0), 0)), n: usdTrades.length },
		noFx: usdTrades.filter((t) => t.krwState === 'no_fx').length,
		estFx: usdTrades.filter((t) => t.krwState === 'no_fx' && estFx.has(t.date)).length,
		invalid: all.length - trades.length,
		months: [...monthMap.values()].sort((a, b) => (a.month < b.month ? -1 : 1)),
		stocks: [...stockMap.values()].sort(
			(a, b) => Math.abs(b.krw) - Math.abs(a.krw) || (a.ticker < b.ticker ? -1 : 1)
		)
	};
}
