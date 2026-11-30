/**
 * IP-1 `/principles` 본문 구조(브라우저·서버 공용 순수 함수, handoff §27).
 * 원문(body_md)은 서버에서만 읽고, 여기 함수로 절 목록·바뀐 절·글자 수 같은 **계산값**만 만들어 화면에 보낸다.
 * 렌더(마크다운 → HTML)는 하지 않는다(읽기 경로 렌더 금지, R-FMT-14 (7)).
 */

/**
 * Q-P1(PM이 전한 사용자 결정 2026-11-30 12:00): 투자 성향 분석(그 절이 있는 가장 최근 지난 판 출처)을 현행 화면 끝 부록으로 보인다(기본값).
 * principles 행은 바꾸지 않고 화면에서만 조합한다. false면 그 절이 실린 판(지난 판)에서만 보인다.
 */
export const PROFILE_APPENDIX_ON_CURRENT = true;
export const PROFILE_SECTION_TITLE = '투자 성향 분석';
/** 부록에서 빼는 하위 제목(일지 서식이지 원칙이 아님 — §27-10). 지난 판 보기에는 그대로 둔다 */
export const PROFILE_EXCLUDE_SUBTITLE = '매매일지 템플릿';

/** 렌더 캐시가 없어 평문 대체로 보일 때 본문 아래 한 줄(§27-7, Nit-15 톤) */
export const PLAIN_CACHE_NOTE = '서식 적용 전 화면이에요';

/**
 * 노션 원문의 장식 이모지(📜·📌 등)는 **제목 맨 앞에서만** 뺀다(§27-8, review L-1). 본문·코드·표의 글자는 건드리지 않는다.
 * 허용·금지·주의를 뜻하는 기호(✅ ❌ ⚠ ☑ ✔ ⭕ ❗ ❓ 등)는 내용이므로 제목 맨 앞이라도 남긴다(PM 결정 2026-11-30).
 */
export const MEANINGFUL_SYMBOLS = new Set([
	'✅',
	'❌',
	'⚠',
	'☑',
	'✔',
	'✖',
	'⭕',
	'❗',
	'❓',
	'⛔',
	'🚫',
	'➡',
	'↗',
	'↘',
	'↔',
	'©',
	'®',
	'™'
]);
const LEADING_EMOJI_RE = /^\s*(\p{Extended_Pictographic})\uFE0F?\s*/u;
export function stripEmoji(s: string): string {
	let out = s;
	for (
		let m = LEADING_EMOJI_RE.exec(out);
		m && !MEANINGFUL_SYMBOLS.has(m[1]);
		m = LEADING_EMOJI_RE.exec(out)
	) {
		out = out.slice(m[0].length);
	}
	return out.replace(/^\s+/, '');
}

/** 제목 앞의 의미 기호 묶음(✅ ❌ ⚠ …, 이모지 표현 선택자·공백 포함) — 번호를 찾을 때만 건너뛴다(Info-6) */
const LEADING_SYMBOLS_RE = new RegExp(
	`^((?:(?:${[...MEANINGFUL_SYMBOLS].join('|')})\\uFE0F?\\s*)*)`,
	'u'
);
const NUMBER_RE = /^(\d{1,2})\.\s/;

/**
 * 절 키 — **유일한** 제목→키 함수(원문 비교 changedSectionKeys·HTML 절 나누기 shape.ts가 같이 쓴다, review L-2).
 * 장식 이모지를 빼고(stripEmoji), 앞의 의미 기호는 건너뛰고 `n. `을 찾는다('## ✅ 9. …' → 9, Info-6).
 * 번호 절은 'n', 그 밖의 `## 제목`은 (장식 이모지를 뺀) 제목 그대로.
 */
export function sectionKey(title: string): { n: number | null; key: string } {
	const t = stripEmoji(title).trim();
	const lead = LEADING_SYMBOLS_RE.exec(t)?.[1] ?? '';
	const m = NUMBER_RE.exec(t.slice(lead.length));
	return m ? { n: Number(m[1]), key: m[1] } : { n: null, key: t };
}

/** 번호를 뗀다(앞의 의미 기호는 남김: '✅ 9. 분할' → '✅ 분할') */
function dropNumber(title: string): string {
	const t = stripEmoji(title).trim();
	const lead = LEADING_SYMBOLS_RE.exec(t)?.[1] ?? '';
	return lead + t.slice(lead.length).replace(/^\d{1,2}\.\s*/, '');
}

/** 목차용 짧은 이름: 번호·끝 괄호 설명을 뺀다('1. 투자 철학 (기본 전제)' → '투자 철학') */
export function shortTitle(title: string): string {
	return dropNumber(title)
		.replace(/\s*\([^()]*\)\s*$/, '')
		.trim();
}

/** 절 번호를 뗀 제목('1. 투자 철학 (기본 전제)' → '투자 철학 (기본 전제)') */
export function titleWithoutNumber(title: string): string {
	return dropNumber(title);
}

/** B 덩어리에서 첫 절 제목 앞 글(‘# B. 상세 근거’ H1 아래 머리말)을 담는 절의 제목. H1 글자는 렌더러가 버리므로 고정(shape.ts와 공유) */
export const SPLIT_B_PRE_TITLE = 'B. 상세 근거';
/**
 * 그 절의 키. 제목에서 나온 키(sectionKey — 늘 앞뒤 공백을 뺌)와 겹치지 않게 앞에 공백을 둔 예약 키 —
 * 분할 문서에 사용자가 `## B. 상세 근거` 절을 직접 써도 두 절이 같은 키가 되지 않는다(후속 3 리뷰 F3-4 Info-1).
 * 번호 절이 아니어도 '바뀜' 비교에 넣는다(Info-2). shape.ts는 이 절에 이 키를 그대로 붙인다.
 */
export const SPLIT_B_PRE_KEY = ' b-pre';

/**
 * B 부분을 여는 H1(렌더러의 A/B 분리와 같은 판정)의 원문 줄 범위 [start, end) — 0부터, `\r\n`은 `\n`으로 본 줄 번호.
 * 판정은 렌더러와 같은 마크다운 토큰으로 서버(src/lib/server/principles/mdParts.ts)가 한다(줄 정규식 아님, F3-4 Nit-2).
 */
export type MdBHead = { start: number; end: number };

/**
 * 코드 블록 밖의 `## ` 줄로 나눈다. pre = 첫 `## ` 앞.
 * bHead(A/B 분리 문서의 B H1 줄 범위)를 주면 그 줄에서 SPLIT_B_PRE_TITLE 절을 연다 —
 * B 머리말이 앞 A 절 본문에 섞여 그 절을 '바뀜'으로 잘못 표시하던 것을 막는다(후속 3 리뷰 Info-2).
 */
export function splitMdSections(
	md: string,
	bHead: MdBHead | null = null
): {
	pre: string;
	sections: Array<{ title: string; key: string; n: number | null; text: string }>;
} {
	const lines = md.replace(/\r\n?/g, '\n').split('\n');
	const pre: string[] = [];
	const sections: Array<{ title: string; key: string; n: number | null; lines: string[] }> = [];
	let fence = false;
	lines.forEach((line, i) => {
		if (bHead && i >= bHead.start && i < bHead.end) {
			// 제목 줄(setext면 밑줄까지)은 버리고 머리말 절을 연다
			if (i === bHead.start)
				sections.push({ title: SPLIT_B_PRE_TITLE, key: SPLIT_B_PRE_KEY, n: null, lines: [] });
			return;
		}
		if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence;
		const h = !fence && /^## (?!#)(.+?)\s*#*\s*$/.exec(line);
		if (h) {
			const { n, key } = sectionKey(h[1]);
			sections.push({ title: h[1].trim(), key, n, lines: [] });
		} else if (sections.length) sections[sections.length - 1].lines.push(line);
		else pre.push(line);
	});
	return {
		pre: pre.join('\n'),
		sections: sections.map((s) => ({
			title: s.title,
			key: s.key,
			n: s.n,
			text: s.lines.join('\n')
		}))
	};
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * 두 판에서 본문이 다른 절 키(§27-4 '바뀜'). `## n.` 단위로 나눠 공백만 정규화해 비교한다(가벼움).
 * `base`에 있고 `other`에 없거나 내용이 다른 `base`의 **번호 절**(`## n.`)과 B 머리말 절(SPLIT_B_PRE_KEY)을 돌려준다(base 순서).
 * 부록 등 그 밖의 번호 없는 절은 비교하지 않는다. bHeadOf: 원문 → B H1 줄 범위(서버 mdParts.bHeadOf, 없으면 B 머리말 절 없음).
 */
export function changedSectionKeys(
	base: string,
	other: string,
	bHeadOf: (md: string) => MdBHead | null = () => null
): string[] {
	const a = splitMdSections(base, bHeadOf(base)).sections;
	const b = new Map(
		splitMdSections(other, bHeadOf(other)).sections.map((s) => [
			s.key,
			norm(`${s.title}\n${s.text}`)
		])
	);
	return a
		.filter(
			(s) =>
				(s.n !== null || s.key === SPLIT_B_PRE_KEY) &&
				b.get(s.key) !== norm(`${s.title}\n${s.text}`)
		)
		.map((s) => s.key);
}

/** 글자 수(코드 포인트) */
export function charCount(md: string): number {
	return [...md].length;
}

/** 본문 약 n분(글자 수 ÷ 500, 반올림, 최소 1) — §27-2 */
export function readMinutes(chars: number): number {
	return Math.max(1, Math.round(chars / 500));
}

/** 개정 메모(첫 `## ` 앞 내용) 요약 줄: 개정일·줄 수. 내용이 없으면 null */
export function memoInfo(md: string): { date: string | null; lines: number } | null {
	const body = splitMdSections(md)
		.pre.split('\n')
		.filter((l) => l.trim() && !/^#\s/.test(l) && !/^>\s*$/.test(l));
	if (!body.length) return null;
	const m = /개정\s*:?\s*\**\s*(\d{4}-\d{2}-\d{2})/.exec(body.join('\n'));
	return { date: m ? m[1] : null, lines: body.length };
}

/** summary의 `**굵게**`만 살린 조각(R-FMT-02: 볼드만 허용). 화면은 글자로만 그린다(HTML 해석 없음) */
export function boldParts(text: string): Array<{ t: string; b: boolean }> {
	return text
		.split('**')
		.map((t, i) => ({ t, b: i % 2 === 1 }))
		.filter((p) => p.t.length > 0);
}

/** '바뀐 절' 줄에 이름을 다 보이는 최대 절 수(넘으면 ' 외 n개') */
export const CHANGED_LINE_MAX = 3;

/**
 * Info-2(designer 2026-11-30): summary가 없을 때 '이번 판에서 바뀐 것' 카드의 자동 한 줄.
 * keys = 직전 판 대비 바뀐 절 번호(changedSectionKeys), sections = 현행 본문 절. 이름은 본문 제목에서 그대로
 * (`n절 ` + 목차와 같은 짧은 제목) — 요약문을 지어내지 않는다. 본문에 없는 키는 뺀다. 하나도 없으면 null(카드 숨김).
 * 반환 first = 링크 줄 'n절로 이동'의 대상(첫 바뀐 절).
 */
export function changedSectionsLine(
	keys: readonly string[],
	sections: ReadonlyArray<{ id: string; n: number | null; short: string }>
): { text: string; first: number } | null {
	const hit = keys
		.map((k) => sections.find((s) => s.id === `sec-${k}` && s.n !== null))
		.filter((s): s is { id: string; n: number; short: string } => !!s);
	if (!hit.length) return null;
	const names = hit.map((s) => `${s.n}절 ${s.short}`.trim());
	const shown = names.slice(0, CHANGED_LINE_MAX).join('·');
	const more = names.length - CHANGED_LINE_MAX;
	return { text: `바뀐 절: ${shown}${more > 0 ? ` 외 ${more}개` : ''}`, first: hit[0].n };
}
