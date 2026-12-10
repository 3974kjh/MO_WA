/**
 * FE-10: 목록 검색 필터 → PostgREST 조건. 값은 `$lib/routing/listQuery`에서 이미 정규화된 것을 받는다.
 *
 * `q`는 `.or()` 문자열에 들어가므로 PostgREST 예약 문자(`,` `(` `)` `"` `:` `\`)와
 * LIKE 와일드카드(`%` `_` `*`)를 공백으로 바꾼 뒤 큰따옴표로 감싼다. 작은따옴표(`'`)는 그대로 둔다.
 * FE-04: 브리핑 q는 `reports.search_tsv` 전문 검색 + title(pg_trgm)/headline 부분 일치(briefingTextFilter).
 * 일지 q는 `journal_entries.search_tsv` 전문 검색 + title/memo_md 부분 일치(journalTextFilter).
 *
 * `tag`는 허용 문자(문자·숫자·공백·`._-`)만 통과시키고, 배열 원소를 큰따옴표로 감싼
 * `{"tag"}` 리터럴로 보낸다(postgrest-js `contains(string[])`는 원소를 따옴표 없이 잇는다).
 */
import {
	isValidTag,
	monthRange,
	type BriefingQuery,
	type JournalQuery
} from '$lib/routing/listQuery';

export type BriefingListFilter = Pick<BriefingQuery, 'q' | 'tag' | 'month'> & {
	date?: string;
	/** 기간 끝(포함). date와 함께일 때만 */
	to?: string;
};

/** 'YYYY-MM-DD' 다음 날(UTC 계산, 기간 끝 포함 → lt 다음 날) */
function nextDay(day: string): string {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + 1);
	return d.toISOString().slice(0, 10);
}
export type JournalListFilter = Pick<JournalQuery, 'type' | 'ticker' | 'q'>;

/** 검색어 → `"%term%"`(or() 값). 남는 글자가 없으면 null. */
export function ilikeValue(q: string): string | null {
	const t = q
		.replace(/[%_*\\,()":]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return t ? `"%${t}%"` : null;
}

/** `col1.ilike."%t%",col2.ilike."%t%"` — 하나라도 맞으면 통과. */
export function ilikeAnyOf(columns: readonly string[], q: string): string | null {
	const v = ilikeValue(q);
	if (!v) return null;
	return columns.map((c) => `${c}.ilike.${v}`).join(',');
}

/**
 * 브리핑 검색어(FE-04): `reports.search_tsv`(title·headline·summary·body_md, 'simple' 설정, GIN) 전문 검색과
 * 부분 일치(`title` — pg_trgm GIN 인덱스, `headline`)를 함께 건다. 하나라도 맞으면 통과.
 * 'simple' 사전은 한국어 조사를 떼지 않아 '사이드카가'처럼 붙은 단어는 전문 검색에 안 잡히므로 부분 일치를 남긴다.
 * 값은 ilikeValue()와 같은 규칙으로 예약 문자를 지운 뒤 큰따옴표로 감싼다(or() 주입 방지).
 */
export function briefingTextFilter(q: string): string | null {
	const v = ilikeValue(q);
	if (!v) return null;
	const term = v.slice(2, -2);
	return [`search_tsv.wfts(simple)."${term}"`, `title.ilike.${v}`, `headline.ilike.${v}`].join(',');
}

/** 일지 검색어 상한(글자). 화면 파서(cleanText, QUERY_TEXT_MAX)도 같은 값으로 자르지만 or() 문자열에 들어가므로 여기서 한 번 더 */
export const JOURNAL_SEARCH_MAX = 100;

/**
 * 일지 검색어: `journal_entries.search_tsv`(title·memo_md, 'simple' 설정, GIN `journal_search_gin`) 전문 검색과
 * 부분 일치(`title`, `memo_md`, B11: `review_md` 복기 본문)를 함께 건다. 하나라도 맞으면 통과.
 * 'simple' 사전은 한국어 조사를 떼지 않아 붙은 단어는 전문 검색에 안 잡히므로 부분 일치를 남긴다.
 * 값은 ilikeValue()와 같은 규칙으로 예약 문자·LIKE 와일드카드(`%` `_` `*`)를 공백으로 바꾼 뒤 큰따옴표로 감싼다
 * (or() 주입·와일드카드 주입 방지 — 사용자가 친 `%`·`_`는 패턴이 되지 않는다). 길이는 JOURNAL_SEARCH_MAX자.
 * B11: review_md는 DB 변경 없이 부분 일치만 더한다(tsv에는 없음). memo_md 부분 일치가 이미 같은 OR에 있어 인덱스 사용 방식은
 * 그대로다(로컬 PG 1만 행 측정은 B11 DESIGN). review=false는 복기 칸이 아직 없는 DB(마이그레이션 전) 대비 재시도용.
 */
export function journalTextFilter(q: string, review = true): string | null {
	// 코드포인트 단위로 자른다: UTF-16 slice는 100번째 자리의 이모지(서로게이트 쌍)를 반으로 잘라 U+FFFD가 검색어에 들어간다(B11 Nit-3)
	const v = ilikeValue(Array.from(q).slice(0, JOURNAL_SEARCH_MAX).join(''));
	if (!v) return null;
	const term = v.slice(2, -2);
	return [
		`search_tsv.wfts(simple)."${term}"`,
		`title.ilike.${v}`,
		`memo_md.ilike.${v}`,
		...(review ? [`review_md.ilike.${v}`] : [])
	].join(',');
}

/** 필터 적용에 필요한 최소 빌더 모양(Supabase PostgrestFilterBuilder와 호환). */
export type FilterableQuery<Q> = {
	eq(col: string, v: string): Q;
	or(filters: string): Q;
	/** 문자열이면 배열 리터럴 그대로(`cs.{…}`), 배열이면 postgrest-js가 원소를 잇는다. */
	contains(col: string, v: string | string[]): Q;
	gte(col: string, v: string): Q;
	lt(col: string, v: string): Q;
};

/**
 * 태그 → `{"tag"}` 배열 리터럴. 허용 밖이면 null(필터를 붙이지 않고 DB로 보내지 않는다).
 * 허용 문자에는 `"`·`\`가 없으므로 따옴표 안에서 이스케이프할 것이 없다(추가 방어).
 */
export function tagArrayLiteral(tag: string | undefined): string | null {
	if (!tag || !isValidTag(tag)) return null;
	return `{"${tag}"}`;
}

export function applyBriefingFilter<Q extends FilterableQuery<Q>>(
	q: Q,
	f: Partial<BriefingListFilter> | undefined
): Q {
	if (!f) return q;
	let out = q;
	const text = f.q ? briefingTextFilter(f.q) : null;
	if (text) out = out.or(text);
	const tag = tagArrayLiteral(f.tag);
	if (tag) out = out.contains('tags', tag);
	const range = f.month ? monthRange(f.month) : null;
	if (range) out = out.gte('report_date', range.from).lt('report_date', range.to);
	// 하루 필터: 파서(parseBriefingQuery)가 실제 달력 날짜만 남긴다. 한 번 더 모양만 확인하고 eq.
	// PPMB-48 기간: date~to(끝 포함). 파서가 to > date인 실제 날짜만 남긴다.
	const day = /^\d{4}-\d{2}-\d{2}$/;
	if (f.date && day.test(f.date)) {
		if (f.to && day.test(f.to) && f.to > f.date)
			out = out.gte('report_date', f.date).lt('report_date', nextDay(f.to));
		else out = out.eq('report_date', f.date);
	}
	return out;
}

export function applyJournalFilter<Q extends FilterableQuery<Q>>(
	q: Q,
	f: Partial<JournalListFilter> | undefined,
	opts: { review?: boolean } = {}
): Q {
	if (!f) return q;
	let out = q;
	if (f.type) out = out.eq('kind', f.type);
	if (f.ticker) out = out.contains('tickers', [f.ticker]);
	const text = f.q ? journalTextFilter(f.q, opts.review ?? true) : null;
	if (text) out = out.or(text);
	return out;
}
