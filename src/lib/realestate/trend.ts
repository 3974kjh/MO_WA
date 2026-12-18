/**
 * /realestate 시세 동향 탭(순수 함수). `re_market_stats` 행을 표 모양으로 바꾼다.
 * - 주소: `?tab=trend&src=reb|kb&cad=weekly|monthly&metric=sale|jeonse|buyer_dominance`(없거나 허용 밖이면 부동산원·주간·매매).
 * - 매수우위(buyer_dominance)는 KB 주간만 있다. 다른 조합이면 매매로 되돌린다.
 * - 값은 DB가 준 숫자를 그대로 보인다(계산·보정 없음). 출처 주소는 http(s)만 링크로 쓴다.
 */
import { formatSigned } from '$lib/format/number';

export const TREND_SOURCES = [
	{ id: 'reb', label: '부동산원' },
	{ id: 'kb', label: 'KB' }
] as const;
export const TREND_CADENCES = [
	{ id: 'weekly', label: '주간' },
	{ id: 'monthly', label: '월간' }
] as const;
export const TREND_METRICS = [
	{ id: 'sale', label: '매매' },
	{ id: 'jeonse', label: '전세' },
	{ id: 'buyer_dominance', label: '매수우위' }
] as const;

export type TrendSource = (typeof TREND_SOURCES)[number]['id'];
export type TrendCadence = (typeof TREND_CADENCES)[number]['id'];
export type TrendMetric = (typeof TREND_METRICS)[number]['id'];
export type TrendQuery = { src: TrendSource; cad: TrendCadence; metric: TrendMetric };

export const DEFAULT_TREND_QUERY: TrendQuery = { src: 'reb', cad: 'weekly', metric: 'sale' };

/** 열(조사 기준일) 수 */
export const TREND_COLUMNS = 6;

const pick = <T extends { id: string }>(list: readonly T[], v: string | null): T['id'] | null =>
	list.find((x) => x.id === v)?.id ?? null;

/** 이 조합에서 고를 수 있는 지표(매수우위는 KB 주간만) */
export function metricsFor(src: TrendSource, cad: TrendCadence): readonly TrendMetric[] {
	return src === 'kb' && cad === 'weekly'
		? ['sale', 'jeonse', 'buyer_dominance']
		: ['sale', 'jeonse'];
}

export function normalizeTrendQuery(q: TrendQuery): TrendQuery {
	return metricsFor(q.src, q.cad).includes(q.metric) ? q : { ...q, metric: 'sale' };
}

export function parseTrendQuery(sp: URLSearchParams): TrendQuery {
	return normalizeTrendQuery({
		src: pick(TREND_SOURCES, sp.get('src')) ?? DEFAULT_TREND_QUERY.src,
		cad: pick(TREND_CADENCES, sp.get('cad')) ?? DEFAULT_TREND_QUERY.cad,
		metric: pick(TREND_METRICS, sp.get('metric')) ?? DEFAULT_TREND_QUERY.metric
	});
}

/** 시세 동향 탭 주소(base는 resolve('/(app)/realestate')). 기본값은 쿼리에서 뺀다 */
export function trendHref(base: string, q: Partial<TrendQuery>): string {
	const n = normalizeTrendQuery({ ...DEFAULT_TREND_QUERY, ...q });
	const sp = new URLSearchParams({ tab: 'trend' });
	if (n.src !== DEFAULT_TREND_QUERY.src) sp.set('src', n.src);
	if (n.cad !== DEFAULT_TREND_QUERY.cad) sp.set('cad', n.cad);
	if (n.metric !== DEFAULT_TREND_QUERY.metric) sp.set('metric', n.metric);
	return `${base}?${sp.toString()}`;
}

/** load가 읽어 오는 한 줄(필요한 열만) */
export type StatRow = {
	as_of: string;
	published_at: string | null;
	region: string;
	value: number | string | null;
	link: string | null;
};

export type TrendColumn = { asOf: string; publishedAt: string | null };
export type TrendRow = { region: string; sido: boolean; cells: Array<number | null> };
export type TrendTile = { region: string; value: number; prev: number | null };
export type TrendLink = { href: string; host: string };
export type TrendModel = {
	columns: TrendColumn[];
	rows: TrendRow[];
	tiles: TrendTile[];
	links: TrendLink[];
	/** 가장 최근 기준일 */
	asOf: string | null;
	publishedAt: string | null;
};

const SIDO = ['서울', '경기', '인천'];

export function safeHttpUrl(raw: string | null | undefined): TrendLink | null {
	if (!raw) return null;
	try {
		const u = new URL(raw);
		if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
		return { href: u.href, host: u.hostname.replace(/^www\./, '') };
	} catch {
		return null;
	}
}

const num = (v: unknown): number | null => {
	if (v === null || v === undefined || v === '') return null;
	const n = typeof v === 'number' ? v : Number(v);
	return Number.isFinite(n) ? n : null;
};

const EMPTY: TrendModel = {
	columns: [],
	rows: [],
	tiles: [],
	links: [],
	asOf: null,
	publishedAt: null
};

/**
 * rows는 한 출처·주기·지표만(load가 거른다). 가장 최근 기준일 `max`개를 열로 삼는다(최신 먼저).
 * 행 = 지역: 서울·경기·인천 먼저, 나머지는 시도 순서 안에서 이름 순.
 */
export function buildTrendModel(rows: StatRow[], max = TREND_COLUMNS): TrendModel {
	const valid = rows.filter(
		(r) => r && typeof r.as_of === 'string' && r.region && num(r.value) !== null
	);
	if (valid.length === 0) return EMPTY;
	const dates = [...new Set(valid.map((r) => r.as_of))].sort().reverse().slice(0, max);
	const col = new Map(dates.map((d, i) => [d, i]));
	const publishedBy = new Map<string, string | null>();
	const byRegion = new Map<string, Array<number | null>>();
	for (const r of valid) {
		const i = col.get(r.as_of);
		if (i === undefined) continue;
		if (!publishedBy.has(r.as_of) || (!publishedBy.get(r.as_of) && r.published_at))
			publishedBy.set(r.as_of, r.published_at ?? null);
		const cells = byRegion.get(r.region) ?? new Array<number | null>(dates.length).fill(null);
		cells[i] = num(r.value);
		byRegion.set(r.region, cells);
	}
	const sidoRank = (region: string) => {
		const i = SIDO.indexOf(region.split(' ')[0]);
		return i === -1 ? SIDO.length : i;
	};
	const out: TrendRow[] = [...byRegion.entries()]
		.map(([region, cells]) => ({ region, sido: SIDO.includes(region), cells }))
		.sort(
			(a, b) =>
				Number(b.sido) - Number(a.sido) ||
				sidoRank(a.region) - sidoRank(b.region) ||
				(a.region < b.region ? -1 : a.region > b.region ? 1 : 0)
		);
	const tiles: TrendTile[] = out
		.filter((r) => r.sido && r.cells[0] !== null)
		.map((r) => ({ region: r.region, value: r.cells[0] as number, prev: r.cells[1] ?? null }));
	const seen = new Set<string>();
	const links: TrendLink[] = [];
	for (const r of valid) {
		if (r.as_of !== dates[0]) continue;
		const l = safeHttpUrl(r.link);
		if (l && !seen.has(l.href)) {
			seen.add(l.href);
			links.push(l);
		}
	}
	return {
		columns: dates.map((asOf) => ({ asOf, publishedAt: publishedBy.get(asOf) ?? null })),
		rows: out,
		tiles,
		links,
		asOf: dates[0],
		publishedAt: publishedBy.get(dates[0]) ?? null
	};
}

/** 표·타일의 숫자 표기: 변동률은 부호 포함 소수 2자리, 매수우위 지수는 소수 1자리 */
export function formatTrendValue(metric: TrendMetric, v: number | null): string {
	if (v === null) return '–';
	return metric === 'buyer_dominance' ? v.toFixed(1) : formatSigned(v, 2);
}

/** `2026-11-23` → `11/23` (날짜 아니면 그대로) */
export function shortDay(d: string | null | undefined): string {
	const m = d ? /^\d{4}-(\d{2})-(\d{2})$/.exec(d) : null;
	return m ? `${m[1]}/${m[2]}` : (d ?? '');
}

/**
 * §30 P0-4 발표일 표기: 날짜 부분(`YYYY-MM-DD`)만 읽어 `MM/DD`. 시각·오프셋이 붙어도(`2026-11-30T09:00:00+09:00`)
 * 표시 값은 Date로 바꾸지 않아 시간대에 따라 날짜가 밀리지 않는다(Date.UTC는 날짜 유효성 확인에만 쓴다). 해석 못 하면 '—'.
 */
export function publishedDay(d: string | null | undefined): string {
	const m = d ? /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(d.trim()) : null;
	if (!m) return '—';
	const mo = Number(m[2]);
	const da = Number(m[3]);
	if (mo < 1 || mo > 12 || da < 1 || da > 31) return '—';
	// 리뷰 L-1: 실제 달력에 있는 날짜인지(2026-02-30 등 제외) — UTC 왕복으로 확인
	const y = Number(m[1]);
	const dt = new Date(Date.UTC(y, mo - 1, da));
	if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== da)
		return '—';
	return `${m[2]}/${m[3]}`;
}
