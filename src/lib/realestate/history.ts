/**
 * B3-7 단지별 시세 추이(순수 함수). `re_complex_snapshots` 일별 행 → 그래프 점.
 * - 금액은 만 원 정수 그대로(화면이 ×10,000 뒤 formatWon으로만 표시). 0 이하·정수 아님·빈 값은 그 칸만 없음(null)으로 둔다.
 * - 날짜 형식이 틀린 행·같은 날 중복 행은 버린다(앞선 행 우선). 오름차순으로 돌려준다.
 * - 기록이 적을 때(HISTORY_THIN_DAYS 미만)는 '쌓이는 중'으로 표시한다. 점만 몇 개 있어도 그대로 보여 준다(채우기·추정 없음).
 */
export const HISTORY_MAX_ROWS = 365;
/** 이보다 적으면 "쌓이는 중" */
export const HISTORY_THIN_DAYS = 5;
/** 기간 선택(1개월·3개월·전체)을 보여 주는 최소 기록 일수 */
export const HISTORY_RANGE_MIN_DAYS = 31;

export interface HistoryRow {
	as_of: string;
	med_price: number | string | null;
	ask_min: number | string | null;
	ask_max: number | string | null;
}

export interface HistoryPoint {
	/** YYYY-MM-DD */
	d: string;
	/** 실거래 중앙값(만 원) */
	med: number | null;
	/** 최저 호가(만 원) */
	askMin: number | null;
	/** 최고 호가(만 원) */
	askMax: number | null;
}

export interface HistoryModel {
	/** 날짜 오름차순 */
	points: HistoryPoint[];
	/** 읽은 행이 상한에 닿았는지(더 오래된 기록이 있을 수 있음) */
	capped: boolean;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function money(v: unknown): number | null {
	const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
	return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

function validDay(d: unknown): d is string {
	if (typeof d !== 'string' || !DAY_RE.test(d)) return false;
	const t = Date.parse(`${d}T00:00:00Z`);
	return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}

export function buildHistory(rows: readonly HistoryRow[], capped = false): HistoryModel {
	const seen = new Set<string>();
	const points: HistoryPoint[] = [];
	for (const r of rows) {
		if (!validDay(r.as_of) || seen.has(r.as_of)) continue;
		seen.add(r.as_of);
		points.push({
			d: r.as_of,
			med: money(r.med_price),
			askMin: money(r.ask_min),
			askMax: money(r.ask_max)
		});
	}
	points.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
	return { points, capped };
}

export type HistoryRange = '1m' | '3m' | 'all';
const RANGE_DAYS: Record<Exclude<HistoryRange, 'all'>, number> = { '1m': 30, '3m': 90 };

export function dayNum(d: string): number {
	const [y, m, dd] = d.split('-').map(Number);
	return Date.UTC(y, m - 1, dd) / 86_400_000;
}

/** 마지막 기록일부터 거슬러 올라간 기간만(전체면 그대로). */
export function inRange(points: readonly HistoryPoint[], range: HistoryRange): HistoryPoint[] {
	if (range === 'all' || points.length === 0) return [...points];
	const end = dayNum(points[points.length - 1]!.d);
	return points.filter((p) => end - dayNum(p.d) <= RANGE_DAYS[range]);
}

export type HistoryKey = 'med' | 'askMin';

export interface SeriesChange {
	from: number;
	to: number;
	/** 만 원 */
	delta: number;
	/** from 대비 비율(%). from이 0이면 불가라 null */
	pct: number | null;
	/** 첫 값과 끝 값 사이 일수 */
	days: number;
	fromDay: string;
	toDay: string;
}

/** 그 시리즈의 첫 값 → 끝 값 변화. 값이 두 개 미만이거나 같은 날뿐이면 null. */
export function seriesChange(
	points: readonly HistoryPoint[],
	key: HistoryKey
): SeriesChange | null {
	const have = points.filter((p) => p[key] != null);
	if (have.length < 2) return null;
	const a = have[0]!;
	const b = have[have.length - 1]!;
	const from = a[key]!;
	const to = b[key]!;
	return {
		from,
		to,
		delta: to - from,
		pct: from > 0 ? ((to - from) / from) * 100 : null,
		days: dayNum(b.d) - dayNum(a.d),
		fromDay: a.d,
		toDay: b.d
	};
}

/** 마지막으로 값이 있는 점(없으면 null) */
export function lastValue(points: readonly HistoryPoint[], key: HistoryKey): number | null {
	for (let i = points.length - 1; i >= 0; i--) {
		const v = points[i]![key];
		if (v != null) return v;
	}
	return null;
}

/** '기록 3일 · 쌓이는 중' / '기록 12일 · 11/28 ~ 12/9' */
export function recordLabel(points: readonly HistoryPoint[], capped = false): string {
	const n = points.length;
	if (n === 0) return '기록 없음';
	const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
	const days = `기록 ${n}일${capped ? ' 이상' : ''}`;
	if (n < HISTORY_THIN_DAYS) return `${days} · 쌓이는 중`;
	return `${days} · ${md(points[0]!.d)} ~ ${md(points[n - 1]!.d)}`;
}

/**
 * 변화율 표기(B3 리뷰 L-1). 부호는 반올림 전 값으로 정하고, 0.05% 미만이라 0.0%로 보일 값은 '<0.1%'로 쓴다
 * (부호와 색은 금액 변화와 같은 쪽 — '+50만 −0.0%' 같은 어긋남 없음). 0이면 '0.0%'.
 */
export function signedPct(raw: number): string {
	if (!Number.isFinite(raw) || raw === 0) return '0.0%';
	const sign = raw > 0 ? '+' : '\u2212';
	const a = Math.abs(raw);
	return a < 0.05 ? `${sign}<0.1%` : `${sign}${a.toFixed(1)}%`;
}

/**
 * Y축 눈금 값과 짧은 표기(B3 리뷰 M-1·L-2). 1억 이상은 0.1억(1,000만) 단위로 반올림해 '16.2억'·'7억', 그 아래는 만 원 정수 '5,900만'.
 * 그래프는 이 반올림된 눈금 값의 위치에 격자선을 긋고 같은 값을 라벨로 쓴다(라벨 = 선이 뜻하는 값).
 */
export function axisTick(v: number): number {
	return v >= 10_000 ? Math.round(v / 1_000) * 1_000 : Math.round(v);
}
const nf = new Intl.NumberFormat('ko-KR');
export function axisLabel(v: number): string {
	if (v >= 10_000) {
		const t = Math.round(v / 1_000) / 10;
		return `${nf.format(t)}억`;
	}
	return `${nf.format(Math.round(v))}만`;
}
