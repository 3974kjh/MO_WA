/**
 * t500 전체 자산 추이 — 화면·서버가 같이 쓰는 순수 함수.
 * 데이터는 portfolio_snapshots(하루 1행, owner·as_of 유일)에 실제로 남은 총 평가금액만 쓴다.
 * 기록이 없는 날은 채우거나 추정하지 않는다(선은 기록된 날끼리만 잇고, X축은 실제 날짜 간격).
 */

export type TrendPoint = { as_of: string; total: number };

export type HomeTrendBlock = {
	points: TrendPoint[];
	/** 오늘 평가금액 자동 기록이 켜져 있는지(app_settings.asset_trend_recording) */
	recording: boolean;
	trendError: string | null;
};

export const TREND_PERIODS = [
	{ key: '1M', label: '1개월', months: 1 },
	{ key: '3M', label: '3개월', months: 3 },
	{ key: '6M', label: '6개월', months: 6 },
	{ key: '1Y', label: '1년', months: 12 },
	{ key: 'ALL', label: '전체', months: null }
] as const;
export type TrendPeriodKey = (typeof TREND_PERIODS)[number]['key'];

/** 서버가 읽는 최대 기록 수(약 3년치 하루 1행). */
export const TREND_MAX_POINTS = 1100;

/** KST 기준 오늘 날짜(YYYY-MM-DD). */
export function kstToday(now: number = Date.now()): string {
	return new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD → UTC 자정 ms (잘못된 값은 NaN) */
export function dayMs(d: string): number {
	return /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + 'T00:00:00Z') : NaN;
}

/** 기간 시작일(포함). 끝 날짜에서 N개월 전. 전체는 null. */
export function periodStart(end: string, months: number | null): string | null {
	if (months == null) return null;
	const t = new Date(dayMs(end));
	if (Number.isNaN(t.getTime())) return null;
	const day = t.getUTCDate();
	t.setUTCDate(1);
	t.setUTCMonth(t.getUTCMonth() - months);
	const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
	t.setUTCDate(Math.min(day, last));
	return t.toISOString().slice(0, 10);
}

/** 기간 안의 기록(오름차순 입력 가정). */
export function sliceTrend(points: readonly TrendPoint[], key: TrendPeriodKey): TrendPoint[] {
	if (points.length === 0) return [];
	const p = TREND_PERIODS.find((x) => x.key === key) ?? TREND_PERIODS[TREND_PERIODS.length - 1];
	const start = periodStart(points[points.length - 1].as_of, p.months);
	return start == null ? [...points] : points.filter((x) => x.as_of >= start);
}

export type TrendChange = { abs: number; pct: number | null };

export function changeBetween(from: number, to: number): TrendChange {
	return { abs: to - from, pct: from > 0 ? ((to - from) / from) * 100 : null };
}

/** 기간 요약: 마지막 값, 기간 첫 기록 대비 변화, 최고·최저. 기록이 없으면 null. */
export function trendStats(points: readonly TrendPoint[]) {
	if (points.length === 0) return null;
	const first = points[0];
	const last = points[points.length - 1];
	let hi = first;
	let lo = first;
	for (const p of points) {
		if (p.total > hi.total) hi = p;
		if (p.total < lo.total) lo = p;
	}
	return {
		first,
		last,
		hi,
		lo,
		change: points.length > 1 ? changeBetween(first.total, last.total) : null
	};
}

/** 'YYYY-MM-DD' → '2026.12.06' */
export function dotDate(d: string): string {
	return d.replaceAll('-', '.');
}
/** 'YYYY-MM-DD' → '12.06', 해가 다르면 '25.12.06' */
export function shortDot(d: string, refYear?: string): string {
	const [y, m, dd] = d.split('-');
	return refYear && y !== refYear ? `${y.slice(2)}.${m}.${dd}` : `${m}.${dd}`;
}

/** 서버 행 → 점. total_value가 없거나 0 이하·유한수 아님은 버린다(채우지 않음). */
export function toTrendPoints(
	rows: ReadonlyArray<{ as_of: unknown; total_value: unknown }>
): TrendPoint[] {
	const out: TrendPoint[] = [];
	for (const r of rows) {
		const v = r.total_value == null || r.total_value === '' ? NaN : Number(r.total_value);
		if (typeof r.as_of !== 'string' || !(dayMs(r.as_of) >= 0) || !Number.isFinite(v) || v <= 0)
			continue;
		out.push({ as_of: r.as_of, total: v });
	}
	return out.sort((a, b) => (a.as_of < b.as_of ? -1 : a.as_of > b.as_of ? 1 : 0));
}

export type ValuationLike = {
	totalKrw: number | null;
	usdkrw: number | null;
	usdkrwAsOf: string | null;
	positions: ReadonlyArray<{
		valueKrw: number | null;
		latestAsOf: string | null;
		/** 보유 지문용(없으면 지문을 남기지 않는다) */
		id?: string;
		qty?: number;
	}>;
};

/** 기록의 출처 표시(portfolio_snapshots.extra.source). */
export const SNAPSHOT_SOURCE_HOME = 'web_home_view';
export const SNAPSHOT_SOURCE_FEED = 'mcp_feed';

export type SnapshotMeta = { source: string; feed_id?: string };

/**
 * 보유 구성 지문: 보유 행 id와 수량을 정렬해 FNV-1a 32비트로 줄인 8자리 16진수.
 * 매수·매도로 수량이 바뀐 날을 수익률 비교에서 가려내는 용도(원본 값은 남기지 않는다).
 * id·수량이 하나라도 없으면 null.
 */
export function holdingsFingerprint(positions: ValuationLike['positions']): string | null {
	if (positions.length === 0) return null;
	const parts: string[] = [];
	for (const p of positions) {
		if (typeof p.id !== 'string' || typeof p.qty !== 'number' || !Number.isFinite(p.qty))
			return null;
		parts.push(`${p.id}:${p.qty}`);
	}
	parts.sort();
	let h = 0x811c9dc5;
	for (const ch of parts.join('|')) {
		h ^= ch.charCodeAt(0);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
}

/**
 * 오늘 기록할 값. 보유 종목이 하나 이상이고 **모든** 보유 종목의 원화 평가금액이 계산될 때만(가격·환율 빠짐 없음).
 * 하나라도 빠지면 기록하지 않는다(부분 합계를 총자산처럼 남기지 않음). 오늘 이미 같은 값이 있으면 다시 쓰지 않는다.
 */
export function snapshotToRecord(
	v: ValuationLike | null | undefined,
	today: string,
	existing: readonly TrendPoint[],
	meta: SnapshotMeta = { source: SNAPSHOT_SOURCE_HOME }
): { as_of: string; total_value: number; extra: Record<string, unknown> } | null {
	if (!v || v.totalKrw == null || !Number.isFinite(v.totalKrw) || v.totalKrw <= 0) return null;
	if (v.positions.length === 0) return null;
	if (v.positions.some((p) => p.valueKrw == null || !Number.isFinite(p.valueKrw))) return null;
	const total = Math.round(v.totalKrw * 100) / 100;
	const prev = existing.find((p) => p.as_of === today);
	if (prev && Math.abs(prev.total - total) < 0.005) return null;
	const asOfs = v.positions
		.map((p) => p.latestAsOf)
		.filter((d): d is string => !!d)
		.sort();
	return {
		as_of: today,
		total_value: total,
		extra: {
			source: meta.source,
			...(meta.feed_id ? { feed_id: meta.feed_id } : {}),
			holdings: v.positions.length,
			holdings_fp: holdingsFingerprint(v.positions),
			price_as_of_min: asOfs[0] ?? null,
			price_as_of_max: asOfs[asOfs.length - 1] ?? null,
			usdkrw: v.usdkrw,
			usdkrw_as_of: v.usdkrwAsOf
		}
	};
}

/** 오늘 기록을 점 목록에 반영(같은 날은 교체). */
export function withToday(points: readonly TrendPoint[], p: TrendPoint | null): TrendPoint[] {
	if (!p) return [...points];
	return [...points.filter((x) => x.as_of !== p.as_of), p].sort((a, b) =>
		a.as_of < b.as_of ? -1 : 1
	);
}

/** Y축 짧은 원화 표기: ≥1억 '2.43억', ≥1만 '2,414만', 그 밖은 전체. */
export function axisWon(v: number): string {
	if (!Number.isFinite(v)) return '—';
	const a = Math.abs(v);
	const sg = v < 0 ? '\u2212' : '';
	if (a >= 1e8) {
		const e = a / 1e8;
		return `${sg}${e.toLocaleString('ko-KR', { maximumFractionDigits: e >= 100 ? 0 : e >= 10 ? 1 : 2 })}억`;
	}
	if (a >= 1e4) return `${sg}${Math.round(a / 1e4).toLocaleString('ko-KR')}만`;
	return `${sg}${Math.round(a).toLocaleString('ko-KR')}`;
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
/** '2026-12-04' → '2026.12.04 (금)' */
export function dateWithWeekday(d: string): string {
	const t = dayMs(d);
	return Number.isNaN(t) ? d : `${dotDate(d)} (${WD[new Date(t).getUTCDay()]})`;
}

/** 깔끔한 눈금(4~5줄): 범위를 1·2·2.5·5×10^k 간격으로. */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
	if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
	if (hi === lo) {
		const pad = Math.abs(hi) * 0.02 || 1;
		lo -= pad;
		hi += pad;
	}
	const raw = (hi - lo) / count;
	const p = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
	const start = Math.floor(lo / step) * step;
	const out: number[] = [];
	for (let v = start; v <= hi + step * 0.5 && out.length < 12; v += step) out.push(v);
	if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
	return out;
}
