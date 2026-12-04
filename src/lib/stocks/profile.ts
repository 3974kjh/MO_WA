/**
 * 묶음5b — 종목 리포트(stock_profiles.payload v1) 공용 타입과 순수 계산.
 * 서버(MCP zod 검증)와 화면이 같은 모양을 본다. zod·DB는 여기서 가져오지 않는다(클라이언트 번들 안전).
 * 화면은 이 값을 텍스트 보간(자동 이스케이프)으로만 그린다 — {@html} 금지.
 */

export const STOCK_PROFILE_SCHEMA_VERSION = 1;
/** 정규화 JSON(payload) 상한 — DB CHECK(octet_length ≤ 98304)와 같다. */
export const STOCK_PROFILE_MAX_BYTES = 98_304;

export const METRIC_UNITS = ['KRW', 'USD', '%', 'x', 'pp', 'shares', ''] as const;
export const BENCH_KEYS = ['KOSPI', 'KOSDAQ', 'SP500', 'NASDAQ'] as const;
export const SCHEDULE_KINDS = ['earnings', 'dividend', 'meeting', 'event', 'other'] as const;
export const VIEW_LENSES = [
	'social',
	'corporate',
	'policy',
	'institution',
	'rates',
	'fx',
	'industry'
] as const;
export const VIEW_STATUSES = ['일치', '부분일치', '상충', '판단보류'] as const;

export type BenchKey = (typeof BENCH_KEYS)[number];
/** 수급 단위: 주(수량) · 백만원(금액). 네이버 투자자별 순매수(…PureBuyQuant)는 '주' */
export const FLOW_UNITS = ['shares', 'krw_million'] as const;
export type FlowUnit = (typeof FLOW_UNITS)[number];
export const FLOW_UNIT_LABEL: Record<FlowUnit, string> = { shares: '주', krw_million: '백만원' };
/** 표시용 단위 글자, 모르면 null('단위 정보 없음') */
export function flowUnitLabel(u: unknown): string | null {
	return typeof u === 'string' && (FLOW_UNITS as readonly string[]).includes(u)
		? FLOW_UNIT_LABEL[u as FlowUnit]
		: null;
}
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
export type ViewLens = (typeof VIEW_LENSES)[number];
export type ViewStatus = (typeof VIEW_STATUSES)[number];

/** [date, open, high, low, close, volume] — 날짜 오름차순 */
export type OhlcvRow = [string, number, number, number, number, number];

export type StockProfilePayload = {
	role: 'hold' | 'watch';
	header: {
		price: number;
		currency: 'KRW' | 'USD';
		change_pct: number | null;
		prev_close: number | null;
		day_high: number | null;
		day_low: number | null;
		high_52w: number | null;
		low_52w: number | null;
		volume: number | null;
		market_time: string | null;
	};
	stance: { label: string; source: string | null } | null;
	memo: string | null;
	metrics: Array<{
		key: string;
		label: string;
		value: number | null;
		unit: (typeof METRIC_UNITS)[number];
		sector_avg: number | null;
		note: string | null;
	}>;
	ohlcv: { rows: OhlcvRow[] };
	bench: Array<{ key: BenchKey; close: Array<number | null> }>;
	flows: Array<{
		date: string;
		foreign_net: number | null;
		inst_net: number | null;
		indiv_net: number | null;
		foreign_hold_pct: number | null;
	}>;
	/** R-4: 수급 값 단위(선택). 없으면 화면은 '단위 정보 없음' */
	flow_unit?: FlowUnit | null;
	financials: {
		quarter: FinancialTable | null;
		annual: FinancialTable | null;
	} | null;
	product: { fields: Array<{ label: string; value: string }>; lines: string[] } | null;
	schedule: Array<{ date: string; label: string; kind: ScheduleKind }>;
	research: Array<{
		date: string;
		broker: string;
		title: string;
		target_price: number | null;
		opinion: string | null;
		url: string | null;
	}>;
	views: Array<{
		lens: ViewLens;
		label: string;
		mine: string | null;
		text: string;
		status: ViewStatus;
		source: string | null;
	}>;
	plan: {
		status: string;
		alignment: string | null;
		align_reason: string | null;
		fields: Array<{ label: string; value: string }>;
		steps: Array<{ label: string; ratio_pct: number; filled: boolean; condition: string | null }>;
		triggers: Array<{ price: number; direction: 'above' | 'below'; label: string }>;
	} | null;
	rationale: Array<{ heading: string; paragraphs: string[] }>;
	sources: Array<{
		label: string;
		publisher: string | null;
		accessed_at: string | null;
		url: string | null;
	}>;
	disclaimer: string | null;
};

export type FinancialTable = {
	periods: Array<{ key: string; label: string; estimate: boolean }>;
	rows: Array<{ key: string; label: string; unit: string; values: Array<number | null> }>;
};

/** 보드용 서버 계산 요약(stock_profiles.summary) */
export type StockProfileSummary = {
	stance: string | null;
	bench: BenchKey | null;
	ret12m_pct: number | null;
	bench12m_pct: number | null;
	rel12m_pp: number | null;
};

/**
 * 상세 페이지 data가 싣는 payload: 시세(ohlcv)·지수(bench) 배열은 뺀다.
 * 이 배열(245~251봉)이 devalue 직렬화 CPU의 75~80%였고, 차트는 어차피 브라우저 지연 청크라 따로 받는다
 * (GET /stocks/[ticker]/chart). 화면은 봉 수(chartRows)만 보고 차트 자리·대체 카드를 고른다.
 */
export type StockProfilePagePayload = Omit<StockProfilePayload, 'ohlcv' | 'bench'>;

/** 웹이 받는 한 종목 리포트(차트 배열 제외) */
export type StockProfileView = {
	as_of: string;
	generated_at: string;
	payload: StockProfilePagePayload;
	/** 차트용 봉 수(배열 자체는 별도 엔드포인트) */
	chartRows: number;
};

/** 차트 엔드포인트 응답: 최소 필드(지수는 화면이 쓰는 첫 번째 하나만). */
export type StockChartData = {
	generated_at: string;
	rows: OhlcvRow[];
	bench: StockProfilePayload['bench'][number] | null;
};

/** 정규화된 payload → 페이지용(차트 배열 뺀 것)과 봉 수. 가볍다(얕은 복사 1회). */
export function toPageProfile(p: StockProfilePayload): {
	payload: StockProfilePagePayload;
	chartRows: number;
} {
	const { ohlcv, bench: _bench, ...payload } = p;
	void _bench;
	return { payload, chartRows: ohlcv.rows.length };
}

/** 정규화된 payload → 차트 엔드포인트 응답 */
export function toChartData(p: StockProfilePayload, generatedAt: string): StockChartData {
	return { generated_at: generatedAt, rows: p.ohlcv.rows, bench: p.bench[0] ?? null };
}

/** 'ok' = 행 있음 · 'none' = 행 없음 또는 테이블 적용 전(같게 취급, B-6) · 'error' = 읽기 실패 */
export type StockProfileState =
	| { status: 'ok'; profile: StockProfileView; stale: boolean }
	| { status: 'none' }
	| { status: 'error' };

/* ---------------- 오래됨(B-6) ---------------- */

const KST_MS = 9 * 3600_000;

function isoOf(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

function isWeekendIso(iso: string): boolean {
	const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
	return d === 0 || d === 6;
}

/**
 * 직전 영업일 19:00 KST(epoch ms). 영업일 = 평일이고 isHoliday가 false인 날.
 * '직전'은 오늘(KST)보다 앞선 날 — 오늘 19시 갱신 전후와 상관없이 하루 여유를 둔다(송신 재시도 21시까지).
 */
export function staleThresholdMs(
	nowMs: number,
	isHoliday: (iso: string) => boolean = () => false
): number {
	let day = isoOf(nowMs + KST_MS);
	for (let i = 0; i < 15; i++) {
		day = isoOf(Date.parse(`${day}T00:00:00Z`) - 86_400_000);
		if (!isWeekendIso(day) && !isHoliday(day)) break;
	}
	return Date.parse(`${day}T19:00:00+09:00`);
}

/** 마지막 생성 시각이 직전 영업일 19:00 KST 이후가 아니면 오래됨. 시각을 못 읽으면 오래됨으로 본다. */
export function isProfileStale(
	generatedAt: string,
	nowMs: number,
	isHoliday?: (iso: string) => boolean
): boolean {
	const t = Date.parse(generatedAt);
	if (!Number.isFinite(t)) return true;
	return t < staleThresholdMs(nowMs, isHoliday);
}

/* ---------------- 계산(클라이언트 차트·서버 요약 공용, 순수) ---------------- */

/** 단순 이동평균. 창이 덜 찬 앞쪽은 NaN(선 끊김). */
export function movingAverage(values: readonly number[], n: number): number[] {
	const out = new Array<number>(values.length).fill(NaN);
	let sum = 0;
	for (let i = 0; i < values.length; i++) {
		sum += values[i];
		if (i >= n) sum -= values[i - n];
		if (i >= n - 1) out[i] = sum / n;
	}
	return out;
}

/** 볼린저 밴드(n, k) — 모표준편차. */
export function bollinger(
	values: readonly number[],
	n = 20,
	k = 2
): { mid: number[]; upper: number[]; lower: number[] } {
	const mid = movingAverage(values, n);
	const upper = new Array<number>(values.length).fill(NaN);
	const lower = new Array<number>(values.length).fill(NaN);
	for (let i = n - 1; i < values.length; i++) {
		let s = 0;
		for (let j = i - n + 1; j <= i; j++) s += (values[j] - mid[i]) ** 2;
		const sd = Math.sqrt(s / n);
		upper[i] = mid[i] + k * sd;
		lower[i] = mid[i] - k * sd;
	}
	return { mid, upper, lower };
}

/**
 * 시작점 0% 누적 수익률(%). 기준은 창의 첫 값 그 자체(Nit-4): 첫 값이 비었거나 0 이하면 전부 NaN —
 * 뒤의 유효값으로 조용히 밀면 종목과 지수의 시작일이 달라진다.
 */
export function cumulativeReturn(values: ReadonlyArray<number | null>): number[] {
	const b0 = values[0];
	const base = b0 != null && Number.isFinite(b0) && b0 > 0 ? b0 : null;
	return values.map((v) =>
		base == null || v == null || !Number.isFinite(v) ? NaN : (v / base - 1) * 100
	);
}

/** 마지막 행 기준 N거래일 전 대비 수익률(%). 행이 모자라면 null. */
export function periodReturn(values: ReadonlyArray<number | null>, days: number): number | null {
	const last = values.length - 1;
	const from = last - days;
	if (from < 0) return null;
	const a = values[from];
	const b = values[last];
	if (a == null || b == null || !(a > 0) || !Number.isFinite(b)) return null;
	return (b / a - 1) * 100;
}

function round(v: number | null, d = 2): number | null {
	if (v == null || !Number.isFinite(v)) return null;
	const f = 10 ** d;
	return Math.round(v * f) / f;
}

/* ---------------- 상대수익률(R-1): 문장·표·차트·보드가 같은 계산을 쓴다 ---------------- */

/** 기간 = 달력 개월. 첫 봉이 (마지막 날 − N개월 + 허용 일수) 이내여야 그 기간 값이 있다(휴장 흡수). */
export const PERIOD_MONTHS = { '1M': 1, '3M': 3, '6M': 6, '12M': 12 } as const;
export type PeriodKey = keyof typeof PERIOD_MONTHS;
export const PERIOD_TOLERANCE_DAYS = 7;

function minusMonths(iso: string, months: number): string {
	const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
	const t = y * 12 + (m - 1) - months;
	const ny = Math.floor(t / 12);
	const nm = t - ny * 12;
	const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
	return new Date(Date.UTC(ny, nm, Math.min(d, last))).toISOString().slice(0, 10);
}
function plusDays(iso: string, days: number): string {
	return new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * 86_400_000)
		.toISOString()
		.slice(0, 10);
}

/** 기간 시작 봉 위치(시작일 당일 또는 그 직전 마지막 봉, 없으면 허용 범위 안 첫 봉). 못 채우면 null. */
export function periodStartIndex(dates: readonly string[], months: number): number | null {
	if (dates.length < 2) return null;
	const from = minusMonths(dates[dates.length - 1], months);
	if (dates[0] > plusDays(from, PERIOD_TOLERANCE_DAYS)) return null;
	let i = 0;
	for (let k = 0; k < dates.length && dates[k] <= from; k++) i = k;
	return i < dates.length - 1 ? i : null;
}

/** from 위치부터 누적 수익률의 마지막 값 = 차트 선의 끝값과 같은 계산 */
export function windowReturn(values: ReadonlyArray<number | null>, from: number): number | null {
	const v = cumulativeReturn(values.slice(from)).at(-1);
	return v != null && Number.isFinite(v) ? v : null;
}

export type RelReturnRow = { k: PeriodKey; a: number | null; b: number | null; d: number | null };
export type RelReturnView = {
	/** 차트·문장 창 시작 위치 */
	from: number;
	/** 12개월을 다 채웠는지(아니면 '최근 N거래일') */
	full12m: boolean;
	/** 창의 거래일 수(봉 간격 수) */
	days: number;
	/** 문장 머리: '12개월 수익률' | '최근 N거래일 수익률' | '' */
	label: string;
	mine: number | null;
	idx: number | null;
	diff: number | null;
	table: RelReturnRow[];
};

export function relReturnView(
	rows: readonly OhlcvRow[],
	benchClose: ReadonlyArray<number | null> | null
): RelReturnView {
	const dates = rows.map((r) => r[0]);
	const closes = rows.map((r) => r[4]);
	const ret = (from: number | null) => {
		const a = from == null ? null : windowReturn(closes, from);
		// 지수 길이가 봉 수와 다르면 끝 날짜가 어긋나므로 지수 값 없음(Nit-4)
		const b =
			from == null || !benchClose || benchClose.length !== closes.length
				? null
				: windowReturn(benchClose, from);
		return { a, b, d: a != null && b != null ? a - b : null };
	};
	const table = (Object.keys(PERIOD_MONTHS) as PeriodKey[]).map((k) => ({
		k,
		...ret(periodStartIndex(dates, PERIOD_MONTHS[k]))
	}));
	const s12 = periodStartIndex(dates, 12);
	const from = s12 ?? 0;
	const days = Math.max(0, rows.length - 1 - from);
	const lead = days > 0 ? ret(from) : { a: null, b: null, d: null };
	return {
		from,
		full12m: s12 != null,
		days,
		label: days > 0 ? (s12 != null ? '12개월 수익률' : `최근 ${days}거래일 수익률`) : '',
		mine: lead.a,
		idx: lead.b,
		diff: lead.d,
		table
	};
}

/** 보드 요약: 상세 문장과 같은 창(12개월, 못 채우면 가진 만큼)의 종목·지수 수익률과 차이(%p). */
export function summarizeProfile(
	p: Pick<StockProfilePayload, 'stance' | 'ohlcv' | 'bench'>
): StockProfileSummary {
	const b = p.bench[0] ?? null;
	const v = relReturnView(p.ohlcv.rows, b?.close ?? null);
	return {
		stance: p.stance?.label ?? null,
		bench: b?.key ?? null,
		ret12m_pct: round(v.mine),
		bench12m_pct: round(v.idx),
		rel12m_pp: round(v.diff)
	};
}

export const BENCH_LABEL: Record<BenchKey, string> = {
	KOSPI: '코스피',
	KOSDAQ: '코스닥',
	SP500: 'S&P500',
	NASDAQ: '나스닥'
};

export const SCHEDULE_KIND_LABEL: Record<ScheduleKind, string> = {
	earnings: '실적',
	dividend: '배당',
	meeting: '주총',
	event: '일정',
	other: '기타'
};

/** 대시보드 원본 위치(앱 고정 주소 + 검증된 코드만 — 송신 값으로 URL을 만들지 않는다) */
export function dashboardHref(ticker: string): string | null {
	return /^(\d{6}|[A-Z]{1,5}([.-][A-Z]{1,2})?)$/.test(ticker)
		? `https://3974kjh.github.io/finance-dashboard/#stock-${ticker}`
		: null;
}

/* ---------------- 표기 ---------------- */

const WD = '일월화수목금토';

/** `2026-12-01` → `12/1(화)` (달력 값 그대로, 시간대 해석 없음) */
export function dateWd(iso: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
	if (!m) return iso;
	return `${+m[2]}/${+m[3]}(${WD[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()]})`;
}

/** 오프셋 있는 시각 → `12/1(화) 19:05 KST`. 해석 못 하면 null. */
export function kstStamp(ts: string): string | null {
	const t = Date.parse(ts);
	if (!Number.isFinite(t)) return null;
	const k = new Date(t + KST_MS).toISOString();
	return `${dateWd(k.slice(0, 10))} ${k.slice(11, 16)} KST`;
}

/* ---------------- 읽기 정규화(웹) ---------------- */

/**
 * L-4: 저장된 URL을 렌더 직전에 다시 검사. https:// 이고 공백·따옴표·꺾쇠·제어문자가 없으며 URL로 읽히고
 * 사용자정보가 없을 때만 그대로 돌려준다. 그 밖(javascript:, data:, http:, 상대경로 등)은 null → 링크 없이 글자만.
 */
export function safeHref(url: unknown): string | null {
	if (typeof url !== 'string' || url.length > 300) return null;
	// eslint-disable-next-line no-control-regex
	if (!/^https:\/\/[^\s"'<>`\\\u0000-\u001f\u007f]+$/.test(url)) return null;
	try {
		const u = new URL(url);
		return u.protocol === 'https:' && !u.username && !u.password ? url : null;
	} catch {
		return null;
	}
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const obj = (v: unknown): Record<string, unknown> | null =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/**
 * DB에서 읽은 payload를 화면이 안전하게 쓰도록 모양만 맞춘다(쓰기 경로가 zod로 검증하지만 방어적으로).
 * header가 없거나 가격이 숫자가 아니면 null → 화면은 '리포트 없음'처럼 다룬다.
 */
export function normalizePayload(raw: unknown): StockProfilePayload | null {
	const p = obj(raw);
	const h = obj(p?.header);
	if (!p || !h || typeof h.price !== 'number' || (h.currency !== 'KRW' && h.currency !== 'USD'))
		return null;
	const ohlcv = obj(p.ohlcv);
	const fin = obj(p.financials);
	const product = obj(p.product);
	const plan = obj(p.plan);
	const table = (t: unknown): FinancialTable | null => {
		const o = obj(t);
		return o ? { periods: arr(o.periods), rows: arr(o.rows) } : null;
	};
	return {
		role: p.role === 'hold' ? 'hold' : 'watch',
		header: h as StockProfilePayload['header'],
		stance: (obj(p.stance) as StockProfilePayload['stance']) ?? null,
		memo: typeof p.memo === 'string' ? p.memo : null,
		metrics: arr(p.metrics),
		ohlcv: { rows: arr<OhlcvRow>(ohlcv?.rows).filter((r) => Array.isArray(r) && r.length === 6) },
		bench: arr(p.bench),
		flows: arr(p.flows),
		flow_unit: flowUnitLabel(p.flow_unit) ? (p.flow_unit as FlowUnit) : null,
		financials: fin ? { quarter: table(fin.quarter), annual: table(fin.annual) } : null,
		product: product ? { fields: arr(product.fields), lines: arr(product.lines) } : null,
		schedule: arr(p.schedule),
		research: arr(p.research),
		views: arr(p.views),
		plan: plan
			? ({
					...plan,
					fields: arr(plan.fields),
					steps: arr(plan.steps),
					triggers: arr(plan.triggers)
				} as StockProfilePayload['plan'])
			: null,
		rationale: arr(p.rationale),
		sources: arr(p.sources),
		disclaimer: typeof p.disclaimer === 'string' ? p.disclaimer : null
	};
}

/* ---------------- /stocks 보드 열(B-5): 의견 · 12M 지수 대비 ---------------- */

export type BoardProfileCell = {
	stance: string | null;
	rel12m_pp: number | null;
	bench: string | null;
	stale: boolean;
};

/** summary 행 → 종목코드별 칸. summary가 이상해도 칸은 비워서 보여 줄 뿐 깨지지 않는다 */
export function boardProfileCells(
	rows: { instrument_id: string; generated_at: string; summary: unknown }[],
	tickerById: Map<string, string>,
	nowMs: number,
	isHoliday?: (iso: string) => boolean
): Record<string, BoardProfileCell> {
	const out: Record<string, BoardProfileCell> = {};
	for (const r of rows) {
		// L-3: 행 하나가 깨져도 그 종목 칸만 비고 보드는 그대로(행 단위로 방어).
		if (!r || typeof r !== 'object' || typeof r.instrument_id !== 'string') continue;
		const ticker = tickerById.get(r.instrument_id);
		if (!ticker) continue;
		const s = (
			r.summary && typeof r.summary === 'object' && !Array.isArray(r.summary) ? r.summary : {}
		) as Partial<StockProfileSummary>;
		const bench =
			typeof s.bench === 'string' && (BENCH_KEYS as readonly string[]).includes(s.bench)
				? BENCH_LABEL[s.bench]
				: null;
		out[ticker] = {
			stance: typeof s.stance === 'string' && s.stance.trim() ? s.stance.trim().slice(0, 40) : null,
			rel12m_pp:
				typeof s.rel12m_pp === 'number' && Number.isFinite(s.rel12m_pp) ? s.rel12m_pp : null,
			bench,
			stale: isProfileStale(
				typeof r.generated_at === 'string' ? r.generated_at : '',
				nowMs,
				isHoliday
			)
		};
	}
	return out;
}
