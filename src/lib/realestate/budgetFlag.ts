/**
 * 관심 단지 카드의 작은 '가능' 표시. 동기 클로저에 들어가므로 계산 코드(budget.ts)는 가져오지 않는다 — 아주 작게 유지.
 * B6: 예산 탭이 마지막으로 계산해 이 기기(localStorage)에 남긴 '지금 가능' 단지 id를 읽기만 했다.
 * B10: 예산 탭이 id 목록 대신(함께) '지금 가능 여부를 가르는 입력'(CanInputs: 자기자금·대출 조건·부대비용률·가격 기준, 숫자 7개)을 남기고,
 *      관심 단지 탭이 그 입력으로 카드의 지금 가격에 대해 가능 여부를 직접 다시 가른다(예산 탭을 열지 않아도 가격 변화가 반영됨).
 *      가르는 식(loanFor·requiredOwn)은 예산 탭과 같은 코드를 쓰도록 여기에 두고 budget.ts가 가져다 쓴다(복사 없음).
 *      입력은 이 기기에만 있다. 가계(자기자금·저축)가 바뀐 것은 예산 탭을 다시 열어야 반영되므로 '계산한 날'은 계속 보여 준다.
 */
export const CAN_STORAGE_KEY = 'mowa.re.budget.can.v1';
/** 이 기간(일)이 지난 계산은 카드에 쓰지 않는다(가격·가계가 바뀌었을 수 있음) */
export const CAN_MAX_AGE_DAYS = 7;

export type LoanMode = 'ltv' | 'amount';
export type PriceBasis = 'med' | 'ask';

/** 지금 가능 여부를 가르는 입력(만 원 단위). payCap은 월 상환 한도로 받을 수 있는 원금 상한(없으면 Infinity) */
export interface CanInputs {
	own: number;
	mode: LoanMode;
	/** 0~1 (mode='ltv') */
	ltv: number;
	/** 만 원 (mode='amount') */
	loanFixed: number;
	payCap: number;
	/** 부대비용률(취득세 + 중개비), 0~1 */
	cost: number;
	basis: PriceBasis;
}

/** 가격(만 원)에서 받을 수 있는 대출(만 원): 비율 또는 금액, 월 상환 한도 상한, 가격을 넘지 않음 */
export function loanFor(
	price: number,
	p: Pick<CanInputs, 'mode' | 'ltv' | 'loanFixed' | 'payCap'>
) {
	const base = p.mode === 'ltv' ? price * p.ltv : p.loanFixed;
	return Math.max(0, Math.min(base, p.payCap, price));
}

/** 그 가격을 사려면 있어야 하는 자기자금 = 가격 + 부대비용 − 대출 */
export function requiredOwn(
	price: number,
	p: Pick<CanInputs, 'mode' | 'ltv' | 'loanFixed' | 'payCap' | 'cost'>
) {
	return price * (1 + p.cost) - loanFor(price, p);
}

/** 지금 자기자금으로 살 수 있나(가격이 없거나 0 이하면 아니오) — budget.ts judge()의 'now'와 같은 판정 */
export function canNow(price: number | null | undefined, p: CanInputs): boolean {
	return typeof price === 'number' && price > 0 && requiredOwn(price, p) - p.own <= 1e-9;
}

/** 카드에 필요한 필드만 */
export interface CanItem {
	id: string;
	medPrice: number | null;
	askPrice?: number | null;
	gone?: boolean;
}

/** 지금 가격으로 '지금 가능'인 단지 id(없어진 매물 제외 — 예산 탭 후보와 같은 규칙) */
export function deriveCanIds(items: readonly CanItem[], p: CanInputs): Set<string> {
	const out = new Set<string>();
	for (const it of items)
		if (!it.gone && canNow(p.basis === 'ask' ? it.askPrice : it.medPrice, p)) out.add(it.id);
	return out;
}

/** 저장용(JSON에 Infinity가 없어서 payCap은 없으면 null) */
export function packCanInputs(p: CanInputs) {
	return { ...p, payCap: Number.isFinite(p.payCap) ? p.payCap : null };
}

const num = (v: unknown, lo: number, hi: number): number | null =>
	typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;

/** 저장된 입력을 검증해 읽는다. 하나라도 틀리면 null(그러면 옛 방식 id 목록으로 돌아간다) */
export function unpackCanInputs(v: unknown): CanInputs | null {
	if (!v || typeof v !== 'object') return null;
	const r = v as Record<string, unknown>;
	const own = num(r.own, 0, 1e9);
	const ltv = num(r.ltv, 0, 1);
	const loanFixed = num(r.loanFixed, 0, 1e9);
	const cost = num(r.cost, 0, 1);
	const payCap = r.payCap === null ? Infinity : num(r.payCap, 0, 1e12);
	if (own === null || ltv === null || loanFixed === null || cost === null || payCap === null)
		return null;
	if (r.mode !== 'ltv' && r.mode !== 'amount') return null;
	if (r.basis !== 'med' && r.basis !== 'ask') return null;
	return { own, mode: r.mode, ltv, loanFixed, payCap, cost, basis: r.basis };
}

export type CanState = {
	/** 예산 탭이 남긴 '지금 가능' 단지 id(B6 방식. 입력이 없을 때만 쓴다) */
	ids: Set<string>;
	at: number | null;
	/** B10: 가능 여부를 가르는 입력. 있으면 카드가 지금 가격으로 직접 다시 가른다 */
	inputs: CanInputs | null;
};

/** 저장된 '지금 가능' 목록과 계산 시각. 7일이 지났거나 깨졌으면 빈 목록·at null. */
export function readCanState(storage: Pick<Storage, 'getItem'> | null, now = Date.now()): CanState {
	const none: CanState = { ids: new Set(), at: null, inputs: null };
	try {
		const j = JSON.parse(storage?.getItem(CAN_STORAGE_KEY) ?? 'null') as {
			at?: unknown;
			ids?: unknown;
			p?: unknown;
		} | null;
		if (!j || typeof j.at !== 'number' || !Array.isArray(j.ids)) return none;
		if (now - j.at > CAN_MAX_AGE_DAYS * 86_400_000 || j.at > now + 3_600_000) return none;
		return {
			ids: new Set(j.ids.filter((x): x is string => typeof x === 'string')),
			at: j.at,
			inputs: unpackCanInputs(j.p)
		};
	} catch {
		return none;
	}
}

export function readCanIds(
	storage: Pick<Storage, 'getItem'> | null,
	now = Date.now()
): Set<string> {
	return readCanState(storage, now).ids;
}

/**
 * B6 Nit: 언제 계산한 값인지 함께 보여 준다. 날짜는 이 기기 달력(사용자 시간대) 기준으로 센다.
 * B10: live(입력으로 지금 가격에 다시 가른 표시)면 '예산 입력 기준'이라 적는다 — 가격은 최신이고, 자기자금·대출 조건·가계는 그날 값이다.
 *      live가 아니면(옛 id 목록) 예전 문구 그대로.
 */
export function canAgeLabel(at: number | null, now = Date.now(), live = false): string {
	if (at === null) return '';
	const day = (t: number) => {
		const d = new Date(t);
		return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
	};
	const n = Math.max(0, day(now) - day(at));
	if (live) return n === 0 ? '오늘 예산 입력 기준' : `${n}일 전 예산 입력 기준`;
	return n === 0 ? '오늘 예산 탭 계산' : `${n}일 전 예산 탭 계산`;
}
