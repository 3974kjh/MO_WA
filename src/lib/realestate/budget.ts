/**
 * B6 내 집 마련 예산 계산기(순수 함수, 브라우저에서 계산). 금액은 모두 '만 원' 단위(실거래 중앙값·호가와 같은 단위).
 * - 규제 숫자(LTV·금리·기간·취득세·중개비·월 상환 한도)는 코드에 기본값으로 넣지 않는다. 사용자가 넣고, 이 기기(localStorage)에만 남는다.
 * - 가정 기반 · 예상: 저축은 매달 같은 금액이 쌓이고 단지 가격은 지금 그대로라고 본다(수익률·집값 변동 없음).
 * - 자기자금 + 대출 − 부대비용 = 살 수 있는 값. 부대비용 = 가격 × (취득세율 + 중개비율).
 */

/** 'n개월 뒤 가능'으로 보는 최대 개월(그 뒤는 '어려움'). 규제가 아니라 화면 가정이다. */
export const HORIZON_MONTHS = 120;
const MAN_PER_WON = 1e4;

export type LoanMode = 'ltv' | 'amount';
export type PriceBasis = 'med' | 'ask';

/** 화면 입력(문자열 그대로 저장). 빈 문자열 = 안 넣음. */
export interface BudgetForm {
	/** 자기자금 직접 입력(만 원). 비우면 가계 값 */
	ownMan: string;
	/** 가계의 주식 평가금액을 자기자금에 넣을지. null = 가계 설정(미래 예상의 '주식 포함')을 따른다 */
	withStock: boolean | null;
	/** 가계에 적어 둔 '부동산' 자산을 자기자금에 넣을지(사는 집이 아닌 보유 부동산) */
	withHome: boolean;
	/** 월 저축 직접 입력(만 원). 비우면 가계 값 */
	savingMan: string;
	loanMode: LoanMode;
	ltvPct: string;
	loanMan: string;
	ratePct: string;
	years: string;
	/** 월 상환 한도(만 원). 비우면 한도 없음 */
	payMan: string;
	acqPct: string;
	brokerPct: string;
	basis: PriceBasis;
	/** 내 매수 기준: 지역 앞글자(쉼표로 여러 개), 가격 상한(만 원), 최소 세대수 */
	regions: string;
	maxPriceMan: string;
	minHouseholds: string;
	onlyMatch: boolean;
}

/**
 * 기본값. 규제 숫자는 전부 빈칸이다. 매수 기준(서울·경기, 7억 이하, 500세대 이상)은 사용자의 개인 기준이라 처음 값으로 넣고,
 * 화면에서 바꿀 수 있다.
 */
export const DEFAULT_FORM: Readonly<BudgetForm> = Object.freeze({
	ownMan: '',
	withStock: null,
	withHome: false,
	savingMan: '',
	loanMode: 'ltv',
	ltvPct: '',
	loanMan: '',
	ratePct: '',
	years: '',
	payMan: '',
	acqPct: '',
	brokerPct: '',
	basis: 'med',
	regions: '서울, 경기',
	maxPriceMan: '70000',
	minHouseholds: '500',
	onlyMatch: false
});

/** 가계 요약(서버가 읽어 내려 주는 값, 원 단위). 가계 표가 없거나 못 읽으면 null */
export interface HhBudget {
	month: string;
	/** 계좌 기준 순자산(자산 − 대출). 주식 평가금액 제외, 가계에 적은 부동산 자산 포함 */
	netKrw: number;
	/** 그 가운데 가계의 '부동산' 종류 자산 합 */
	homeKrw: number;
	/** 주식 평가금액(못 읽으면 null) */
	stockKrw: number | null;
	/** 가계 설정의 '주식 포함' */
	stockDefaultOn: boolean;
	/** 다음 달 예정 저축·투자 합 */
	savingKrw: number;
	/** 다음 달 예정 수입 − 지출·저축(남는 돈, 음수면 0) */
	surplusKrw: number;
	/** 남는 돈 중 모으는 비율(%) */
	surplusPct: number;
	/** 잔액을 한 번도 안 적은 계좌 수 */
	missing: number;
	/** 반영한 잔액 중 가장 오래된 달(YYYY-MM) */
	oldest: string | null;
}

export interface Candidate {
	id: string;
	name: string;
	region: string;
	households: number | null;
	/** 최근 실거래 중앙값(만 원) */
	medMan: number | null;
	/** 호가 하단(만 원) */
	askMan: number | null;
	priceAsOf: string | null;
}

/* ───────────── 입력 읽기 ───────────── */

type NumField = { v: number | null; bad: boolean; neg?: true; comma?: true };
/**
 * 빈칸 → {null,false}, 숫자 → 값, 그 밖 → bad.
 * - 금액(기본): 쉼표는 천 단위 구분으로 보고 지운다('15,000' → 15000).
 * - 비율(`decimal: true`): 쉼표를 지우지 않는다 — '1,0'이 10%가 되지 않게 bad + comma로 알린다(B6 Nit).
 * - 음수는 bad + neg(메시지를 '0 이상'으로 — B6 Nit).
 */
export function readNum(s: string, opts: { decimal?: boolean } = {}): NumField {
	let t = s.replace(/\s/g, '');
	if (t === '') return { v: null, bad: false };
	if (opts.decimal) {
		if (t.includes(',')) return { v: null, bad: true, comma: true };
	} else t = t.replace(/,/g, '');
	if (/^-\d+(\.\d+)?$/.test(t)) return { v: null, bad: true, neg: true };
	if (!/^\d+(\.\d+)?$/.test(t)) return { v: null, bad: true };
	const n = Number(t);
	return Number.isFinite(n) ? { v: n, bad: false } : { v: null, bad: true };
}

export interface Params {
	/** 자기자금(만 원, 0 이상) */
	own: number;
	/** 월 저축(만 원, 0 이상) */
	saving: number;
	mode: LoanMode;
	/** 0~1 (mode='ltv') */
	ltv: number;
	/** 만 원 (mode='amount') */
	loanFixed: number;
	/** 연 %, 기간(년). 둘 다 있어야 월 상환액을 계산한다 */
	ratePct: number | null;
	years: number | null;
	/** 월 상환 한도로 받을 수 있는 대출 원금 상한(만 원). 한도가 없으면 Infinity */
	payCap: number;
	/** 월 상환 한도(만 원), 없으면 null */
	payLimit: number | null;
	/** 부대비용률(취득세 + 중개비), 0~1 */
	cost: number;
	basis: PriceBasis;
}

export interface Resolved {
	params: Params | null;
	/** 계산을 막는 입력 오류 */
	issues: string[];
	/** 계산은 하되 알려야 할 가정 */
	notes: string[];
	/** 자기자금이 어디서 왔는지 */
	ownSource: 'manual' | 'household' | 'none';
	savingSource: 'manual' | 'household' | 'none';
}

const RANGE = {
	money: [0, 1e8] as const,
	pct: [0, 100] as const,
	rate: [0, 30] as const,
	costPct: [0, 20] as const,
	years: [1, 50] as const
};

/** 월 상환액(원리금균등). 금리 0이면 단순 나눗셈. 원금·상환액은 같은 단위. */
export function annuityPayment(principal: number, ratePct: number, years: number): number {
	const n = Math.round(years * 12);
	if (principal <= 0 || n <= 0) return 0;
	const r = ratePct / 100 / 12;
	if (r === 0) return principal / n;
	return (principal * r) / (1 - Math.pow(1 + r, -n));
}

/** 월 상환액으로 받을 수 있는 원금(annuityPayment의 역). */
export function principalForPayment(payment: number, ratePct: number, years: number): number {
	const n = Math.round(years * 12);
	if (payment <= 0 || n <= 0) return 0;
	const r = ratePct / 100 / 12;
	if (r === 0) return payment * n;
	return (payment * (1 - Math.pow(1 + r, -n))) / r;
}

export function hhOwnMan(hh: HhBudget, withStock: boolean, withHome: boolean): number {
	const krw = hh.netKrw - (withHome ? 0 : hh.homeKrw) + (withStock ? (hh.stockKrw ?? 0) : 0);
	return krw / MAN_PER_WON;
}

export function hhSavingMan(hh: HhBudget): number {
	return (hh.savingKrw + (hh.surplusKrw * hh.surplusPct) / 100) / MAN_PER_WON;
}

/** 입력 → 계산 값. 오류가 하나라도 있으면 params는 null. */
export function resolveParams(form: BudgetForm, hh: HhBudget | null): Resolved {
	const issues: string[] = [];
	const notes: string[] = [];
	const get = (
		label: string,
		s: string,
		[lo, hi]: readonly [number, number],
		unit: string,
		decimal = false
	): number | null => {
		const f = readNum(s, { decimal });
		const range = `${lo.toLocaleString('ko-KR')}~${hi.toLocaleString('ko-KR')}${unit}`;
		if (f.neg) {
			issues.push(`${label}은(는) 0보다 작을 수 없어요. ${range} 사이로 넣어 주세요.`);
			return null;
		}
		if (f.comma) {
			issues.push(`${label}은(는) 소수점을 '.'으로 넣어 주세요(예: 1.5).`);
			return null;
		}
		if (f.bad) {
			issues.push(`${label}은(는) 숫자로 넣어 주세요.`);
			return null;
		}
		if (f.v !== null && (f.v < lo || f.v > hi)) {
			issues.push(`${label}은(는) ${range} 사이로 넣어 주세요.`);
			return null;
		}
		return f.v;
	};

	const ownIn = get('자기자금', form.ownMan, RANGE.money, '만 원');
	const savIn = get('월 저축', form.savingMan, RANGE.money, '만 원');
	const ltvIn = get('대출 비율(LTV)', form.ltvPct, RANGE.pct, '%', true);
	const loanIn = get('대출 금액', form.loanMan, RANGE.money, '만 원');
	const rateIn = get('금리', form.ratePct, RANGE.rate, '%', true);
	const yearsIn = get('대출 기간', form.years, RANGE.years, '년', true);
	const payIn = get('월 상환 한도', form.payMan, RANGE.money, '만 원');
	const acqIn = get('취득세율', form.acqPct, RANGE.costPct, '%', true);
	const brokerIn = get('중개비율', form.brokerPct, RANGE.costPct, '%', true);
	if (yearsIn !== null && !Number.isInteger(yearsIn))
		issues.push('대출 기간은 1년 단위 정수로 넣어 주세요.');

	let own = 0;
	let ownSource: Resolved['ownSource'] = 'none';
	if (ownIn !== null) {
		own = ownIn;
		ownSource = 'manual';
	} else if (hh) {
		const raw = hhOwnMan(hh, form.withStock ?? hh.stockDefaultOn, form.withHome);
		if (raw < 0) notes.push('가계 순자산이 0보다 작아 자기자금은 0원으로 계산해요.');
		own = Math.max(0, raw);
		ownSource = 'household';
		if (hh.missing > 0)
			notes.push(`잔액을 적지 않은 계좌 ${hh.missing}개는 자기자금에 넣지 못했어요.`);
	} else {
		notes.push('가계 자산을 읽지 못했어요. 자기자금을 직접 넣어 주세요(지금은 0원).');
	}

	let saving = 0;
	let savingSource: Resolved['savingSource'] = 'none';
	if (savIn !== null) {
		saving = savIn;
		savingSource = 'manual';
	} else if (hh) {
		saving = Math.max(0, hhSavingMan(hh));
		savingSource = 'household';
	}
	if (saving <= 0)
		notes.push('월 저축이 0원이라 모아서 사는 경우는 계산하지 않아요(지금 가능한지만 봐요).');

	const mode = form.loanMode;
	const ltv = mode === 'ltv' ? (ltvIn ?? 0) / 100 : 0;
	const loanFixed = mode === 'amount' ? (loanIn ?? 0) : 0;
	if ((mode === 'ltv' ? ltvIn : loanIn) === null && !issues.length)
		notes.push('대출 정보를 넣지 않아 대출 없이 계산해요.');
	if (acqIn === null || brokerIn === null)
		notes.push(
			`${[acqIn === null ? '취득세율' : '', brokerIn === null ? '중개비율' : ''].filter(Boolean).join('·')}을(를) 넣지 않아 0%로 계산해요.`
		);

	const hasLoan = (mode === 'ltv' ? ltv : loanFixed) > 0;
	if (payIn !== null && (rateIn === null || yearsIn === null))
		issues.push('월 상환 한도를 쓰려면 금리와 대출 기간도 넣어 주세요.');
	if (hasLoan && (rateIn === null || yearsIn === null) && payIn === null)
		notes.push('금리·대출 기간을 넣으면 월 상환액을 보여 드려요.');

	if (issues.length) return { params: null, issues, notes, ownSource, savingSource };

	const payCap =
		payIn !== null && rateIn !== null && yearsIn !== null
			? principalForPayment(payIn, rateIn, yearsIn)
			: Infinity;
	return {
		params: {
			own,
			saving,
			mode,
			ltv,
			loanFixed,
			ratePct: rateIn,
			years: yearsIn,
			payCap,
			payLimit: payIn,
			cost: ((acqIn ?? 0) + (brokerIn ?? 0)) / 100,
			basis: form.basis
		},
		issues,
		notes,
		ownSource,
		savingSource
	};
}

/* ───────────── 계산 ───────────── */

/** 가격(만 원)에서 받을 수 있는 대출(만 원): 비율 또는 금액, 월 상환 한도 상한, 가격을 넘지 않음 */
export function loanFor(price: number, p: Params): number {
	const base = p.mode === 'ltv' ? price * p.ltv : p.loanFixed;
	return Math.max(0, Math.min(base, p.payCap, price));
}

/** 그 가격을 사려면 있어야 하는 자기자금 = 가격 + 부대비용 − 대출 */
export function requiredOwn(price: number, p: Params): number {
	return price * (1 + p.cost) - loanFor(price, p);
}

/**
 * 지금 자기자금으로 살 수 있는 가장 비싼 가격(만 원). 자기자금 + 대출 − 부대비용 = 가격이 되는 값.
 * requiredOwn이 가격에 따라 줄지 않으므로 이분법으로 푼다.
 * 끝이 없는 경우는 하나뿐이다: 비율 대출이 가격 전부(LTV ≥ 100%)를 덮고, 월 상환 한도가 없고, 부대비용 0.
 * 그 밖에는 위쪽 끝을 두 배씩 늘려 찾는다(B6 Nit: 예전엔 10조 원을 넘으면 '제한 없음'으로 보였다).
 */
export function maxPrice(p: Params): number {
	if (p.mode === 'ltv' && p.ltv >= 1 && p.payCap === Infinity && p.cost <= 0) return Infinity;
	const ok = (x: number) => requiredOwn(x, p) <= p.own + 1e-9;
	let hi = 1e4;
	for (let i = 0; i < 200 && ok(hi); i++) hi *= 2;
	if (ok(hi)) return Infinity; // 숫자 범위를 넘는 값(입력 범위상 오지 않음)
	let lo = 0;
	for (let i = 0; i < 200 && hi - lo > 1e-9 * Math.max(1, hi); i++) {
		const mid = (lo + hi) / 2;
		if (ok(mid)) lo = mid;
		else hi = mid;
	}
	return lo < 1e-6 ? 0 : lo;
}

export type Status =
	| { kind: 'now' }
	| { kind: 'later'; months: number }
	| { kind: 'hard'; why: 'no_saving' | 'far' }
	| { kind: 'noprice' };

/** 가격(만 원)이 없으면 noprice. 있으면 지금 가능 / n개월 뒤 가능 / 어려움. */
export function judge(price: number | null, p: Params): Status {
	if (price === null || !(price > 0)) return { kind: 'noprice' };
	const short = requiredOwn(price, p) - p.own;
	if (short <= 1e-9) return { kind: 'now' };
	if (!(p.saving > 0)) return { kind: 'hard', why: 'no_saving' };
	const months = Math.ceil(short / p.saving - 1e-9);
	if (months > HORIZON_MONTHS) return { kind: 'hard', why: 'far' };
	return { kind: 'later', months };
}

export interface Limit {
	/** 매수 한도(만 원). Infinity면 제한 없음 */
	price: number;
	own: number;
	loan: number;
	costs: number;
	/** 월 상환액(만 원). 금리·기간이 없거나 대출 0이면 null */
	payment: number | null;
}

export function limitOf(p: Params): Limit {
	const price = maxPrice(p);
	if (!Number.isFinite(price)) return { price, own: p.own, loan: 0, costs: 0, payment: null };
	const loan = loanFor(price, p);
	return {
		price,
		own: p.own,
		loan,
		costs: price * p.cost,
		payment: paymentFor(loan, p)
	};
}

export function paymentFor(loan: number, p: Pick<Params, 'ratePct' | 'years'>): number | null {
	if (!(loan > 0) || p.ratePct === null || p.years === null) return null;
	return annuityPayment(loan, p.ratePct, p.years);
}

export interface CandidateView {
	c: Candidate;
	/** 기준 가격(만 원). 선택한 기준의 값이 없으면 null */
	price: number | null;
	status: Status;
	loan: number;
	payment: number | null;
	/** 내 매수 기준 */
	match: boolean;
	/** 맞지 않는 이유(지역·가격·세대수) */
	miss: Array<'region' | 'price' | 'households'>;
}

export function parseRegions(s: string): string[] {
	return s
		.split(/[,，\s]+/)
		.map((x) => x.trim())
		.filter(Boolean);
}

/** 후보 단지 판정과 정렬. 내 기준에 맞는 단지 먼저 → 가능한 순(지금, n개월 뒤 빠른 순, 어려움, 가격 없음) → 가격 낮은 순. */
export function evaluateCandidates(
	cands: readonly Candidate[],
	p: Params,
	form: Pick<BudgetForm, 'regions' | 'maxPriceMan' | 'minHouseholds'>
): CandidateView[] {
	const regions = parseRegions(form.regions);
	const maxP = readNum(form.maxPriceMan);
	const minH = readNum(form.minHouseholds);
	const rank = (s: Status) =>
		s.kind === 'now' ? 0 : s.kind === 'later' ? 1 + s.months / 1e4 : s.kind === 'hard' ? 2 : 3;
	const out = cands.map((c): CandidateView => {
		const price = p.basis === 'ask' ? c.askMan : c.medMan;
		const status = judge(price, p);
		const loan = price !== null && price > 0 ? loanFor(price, p) : 0;
		const miss: CandidateView['miss'] = [];
		if (regions.length && !regions.some((r) => c.region.startsWith(r))) miss.push('region');
		if (!maxP.bad && maxP.v !== null && (price === null || price > maxP.v)) miss.push('price');
		if (!minH.bad && minH.v !== null && (c.households === null || c.households < minH.v))
			miss.push('households');
		return {
			c,
			price,
			status,
			loan,
			payment: paymentFor(loan, p),
			match: miss.length === 0,
			miss
		};
	});
	return out.sort(
		(a, b) =>
			Number(b.match) - Number(a.match) ||
			rank(a.status) - rank(b.status) ||
			(a.price ?? Infinity) - (b.price ?? Infinity) ||
			a.c.name.localeCompare(b.c.name, 'ko')
	);
}

/* ───────────── 저장(이 기기) ───────────── */

export { CAN_STORAGE_KEY, CAN_MAX_AGE_DAYS } from './budgetFlag';

export const BUDGET_STORAGE_KEY = 'mowa.re.budget.v1';

const BOOL = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const STR = (v: unknown, d: string) => (typeof v === 'string' && v.length <= 40 ? v : d);

/** 저장된 값을 안전하게 읽는다: 모르는 칸은 버리고, 틀린 칸은 기본값. */
export function sanitizeForm(raw: unknown): BudgetForm {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const d = DEFAULT_FORM;
	return {
		ownMan: STR(r.ownMan, d.ownMan),
		withStock: r.withStock === true || r.withStock === false ? r.withStock : null,
		withHome: BOOL(r.withHome, d.withHome),
		savingMan: STR(r.savingMan, d.savingMan),
		loanMode: r.loanMode === 'amount' ? 'amount' : 'ltv',
		ltvPct: STR(r.ltvPct, d.ltvPct),
		loanMan: STR(r.loanMan, d.loanMan),
		ratePct: STR(r.ratePct, d.ratePct),
		years: STR(r.years, d.years),
		payMan: STR(r.payMan, d.payMan),
		acqPct: STR(r.acqPct, d.acqPct),
		brokerPct: STR(r.brokerPct, d.brokerPct),
		basis: r.basis === 'ask' ? 'ask' : 'med',
		regions: STR(r.regions, d.regions),
		maxPriceMan: STR(r.maxPriceMan, d.maxPriceMan),
		minHouseholds: STR(r.minHouseholds, d.minHouseholds),
		onlyMatch: BOOL(r.onlyMatch, d.onlyMatch)
	};
}

/** localStorage 접근은 막힌 환경(사생활 보호 모드 등)에서 던질 수 있어 모두 감싼다. */
export function loadForm(storage: Pick<Storage, 'getItem'> | null): BudgetForm {
	try {
		const t = storage?.getItem(BUDGET_STORAGE_KEY);
		return sanitizeForm(t ? JSON.parse(t) : null);
	} catch {
		return sanitizeForm(null);
	}
}

export function saveForm(storage: Pick<Storage, 'setItem'> | null, form: BudgetForm): boolean {
	try {
		storage?.setItem(BUDGET_STORAGE_KEY, JSON.stringify(form));
		return !!storage;
	} catch {
		return false;
	}
}

/* ───────────── 표시 글 ───────────── */

/** 만 원 → '3억 2,000만 원' / '8,500만 원' / '1조 2,000억 원' / '0원'. 반올림은 만 원 단위. */
export function fmtMan(man: number): string {
	if (!Number.isFinite(man)) return '제한 없음';
	const m = Math.round(Math.abs(man));
	const sign = man < 0 && m > 0 ? '−' : '';
	if (m === 0) return '0원';
	const jo = Math.floor(m / 1e8);
	const eok = Math.floor((m % 1e8) / 1e4);
	const rest = m % 1e4;
	const parts: string[] = [];
	if (jo) parts.push(`${jo.toLocaleString('ko-KR')}조`);
	if (eok) parts.push(`${eok.toLocaleString('ko-KR')}억`);
	if (rest) parts.push(`${rest.toLocaleString('ko-KR')}만`);
	return `${sign}${parts.join(' ')} 원`;
}

/** 개월 수 → '8개월' / '1년 2개월' */
export function fmtMonths(m: number): string {
	if (m < 12) return `${m}개월`;
	const y = Math.floor(m / 12);
	const r = m % 12;
	return r ? `${y}년 ${r}개월` : `${y}년`;
}
