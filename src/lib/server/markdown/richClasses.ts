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
 * 저장된 HTML의 모든 class 값이 허용 목록 안인지(캐시 읽기 시 검사, §3-11). 코드 리뷰 L-2.
 * 직렬화기(hast-util-to-html) 출력 모양을 엄격하게 따르는 선형 토크나이저다:
 * - 태그 이름 뒤 속성을 하나씩 읽는다(큰따옴표·작은따옴표·따옴표 없는 값 모두). 따옴표 안의 `>`는 태그를 끝내지 않는다.
 * - 속성 이름은 대소문자를 가리지 않는다(`CLASS=`도 class).
 * - class 값은 큰따옴표 형식만 받는다. 작은따옴표·따옴표 없는 class, 값 없는 class, 같은 태그의 class 두 번은 실패.
 * - 태그가 닫히지 않거나 형식이 어긋나면 실패.
 * - 닫는 태그는 `</이름>`(공백만 허용) 형태만 받는다(L-7).
 * - 주석·`<!`·`<?`·CDATA와 script·style·textarea·title·xmp 등 raw text 요소가 보이면 실패(정화된 출력에 없음, L-5).
 * 본문 글자의 `<`는 `&lt;`로 직렬화되므로 글자로 쓴 `class="…"`는 태그로 읽히지 않는다.
 */
export function htmlClassesAllowed(html: string): boolean {
	const n = html.length;
	let i = 0;
	while (i < n) {
		const lt = html.indexOf('<', i);
		if (lt < 0) return true;
		i = lt + 1;
		const c0 = html.charCodeAt(i);
		const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
		// 주석·`<!x`·CDATA(`<!`)와 처리 명령(`<?`)은 정화된 출력에 없다. 브라우저는 안쪽을 다르게 읽으므로 보이면 바로 실패(코드 리뷰 L-5)
		if (c0 === 33 || c0 === 63) return false;
		if (c0 === 47) {
			// 정화된 출력의 닫는 태그는 항상 `</name>`. `</ x`·`</1`·`</'`·속성 있는 닫는 태그는 브라우저가 다르게 읽으므로 실패(코드 리뷰 L-7)
			let j = i + 1;
			if (!isAlpha(html.charCodeAt(j))) return false;
			while (j < n && isAlnum(html.charCodeAt(j))) j++;
			while (j < n && isSpace(html.charCodeAt(j))) j++;
			if (html[j] !== '>') return false;
			i = j + 1;
			continue;
		}
		if (!isAlpha(c0)) continue; // 글자 `<`는 `&lt;`로 직렬화되므로 여기 오는 것은 `<` 뒤 공백·숫자 등 태그가 아닌 경우뿐
		const tagStart = i;
		while (i < n && !isSpace(html.charCodeAt(i)) && html[i] !== '>' && html[i] !== '/') i++;
		// 내용을 태그로 읽지 않는 요소(raw text·RCDATA)도 정화된 출력에 없다 → 실패
		if (RAW_TEXT_TAGS.has(html.slice(tagStart, i).toLowerCase())) return false;
		let seenClass = false;
		for (;;) {
			while (i < n && (isSpace(html.charCodeAt(i)) || html[i] === '/')) i++;
			if (i >= n) return false;
			if (html[i] === '>') {
				i++;
				break;
			}
			const nameStart = i;
			while (i < n && !isSpace(html.charCodeAt(i)) && !'>/="\''.includes(html[i])) i++;
			const name = html.slice(nameStart, i).toLowerCase();
			if (!name) return false;
			while (i < n && isSpace(html.charCodeAt(i))) i++;
			let value: string | null = null;
			let quoted = false;
			if (html[i] === '=') {
				i++;
				while (i < n && isSpace(html.charCodeAt(i))) i++;
				const q = html[i];
				if (q === '"' || q === "'") {
					const end = html.indexOf(q, i + 1);
					if (end < 0) return false;
					value = html.slice(i + 1, end);
					quoted = q === '"';
					i = end + 1;
				} else {
					const vs = i;
					while (i < n && !isSpace(html.charCodeAt(i)) && html[i] !== '>') i++;
					value = html.slice(vs, i);
				}
			}
			if (name === 'class') {
				if (seenClass || value === null || !quoted) return false;
				seenClass = true;
				for (const c of value.split(/\s+/)) if (c && !isAllowedRichClass(c)) return false;
			}
		}
	}
	return true;
}

const RAW_TEXT_TAGS: ReadonlySet<string> = new Set([
	'script',
	'style',
	'textarea',
	'title',
	'xmp',
	'iframe',
	'noembed',
	'noframes',
	'noscript',
	'plaintext'
]);

function isAlnum(c: number): boolean {
	return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isSpace(c: number): boolean {
	return c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
}
