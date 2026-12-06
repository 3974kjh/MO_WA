/**
 * t502 가계 계산(순수 함수, 클라이언트·서버 공용). 실제 그래프는 입력한 값만 쓰고(빈 달을 채우지 않음),
 * 예정(다음 달)·미래 예상은 등록한 예정 금액과 가정값으로만 계산해 '예정'·'예상'으로 표시한다.
 */
import {
	addMonths,
	isLiability,
	kindRate,
	monthIndex,
	type AccountKind,
	type FlowDir,
	type HhAccount,
	type HhCell,
	type HhFlow,
	type HhSettings,
	type Month
} from './model';

/** 이 달에 예정된 금액(주기·기간 반영). 보관된 항목은 0. */
export function plannedAmount(f: HhFlow, m: Month): number {
	if (f.archived || m < f.start_month || (f.end_month != null && m > f.end_month)) return 0;
	if (f.cycle === 'once') return m === f.start_month ? f.amount : 0;
	if (f.cycle === 'yearly') return m.slice(5, 7) === f.start_month.slice(5, 7) ? f.amount : 0;
	return f.amount;
}

/** id → (month → value) */
export type CellMap = Map<string, Map<Month, number>>;
export function cellMap(cells: readonly HhCell[]): CellMap {
	const out: CellMap = new Map();
	for (const c of cells) {
		let row = out.get(c.id);
		if (!row) out.set(c.id, (row = new Map()));
		row.set(c.month, c.value);
	}
	return out;
}

export interface MonthCash {
	month: Month;
	income: number;
	fixed: number;
	variable: number;
	saving: number;
	/** 수입 − 고정 − 변동 − 저축 */
	left: number;
	/** 실제로 입력한 칸 수 / 예정만 쓴 항목 수 */
	actual: number;
	planned: number;
	items: Array<{ flow: HhFlow; value: number; actual: boolean }>;
}

/**
 * 한 달 현금흐름. mode='plan'이면 예정 금액만, 'mixed'는 입력값이 있으면 그 값·없으면 예정,
 * 'actual'은 입력한 값만(예정은 넣지 않는다 — 실제 그래프용).
 */
export function monthCash(
	flows: readonly HhFlow[],
	values: CellMap,
	m: Month,
	mode: 'plan' | 'mixed' | 'actual' = 'mixed'
): MonthCash {
	const sums: Record<FlowDir, number> = { income: 0, fixed: 0, variable: 0, saving: 0 };
	let actual = 0;
	let planned = 0;
	const items: MonthCash['items'] = [];
	for (const f of flows) {
		if (f.archived) continue;
		const entered = mode === 'plan' ? undefined : values.get(f.id)?.get(m);
		let v: number;
		let isActual = false;
		if (entered !== undefined) {
			v = entered;
			isActual = true;
			actual++;
		} else if (mode === 'actual') {
			continue;
		} else {
			v = plannedAmount(f, m);
			if (v === 0) continue;
			planned++;
		}
		sums[f.direction] += v;
		items.push({ flow: f, value: v, actual: isActual });
	}
	return {
		month: m,
		...sums,
		left: sums.income - sums.fixed - sums.variable - sums.saving,
		actual,
		planned,
		items: items.sort((a, b) => b.value - a.value)
	};
}

export interface LatestBalance {
	value: number;
	month: Month;
}

/** 계좌별로 upto 달(포함)까지 마지막으로 입력한 잔액 */
export function latestBalances(
	accounts: readonly HhAccount[],
	balances: CellMap,
	upto: Month
): Map<string, LatestBalance> {
	const out = new Map<string, LatestBalance>();
	for (const a of accounts) {
		const row = balances.get(a.id);
		if (!row) continue;
		let best: Month | null = null;
		for (const m of row.keys()) if (m <= upto && (best == null || m > best)) best = m;
		if (best != null) out.set(a.id, { value: row.get(best)!, month: best });
	}
	return out;
}

export interface Totals {
	assets: number;
	liabilities: number;
	net: number;
	stock: number | null;
	byKind: Partial<Record<AccountKind | 'stock', number>>;
	/** 잔액을 한 번도 적지 않은 (보관 안 된) 계좌 수 */
	missing: number;
	/** 반영한 잔액 중 가장 오래된 달 */
	oldest: Month | null;
}

export function totals(
	accounts: readonly HhAccount[],
	latest: Map<string, LatestBalance>,
	stockKrw: number | null
): Totals {
	let assets = 0;
	let liabilities = 0;
	let missing = 0;
	let oldest: Month | null = null;
	const byKind: Totals['byKind'] = {};
	for (const a of accounts) {
		if (a.archived) continue;
		const b = latest.get(a.id);
		if (!b) {
			missing++;
			continue;
		}
		if (oldest == null || b.month < oldest) oldest = b.month;
		byKind[a.kind] = (byKind[a.kind] ?? 0) + b.value;
		if (isLiability(a.kind)) liabilities += b.value;
		else assets += b.value;
	}
	if (stockKrw != null && stockKrw > 0) {
		assets += stockKrw;
		byKind.stock = stockKrw;
	}
	return {
		assets,
		liabilities,
		net: assets - liabilities,
		stock: stockKrw,
		byKind,
		missing,
		oldest
	};
}

export interface HistoryPoint {
	month: Month;
	assets: number;
	liabilities: number;
	net: number;
	stock: number | null;
	byKind: Partial<Record<AccountKind | 'stock', number>>;
	/** 이 달에 잔액을 적은 계좌 수 / 그 전에 적은 적이 있는 계좌 수(빠진 계좌 확인용). 주식 기록도 1개로 센다 */
	entered: number;
	known: number;
}

/**
 * 자산 추이(실제 입력값만). 잔액을 하나라도 적은 달만 점이 된다. 그 달에 적지 않은 계좌는 더하지 않는다
 * (앞 달 값을 끌어오지 않음) — 대신 entered/known으로 '빠진 계좌'를 알린다. 주식은 그 달 마지막 기록이 있을 때만.
 */
export function assetHistory(
	accounts: readonly HhAccount[],
	balances: CellMap,
	stockByMonth: ReadonlyMap<Month, number>,
	opts: { includeArchived?: boolean } = {}
): HistoryPoint[] {
	const use = accounts.filter((a) => opts.includeArchived !== false || !a.archived);
	const months = new Set<Month>();
	for (const a of use) for (const m of balances.get(a.id)?.keys() ?? []) months.add(m);
	const sorted = [...months].sort();
	// 계좌를 '적어야 하는 달' = 처음 적은 달부터(보관한 계좌는 마지막으로 적은 달까지)
	const firstSeen = new Map<string, Month>();
	const lastSeen = new Map<string, Month>();
	for (const a of use) {
		const ms = [...(balances.get(a.id)?.keys() ?? [])].sort();
		if (!ms.length) continue;
		firstSeen.set(a.id, ms[0]);
		if (a.archived) lastSeen.set(a.id, ms[ms.length - 1]);
	}
	let stockFirst: Month | null = null;
	for (const m of stockByMonth.keys()) if (stockFirst == null || m < stockFirst) stockFirst = m;
	return sorted.map((m) => {
		let assets = 0;
		let liabilities = 0;
		let entered = 0;
		// 주식도 한 칸으로 센다: 기록이 시작된 뒤 그 달 기록이 없으면 '빠짐'
		let known = stockFirst != null && stockFirst <= m ? 1 : 0;
		const byKind: HistoryPoint['byKind'] = {};
		for (const a of use) {
			const fs = firstSeen.get(a.id);
			const ls = lastSeen.get(a.id);
			if (fs != null && fs <= m && (ls == null || m <= ls)) known++;
			const v = balances.get(a.id)?.get(m);
			if (v === undefined) continue;
			entered++;
			byKind[a.kind] = (byKind[a.kind] ?? 0) + v;
			if (isLiability(a.kind)) liabilities += v;
			else assets += v;
		}
		const stock = stockByMonth.get(m) ?? null;
		if (stock != null) {
			assets += stock;
			byKind.stock = stock;
			entered++;
		}
		return {
			month: m,
			assets,
			liabilities,
			net: assets - liabilities,
			stock,
			byKind,
			entered,
			known
		};
	});
}

/** portfolio_snapshots(일별) → 달마다 마지막 기록 */
/** 빠진 계좌 없이 적은 달만(그래프·증감 비교용 — 빈 칸을 앞 달 값으로 채우지 않고 그 달을 뺀다) */
export const completeHistory = (h: readonly HistoryPoint[]) =>
	h.filter((p) => p.entered >= p.known);

export function stockMonthly(
	points: ReadonlyArray<{ as_of: string; total: number }>
): Map<Month, number> {
	const out = new Map<Month, { d: string; v: number }>();
	for (const p of points) {
		const m = p.as_of.slice(0, 7);
		const cur = out.get(m);
		if (!cur || p.as_of > cur.d) out.set(m, { d: p.as_of, v: p.total });
	}
	return new Map([...out].map(([m, x]) => [m, x.v]));
}

export interface ProjectionPoint {
	/** 0 = 시작(지금), 1 = 1년 뒤 … */
	year: number;
	month: Month;
	assets: number;
	liabilities: number;
	net: number;
	/** 물가 반영(지금 돈 가치) 순자산 */
	realNet: number;
	/** 그 해 12개월 합(year 0은 0) */
	income: number;
	spend: number;
	saved: number;
}

export interface ProjectionInput {
	accounts: readonly HhAccount[];
	flows: readonly HhFlow[];
	latest: Map<string, LatestBalance>;
	stockKrw: number | null;
	settings: HhSettings;
	start: Month;
}

const monthlyRate = (annualPct: number) => Math.pow(1 + annualPct / 100, 1 / 12) - 1;

/**
 * 미래 예상(가정 기반). 시작 = 지금까지 입력한 마지막 잔액 + 주식 평가금액.
 * 매달: 예정 수입(해마다 소득 인상률) − 예정 지출(grows면 해마다 물가 상승률) − 저축.
 *  - 저축 항목이 계좌에 연결돼 있으면 그 계좌에 더하고, 아니면 '모은 돈' 칸에 더한다.
 *  - 고정지출이 대출 계좌에 연결돼 있으면 상환으로 보고 대출 잔액을 줄인다(0 아래로 내려가지 않음).
 *  - 남는 돈 × 모으는 비율은 '모은 돈'(현금 이자율)에, 모자라면 '모은 돈'에서 뺀다.
 *  - 계좌는 계좌 이율(없으면 종류별 가정값), 주식은 주식 수익률로 매달 복리. 대출은 이자가 붙는다.
 */
export function project(input: ProjectionInput): ProjectionPoint[] {
	const s = input.settings;
	const years = Math.max(1, Math.min(40, Math.round(s.projection_years)));
	const active = input.accounts.filter((a) => !a.archived);
	const bal = new Map<string, number>();
	for (const a of active) bal.set(a.id, input.latest.get(a.id)?.value ?? 0);
	const rate = new Map<string, number>(
		active.map((a) => [a.id, monthlyRate(a.annual_rate_pct ?? kindRate(a.kind, s))])
	);
	const kindOf = new Map(active.map((a) => [a.id, a.kind]));
	let stock = s.include_stocks ? Math.max(0, input.stockKrw ?? 0) : 0;
	const stockR = monthlyRate(s.invest_return_pct);
	let pool = 0;
	const poolR = monthlyRate(s.cash_rate_pct);
	const save = Math.max(0, Math.min(100, s.surplus_save_pct)) / 100;
	const flows = input.flows.filter((f) => !f.archived);

	const snap = (year: number, m: Month, inc: number, sp: number, sv: number): ProjectionPoint => {
		let assets = stock + Math.max(0, pool);
		let liabilities = pool < 0 ? -pool : 0;
		for (const a of active) {
			const v = bal.get(a.id) ?? 0;
			if (kindOf.get(a.id) === 'loan') liabilities += v;
			else assets += v;
		}
		const net = assets - liabilities;
		const deflate = Math.pow(1 + s.inflation_pct / 100, year);
		return {
			year,
			month: m,
			assets: Math.round(assets),
			liabilities: Math.round(liabilities),
			net: Math.round(net),
			realNet: Math.round(net / (deflate || 1)),
			income: Math.round(inc),
			spend: Math.round(sp),
			saved: Math.round(sv)
		};
	};

	const out: ProjectionPoint[] = [snap(0, input.start, 0, 0, 0)];
	let inc = 0;
	let sp = 0;
	let sv = 0;
	const startIdx = monthIndex(input.start);
	for (let k = 1; k <= years * 12; k++) {
		const m = addMonths(input.start, k);
		const yearsIn = Math.floor((monthIndex(m) - startIdx - 1) / 12);
		const gInc = Math.pow(1 + s.income_growth_pct / 100, yearsIn);
		const gExp = Math.pow(1 + s.inflation_pct / 100, yearsIn);
		// 1) 이자·수익
		for (const [id, v] of bal) bal.set(id, v * (1 + (rate.get(id) ?? 0)));
		stock *= 1 + stockR;
		pool *= pool > 0 ? 1 + poolR : 1;
		// 2) 현금흐름
		let income = 0;
		let spend = 0;
		let saving = 0;
		for (const f of flows) {
			const base = plannedAmount(f, m);
			if (base === 0) continue;
			const v = base * (f.grows ? (f.direction === 'income' ? gInc : gExp) : 1);
			if (f.direction === 'income') {
				income += v;
				continue;
			}
			const linked = f.account_id != null && bal.has(f.account_id) ? f.account_id : null;
			if (f.direction === 'saving') {
				saving += v;
				if (linked && kindOf.get(linked) !== 'loan') bal.set(linked, bal.get(linked)! + v);
				else if (linked) bal.set(linked, Math.max(0, bal.get(linked)! - v));
				else pool += v;
				continue;
			}
			spend += v;
			if (linked && kindOf.get(linked) === 'loan')
				bal.set(linked, Math.max(0, bal.get(linked)! - v));
		}
		const left = income - spend - saving;
		pool += left > 0 ? left * save : left;
		inc += income;
		sp += spend;
		sv += saving + (left > 0 ? left * save : 0);
		if (k % 12 === 0) {
			out.push(snap(k / 12, m, inc, sp, sv));
			inc = sp = sv = 0;
		}
	}
	return out;
}

/** 'n년 뒤' 표시용 */
export const yearsLabel = (y: number) => (y === 0 ? '지금' : `${y}년 뒤`);
