/**
 * t502 가계 자산·현금흐름 — 화면·웹 액션·MCP가 함께 쓰는 형식과 이름표(클라이언트에서도 쓰므로 가볍게).
 * 금액은 원(KRW) 정수, 월은 'YYYY-MM'(DB는 그 달 1일 'YYYY-MM-01').
 * 주식 평가금액은 기존 포트폴리오 값(읽기만)을 한 줄로 더한다 — 이 모듈은 보유 기록을 바꾸지 않는다.
 */

export const ACCOUNT_KINDS = [
	'deposit',
	'savings',
	'insurance',
	'pension',
	'cash',
	'real_estate',
	'other',
	'loan'
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const KIND_LABEL: Record<AccountKind, string> = {
	deposit: '예금',
	savings: '적금',
	insurance: '보험',
	pension: '연금',
	cash: '현금·입출금',
	real_estate: '부동산',
	other: '기타 자산',
	loan: '대출'
};

/** 계좌 종류별 짧은 설명(등록 시트) */
export const KIND_HINT: Record<AccountKind, string> = {
	deposit: '정기예금 등. 매달 말 잔액을 적어요.',
	savings: '적금·청약. 매달 넣는 돈은 저축 항목으로 연결해요.',
	insurance: '해지환급금(돌려받을 돈)이 있으면 적어요. 보험료는 고정지출로 등록해요.',
	pension: '연금저축·IRP·퇴직연금 평가액.',
	cash: '입출금 통장·현금·CMA.',
	real_estate: '집·토지 등 시세(직접 적은 값).',
	other: '자동차·금·코인 등 그 밖의 자산.',
	loan: '갚아야 할 남은 원금. 부채로 빠져요.'
};

export const FLOW_DIRS = ['income', 'fixed', 'variable', 'saving'] as const;
export type FlowDir = (typeof FLOW_DIRS)[number];

export const DIR_LABEL: Record<FlowDir, string> = {
	income: '수입',
	fixed: '고정지출',
	variable: '변동지출',
	saving: '저축·투자'
};

export const CATEGORY_PRESETS: Record<FlowDir, readonly string[]> = {
	income: ['급여', '상여', '부수입', '이자·배당', '기타'],
	fixed: ['보험료', '통신', '구독', '주거·관리비', '교통', '대출 상환', '교육', '기타'],
	variable: ['식비', '생활', '쇼핑', '여가', '의료', '기타'],
	saving: ['적금', '청약', '연금', '투자', '기타']
};

export const CYCLES = ['monthly', 'yearly', 'once'] as const;
export type FlowCycle = (typeof CYCLES)[number];
export const CYCLE_LABEL: Record<FlowCycle, string> = {
	monthly: '매달',
	yearly: '매년',
	once: '한 번'
};

/** 원 단위 상한(DB numeric(15,0) CHECK와 같다) */
export const HH_MAX_AMOUNT = 999_999_999_999_999;
export const HH_NAME_MAX = 40;
export const HH_CATEGORY_MAX = 20;
export const HH_MEMO_MAX = 200;
export const HH_NOTE_MAX = 60;
/** 한 소유자 항목 수 상한(앱에서만 센다) */
export const HH_MAX_ACCOUNTS = 100;
export const HH_MAX_FLOWS = 200;
/** 한 번에 저장하는 시트 칸 수 상한 */
export const HH_MAX_CELLS = 400;
export const HH_MONTH_MIN = '1990-01';
export const HH_MONTH_MAX = '2100-12';

export type Month = string; // 'YYYY-MM'

export interface HhAccount {
	id: string;
	kind: AccountKind;
	name: string;
	institution: string | null;
	annual_rate_pct: number | null;
	maturity_month: Month | null;
	memo: string | null;
	sort_order: number;
	archived: boolean;
}

export interface HhFlow {
	id: string;
	direction: FlowDir;
	category: string;
	name: string;
	amount: number;
	cycle: FlowCycle;
	start_month: Month;
	end_month: Month | null;
	account_id: string | null;
	grows: boolean;
	memo: string | null;
	sort_order: number;
	archived: boolean;
}

/** 시트 칸 1개(값이 있는 칸만; 비운 칸은 싣지 않는다) */
export interface HhCell {
	id: string;
	month: Month;
	value: number;
}

export interface HhSettings {
	income_growth_pct: number;
	inflation_pct: number;
	invest_return_pct: number;
	deposit_rate_pct: number;
	savings_rate_pct: number;
	insurance_rate_pct: number;
	pension_rate_pct: number;
	cash_rate_pct: number;
	real_estate_rate_pct: number;
	other_rate_pct: number;
	loan_rate_pct: number;
	surplus_save_pct: number;
	projection_years: number;
	include_stocks: boolean;
}

/** 가정값 기본(행이 없을 때). DB 기본값과 같다. 화면에 '기본 가정'으로 표시한다. */
export const HH_DEFAULT_SETTINGS: Readonly<HhSettings> = Object.freeze({
	income_growth_pct: 3,
	inflation_pct: 2,
	invest_return_pct: 5,
	deposit_rate_pct: 3,
	savings_rate_pct: 3.5,
	insurance_rate_pct: 1,
	pension_rate_pct: 4,
	cash_rate_pct: 0,
	real_estate_rate_pct: 2,
	other_rate_pct: 0,
	loan_rate_pct: 4.5,
	surplus_save_pct: 100,
	projection_years: 10,
	include_stocks: true
});

/** 가정값 칸: [키, 이름표, 최소, 최대] — 화면 입력과 서버 검사가 같은 범위를 쓴다 */
export const SETTING_FIELDS: ReadonlyArray<
	readonly [Exclude<keyof HhSettings, 'include_stocks'>, string, number, number]
> = [
	['income_growth_pct', '소득 인상률', -20, 50],
	['inflation_pct', '물가 상승률(지출 증가)', -10, 30],
	['invest_return_pct', '주식 수익률', -50, 50],
	['deposit_rate_pct', '예금 이자', -50, 100],
	['savings_rate_pct', '적금 이자', -50, 100],
	['insurance_rate_pct', '보험 환급금 증가', -50, 100],
	['pension_rate_pct', '연금 수익률', -50, 100],
	['cash_rate_pct', '현금 이자', -50, 100],
	['real_estate_rate_pct', '부동산 상승률', -50, 100],
	['other_rate_pct', '기타 자산 증가', -50, 100],
	['loan_rate_pct', '대출 이자', -50, 100],
	['surplus_save_pct', '남는 돈 모으는 비율', 0, 100],
	['projection_years', '예상 기간(년)', 1, 40]
];

/** 종류별 기본 연 수익률(계좌에 이율이 없을 때) */
export function kindRate(kind: AccountKind, s: HhSettings): number {
	switch (kind) {
		case 'deposit':
			return s.deposit_rate_pct;
		case 'savings':
			return s.savings_rate_pct;
		case 'insurance':
			return s.insurance_rate_pct;
		case 'pension':
			return s.pension_rate_pct;
		case 'cash':
			return s.cash_rate_pct;
		case 'real_estate':
			return s.real_estate_rate_pct;
		case 'loan':
			return s.loan_rate_pct;
		default:
			return s.other_rate_pct;
	}
}

export const isLiability = (k: AccountKind) => k === 'loan';

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
export function isMonth(v: unknown): v is Month {
	return typeof v === 'string' && MONTH_RE.test(v) && v >= HH_MONTH_MIN && v <= HH_MONTH_MAX;
}
/** 'YYYY-MM' → 'YYYY-MM-01' */
export const monthToDate = (m: Month) => `${m}-01`;
/** 'YYYY-MM-DD' → 'YYYY-MM' (형식이 틀리면 null) */
export function dateToMonth(d: unknown): Month | null {
	if (typeof d !== 'string') return null;
	const m = d.slice(0, 7);
	return isMonth(m) ? m : null;
}
export function monthIndex(m: Month): number {
	return Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
}
export function monthFromIndex(i: number): Month {
	const y = Math.floor(i / 12);
	const mo = i - y * 12 + 1;
	return `${y}-${String(mo).padStart(2, '0')}`;
}
export const addMonths = (m: Month, n: number) => monthFromIndex(monthIndex(m) + n);
export function monthRange(from: Month, to: Month): Month[] {
	const out: Month[] = [];
	for (let i = monthIndex(from); i <= monthIndex(to); i++) out.push(monthFromIndex(i));
	return out;
}
/** 오늘(KST)의 달 */
export function kstMonth(now: number = Date.now()): Month {
	return new Date(now + 9 * 3600_000).toISOString().slice(0, 7);
}
/** '2026-12' → '2026년 12월' / short: '12월' · '26.12' */
export function monthLabel(m: Month, style: 'long' | 'short' | 'dot' = 'long'): string {
	const y = m.slice(0, 4);
	const mo = Number(m.slice(5, 7));
	if (style === 'short') return `${mo}월`;
	if (style === 'dot') return `${y.slice(2)}.${String(mo).padStart(2, '0')}`;
	return `${y}년 ${mo}월`;
}

const UNIT: Record<string, number> = { 억: 100_000_000, 만: 10_000, 천: 1_000 };
/**
 * 시트·시트 칸 금액 읽기: '1,200,000' · '120만' · '1억 2000만' · '3.5만원'. 빈 칸 = null(비우기).
 * 원 단위 정수로 반올림. 읽을 수 없거나 음수·상한 초과면 NaN.
 */
export function parseWon(text: string): number | null {
	const t = text.replace(/[\s,원₩]/g, '');
	if (t === '') return null;
	if (/^\d+(\.\d+)?$/.test(t)) {
		const n = Math.round(Number(t));
		return n <= HH_MAX_AMOUNT ? n : NaN;
	}
	const re = /(\d+(?:\.\d+)?)(억|만|천)/gy;
	let total = 0;
	let pos = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(t))) {
		total += Number(m[1]) * UNIT[m[2]];
		pos = re.lastIndex;
	}
	if (pos === 0) return NaN;
	const rest = t.slice(pos);
	if (rest !== '') {
		if (!/^\d+$/.test(rest)) return NaN;
		total += Number(rest);
	}
	const n = Math.round(total);
	return n <= HH_MAX_AMOUNT ? n : NaN;
}

/** 칸 표시: 1234567 → '1,234,567' */
export const wonText = (v: number) => Math.round(v).toLocaleString('ko-KR');

/** 큰 금액 짧게: 123,456,789 → '1.23억', 3,500,000 → '350만' */
export function wonShort(v: number): string {
	const a = Math.abs(v);
	const sign = v < 0 ? '\u2212' : '';
	if (a >= 100_000_000) {
		const e = a / 100_000_000;
		return `${sign}${e >= 100 ? Math.round(e).toLocaleString('ko-KR') : e.toFixed(e >= 10 ? 1 : 2).replace(/\.?0+$/, '')}억`;
	}
	if (a >= 10_000) return `${sign}${Math.round(a / 10_000).toLocaleString('ko-KR')}만`;
	return `${sign}${Math.round(a).toLocaleString('ko-KR')}`;
}
