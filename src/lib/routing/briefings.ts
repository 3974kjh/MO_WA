/**
 * FE-04 브리핑 목록·상세 경로 도우미(서버 load와 화면이 함께 쓴다).
 *
 * - 상세 경로(묶음 5, PM 결정 ①): 일간(daily_brief)·주간(weekly_report) 모두 같은 상세 화면.
 *   - 일간 + slug `daily`(예전 가져오기분) → `/briefings/[date]`(예전 주소 유지)
 *   - 그 밖(날짜형 slug `daily-2026-11-30`, 주간 `weekly`·`weekly-2026-w48` 등) → `/briefings/[date]/[slug]`
 *   - 예전 주소 `/briefings/[date]`는 slug `daily`를 먼저, 없으면 그날 가장 최근에 고친 일간(pickDailyForDate).
 *   송신 측 slug는 그대로 받는다(통일하지 않음).
 * - 날짜는 `YYYY-MM-DD`(reports.report_date, date 타입)라 시간대 변환 없이 달력 날짜로만 다룬다.
 */
export const DAILY_BRIEF_KIND = 'daily_brief';
export const WEEKLY_REPORT_KIND = 'weekly_report';
export const BRIEFING_KINDS = [DAILY_BRIEF_KIND, WEEKLY_REPORT_KIND] as const;
export type BriefingKind = (typeof BRIEFING_KINDS)[number];
export const DAILY_BRIEF_SLUG = 'daily';
/** 헤드라인·요약이 모두 없을 때 사용자 문구(개발어 'headline 미입력'을 쓰지 않는다, PM 결정 ②). */
export const HEADLINE_NONE = '요약이 아직 없어요';
/** 요약 첫 줄로 대신할 때 최대 글자 수(말줄임표 포함, PM 결정 ②). */
export const HEADLINE_FALLBACK_MAX = 120;

/** reports.slug 규칙(R-VAL-S06)과 같다: 소문자·숫자·하이픈 1–80자. */
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export function isReportSlug(s: string): boolean {
	return s.length >= 1 && s.length <= 80 && SLUG_RE.test(s);
}

export function isBriefingKind(kind: string): kind is BriefingKind {
	return (BRIEFING_KINDS as readonly string[]).includes(kind);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY = '일월화수목금토';

/** 실제 있는 달력 날짜인 `YYYY-MM-DD`만 true(2026-02-30 같은 값은 거부) */
export function isReportDate(s: string): boolean {
	const m = DATE_RE.exec(s);
	if (!m) return false;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** 목록 날짜 열: 일(숫자)·월·요일 */
export function dateParts(date: string): { day: number; month: number; weekday: string } | null {
	if (!isReportDate(date)) return null;
	const [y, m, d] = date.split('-').map(Number);
	return { day: d, month: m, weekday: WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
}

/** 상세 제목용 `11월 20일(금)` */
export function formatBriefingDate(date: string): string {
	const p = dateParts(date);
	return p ? `${p.month}월 ${p.day}일(${p.weekday})` : date;
}

/** 앱 공통 짧은 날짜 `11/28(금)`(handoff §28-A A-2). 날짜가 아니면 null */
export function shortBriefingDate(date: string | null | undefined): string | null {
	const p = date ? dateParts(date) : null;
	return p ? `${p.month}/${p.day}(${p.weekday})` : null;
}

/** 주간 기간 `11/24(월)–11/28(금)`(en dash, 공백 없음 — §28-A A-3). 둘 중 하나라도 없으면 null */
export function formatBriefingPeriod(
	start: string | null | undefined,
	end: string | null | undefined
): string | null {
	const a = shortBriefingDate(start);
	const b = shortBriefingDate(end);
	return a && b ? `${a}–${b}` : null;
}

export type HeadlineSource = 'headline' | 'summary' | 'none';
export type HeadlineView = {
	text: string;
	/** 어디서 온 문구인지(summary면 보조 스타일로 구분해 보인다) */
	source: HeadlineSource;
	/** 헤드라인이 아닌 문구(요약 대체·없음)면 true */
	missing: boolean;
};

/** 글자(grapheme) 단위로 나눈다. Intl.Segmenter가 없으면 코드 포인트(서로게이트는 안전). */
export function graphemes(
	s: string,
	segmenter: Pick<Intl.Segmenter, 'segment'> | null = defaultSegmenter()
): string[] {
	if (!segmenter) return Array.from(s);
	return Array.from(segmenter.segment(s), (x) => x.segment);
}

let cachedSegmenter: Intl.Segmenter | null | undefined;
function defaultSegmenter(): Intl.Segmenter | null {
	if (cachedSegmenter === undefined)
		cachedSegmenter =
			typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
				? new Intl.Segmenter('ko', { granularity: 'grapheme' })
				: null;
	return cachedSegmenter;
}

/**
 * 앞뒤 공백을 빼고 `max`글자(보이는 글자 = grapheme, 말줄임표 포함) 안으로 자른다.
 * ZWJ 이모지·국기·NFD 한글이 반쪽으로 잘리지 않는다(묶음 5 r1 L-3).
 */
export function clipText(
	s: string,
	max = HEADLINE_FALLBACK_MAX,
	segmenter?: Pick<Intl.Segmenter, 'segment'> | null
): string {
	const chars = segmenter === undefined ? graphemes(s.trim()) : graphemes(s.trim(), segmenter);
	if (chars.length <= max) return chars.join('');
	return `${chars
		.slice(0, max - 1)
		.join('')
		.trimEnd()}…`;
}

/**
 * 목록·홈 한 줄 문구(PM 결정 ②, G-5 개정):
 * 헤드라인 → 없으면 요약 첫 줄(120자 안, source 'summary') → 둘 다 없으면 `요약이 아직 없어요`(source 'none').
 */
export function headlineText(
	headline: string | null | undefined,
	summary?: string | null
): HeadlineView {
	const t = headline?.trim() ?? '';
	if (t) return { text: t, source: 'headline', missing: false };
	const first = (summary ?? '')
		.split('\n')
		.map((l) => l.trim())
		.find(Boolean);
	if (first) return { text: clipText(first), source: 'summary', missing: true };
	return { text: HEADLINE_NONE, source: 'none', missing: true };
}

export type BriefingPath = `/briefings/${string}`;

/**
 * 상세로 가는 경로(쿼리 없음). 일간·주간만, 날짜·slug 형식이 맞을 때만. 그 밖은 null.
 * 일간 + slug `daily`만 예전 주소 `/briefings/[date]`, 나머지는 `/briefings/[date]/[slug]`.
 */
export function briefingDetailPath(item: {
	kind: string;
	slug?: string | null;
	report_date: string;
}): BriefingPath | null {
	if (!isBriefingKind(item.kind)) return null;
	if (!isReportDate(item.report_date)) return null;
	const slug = item.slug ?? '';
	if (!isReportSlug(slug)) return null;
	if (item.kind === DAILY_BRIEF_KIND && slug === DAILY_BRIEF_SLUG) {
		return `/briefings/${item.report_date}`;
	}
	return `/briefings/${item.report_date}/${slug}`;
}

/**
 * 예전 주소 `/briefings/[date]`(slug 없음)의 대상: 그날 일간 중 slug `daily`를 먼저,
 * 없으면 updated_at이 가장 늦은 것(같으면 slug 사전순 뒤 — 결정적). 일간이 없으면 null.
 */
export function pickDailyForDate<
	T extends { kind: string; slug: string; updated_at: string | null }
>(rows: readonly T[]): T | null {
	const dailies = rows.filter((r) => r.kind === DAILY_BRIEF_KIND);
	const canonical = dailies.find((r) => r.slug === DAILY_BRIEF_SLUG);
	if (canonical) return canonical;
	return (
		dailies.toSorted((a, b) => {
			const ta = a.updated_at ? Date.parse(a.updated_at) : 0;
			const tb = b.updated_at ? Date.parse(b.updated_at) : 0;
			return tb - ta || (a.slug < b.slug ? 1 : a.slug > b.slug ? -1 : 0);
		})[0] ?? null
	);
}

/** 상세 경로 `[slug]`로 들어왔을 때: 같은 날짜·slug에 일간·주간이 둘 다 있으면 일간 먼저(결정적). */
export function pickBySlug<T extends { kind: string; slug: string }>(
	rows: readonly T[],
	slug: string
): T | null {
	const hit = rows.filter((r) => r.slug === slug && isBriefingKind(r.kind));
	return hit.find((r) => r.kind === DAILY_BRIEF_KIND) ?? hit[0] ?? null;
}

type Orderable = { kind: string; slug: string; report_date: string };
const KIND_ORDER: Record<string, number> = { [DAILY_BRIEF_KIND]: 0, [WEEKLY_REPORT_KIND]: 1 };

/** 목록과 같은 순서(날짜 내림차순)를 결정적으로: 날짜 ↓, 같은 날이면 일간이 주간보다 먼저, 그다음 slug ↑ */
export function compareBriefingDesc(a: Orderable, b: Orderable): number {
	if (a.report_date !== b.report_date) return a.report_date < b.report_date ? 1 : -1;
	const ka = KIND_ORDER[a.kind] ?? 9;
	const kb = KIND_ORDER[b.kind] ?? 9;
	if (ka !== kb) return ka - kb;
	return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/**
 * 상세의 이전(더 옛날)·다음(더 최근) 브리핑 — **같은 종류끼리**(일간↔일간, 주간↔주간, §28-A A-4).
 * candidates에 현재 행이나 다른 종류가 들어 있어도 되고(건너뜀), 현재 날짜 앞뒤 몇 건이면 충분하다.
 */
export function adjacentBriefings<T extends Orderable>(
	current: Orderable,
	candidates: readonly T[]
): { prev: T | null; next: T | null } {
	const same = (r: Orderable) =>
		r.kind === current.kind && r.slug === current.slug && r.report_date === current.report_date;
	const sorted = candidates
		.filter((r) => r.kind === current.kind && !same(r))
		.toSorted(compareBriefingDesc);
	// sorted는 최신 → 옛날. 현재보다 뒤(더 옛날)의 첫 행이 prev, 앞(더 최근)의 마지막 행이 next.
	let prev: T | null = null;
	let next: T | null = null;
	for (const r of sorted) {
		const c = compareBriefingDesc(r, current);
		if (c > 0 && !prev) prev = r;
		if (c < 0) next = r;
	}
	return { prev, next };
}

export type MonthGroup<T> = { month: string; label: string; items: T[] };

/** report_date 내림차순으로 온 목록을 `YYYY-MM` 그룹으로 묶는다(순서 유지). 라벨 `2026년 11월` */
export function groupByMonth<T extends { report_date: string }>(
	items: readonly T[]
): MonthGroup<T>[] {
	const groups: MonthGroup<T>[] = [];
	const index = new Map<string, MonthGroup<T>>();
	for (const it of items) {
		const month = it.report_date.slice(0, 7);
		let g = index.get(month);
		if (!g) {
			g = { month, label: `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월`, items: [] };
			index.set(month, g);
			groups.push(g);
		}
		g.items.push(it);
	}
	return groups;
}
