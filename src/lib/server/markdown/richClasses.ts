/**
 * R-FMT-14 리치 블록 계약(의존성 없음). 렌더러(rich.ts·render.ts)와 캐시 읽기(cacheRead.ts)가 함께 쓴다.
 * - 배지 단어·경고 종류·상한을 한곳에 둔다(디자인 §26 조정은 여기만 바꾼다).
 * - RICH_CLASS_ALLOW: 렌더 결과 HTML에 나올 수 있는 class 전체. 저장 캐시에 이 밖의 class가 있으면 미스로 본다.
 */

/** 인라인 배지 `[[단어]]` → class. 목록 밖 단어는 글자 그대로 둔다(자동 배지 없음, §26 R-5) */
export const BADGES: Readonly<Record<string, string>> = Object.freeze({
	매수: 'buy',
	매도: 'sell',
	익절: 'sell',
	손절: 'stop',
	'룰상 금지': 'warn',
	완료: 'done',
	관망: 'neutral',
	보유: 'neutral',
	'관찰 후보': 'neutral',
	대기: 'neutral',
	추정: 'est'
});

/** GFM 경고 `> [!KIND]` → 기존 callout 종류 */
export const ALERTS: Readonly<Record<string, 'info' | 'warn' | 'err'>> = Object.freeze({
	NOTE: 'info',
	TIP: 'info',
	IMPORTANT: 'info',
	WARNING: 'warn',
	CAUTION: 'err'
});

/** 블록 상한(DoS 방지). 넘는 항목은 그리지 않는다 */
export const RICH_LIMITS = Object.freeze({ flowNodes: 40, branches: 4, kpi: 8, tranche: 10 });

/** 컨테이너 지시문 이름(markdown-it-container). sanitize 전에 `div.<이름>`으로 나온다 */
/** sanitize 뒤 rich.ts만 만드는 태그(작성자 입력으로는 생기지 않음) */
export const RICH_TAGS = ['figure', 'figcaption', 'dl', 'dt', 'dd'] as const;

export const RICH_CONTAINERS = ['flow', 'kpi', 'tranche'] as const;

const TRANCHE_HEIGHTS = Array.from({ length: 20 }, (_, i) => `h${(i + 1) * 5}`);

/** 렌더 결과에 나올 수 있는 class 전체(R-FMT-14 §3). `language-*`는 코드 블록용으로 따로 본다 */
export const RICH_CLASS_ALLOW: ReadonlySet<string> = new Set([
	// 기존(fe15)
	'callout',
	'warn',
	'err',
	'info',
	'callout-body',
	'h1-marker',
	'ic',
	'details',
	'tbl-wrap',
	'tbl',
	'gloss',
	// 흐름도
	'flow',
	'flow-title',
	'flow-cap',
	'flow-steps',
	'fs',
	'em',
	'q',
	'fs-box',
	'fs-n',
	'fs-b',
	'fs-t',
	'fs-d',
	'fs-q',
	'fs-qm',
	'fbs',
	'fb',
	'fb-l',
	// KPI
	'kpi',
	'kpi-wrap',
	'n1',
	'n2',
	'n3',
	'n4',
	'n5',
	'k',
	'k-l',
	'k-v',
	'k-s',
	// 회차
	'tranche',
	'tranche-fig',
	'tr',
	'tr-p',
	'tr-bar',
	'tr-n',
	'tr-c',
	...TRANCHE_HEIGHTS,
	// 배지·체크·표
	'bd',
	'buy',
	'sell',
	'stop',
	'done',
	'neutral',
	'est',
	'task',
	'ck',
	'sr',
	'num',
	'up',
	'down'
]);

const LANGUAGE_CLASS = /^language-[a-z0-9-]+$/;

export function isAllowedRichClass(c: string): boolean {
	return RICH_CLASS_ALLOW.has(c) || LANGUAGE_CLASS.test(c);
}

/**
 * 저장된 HTML의 모든 class 값이 허용 목록 안인지(캐시 읽기 시 검사, §3-11).
 * 태그 안에서만 본다: toHtml은 본문 글자의 `<`를 `&lt;`로, 속성 값의 `"`를 `&#x22;`로 바꾸므로
 * 글자로 쓴 `class="…"`는 태그 조각 안의 실제 속성으로 잡히지 않는다(정상 캐시를 잘못 거부하지 않음).
 */
export function htmlClassesAllowed(html: string): boolean {
	for (const tag of html.matchAll(/<[a-zA-Z][^>]*>/g)) {
		if (!tag[0].includes('class="')) continue;
		for (const m of tag[0].matchAll(/\sclass="([^"]*)"/g)) {
			for (const c of m[1].split(/\s+/)) if (c && !isAllowedRichClass(c)) return false;
		}
	}
	return true;
}
