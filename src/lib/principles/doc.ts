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

/** 노션 원문의 이모지(📜·📌 등)는 화면에서 뺀다(§27-8) */
const EMOJI_RE = /\p{Extended_Pictographic}\uFE0F?/gu;
export function stripEmoji(s: string): string {
	return s.replace(EMOJI_RE, '').replace(/^\s+/, '');
}

/** 절 키: 번호 절은 'n', 그 밖의 `## 제목`은 제목 그대로 */
export function sectionKey(title: string): { n: number | null; key: string } {
	const m = /^(\d{1,2})\.\s/.exec(title.trim());
	return m ? { n: Number(m[1]), key: m[1] } : { n: null, key: title.trim() };
}

/** 목차용 짧은 이름: 번호·끝 괄호 설명을 뺀다('1. 투자 철학 (기본 전제)' → '투자 철학') */
export function shortTitle(title: string): string {
	return stripEmoji(title)
		.trim()
		.replace(/^\d{1,2}\.\s*/, '')
		.replace(/\s*\([^()]*\)\s*$/, '')
		.trim();
}

/** 절 번호를 뗀 제목('1. 투자 철학 (기본 전제)' → '투자 철학 (기본 전제)') */
export function titleWithoutNumber(title: string): string {
	return stripEmoji(title)
		.trim()
		.replace(/^\d{1,2}\.\s*/, '');
}

/** 코드 블록 밖의 `## ` 줄로 나눈다. pre = 첫 `## ` 앞 */
export function splitMdSections(md: string): {
	pre: string;
	sections: Array<{ title: string; key: string; n: number | null; text: string }>;
} {
	const lines = md.replace(/\r\n?/g, '\n').split('\n');
	const pre: string[] = [];
	const sections: Array<{ title: string; key: string; n: number | null; lines: string[] }> = [];
	let fence = false;
	for (const line of lines) {
		if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence;
		const h = !fence && /^## (?!#)(.+?)\s*#*\s*$/.exec(line);
		if (h) {
			const { n, key } = sectionKey(h[1]);
			sections.push({ title: h[1].trim(), key, n, lines: [] });
		} else if (sections.length) sections[sections.length - 1].lines.push(line);
		else pre.push(line);
	}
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
 * `base`에 있고 `other`에 없거나 내용이 다른 `base`의 **번호 절**(`## n.`)만 돌려준다(base 순서). 부록 등 번호 없는 절은 비교하지 않는다.
 */
export function changedSectionKeys(base: string, other: string): string[] {
	const a = splitMdSections(base).sections;
	const b = new Map(
		splitMdSections(other).sections.map((s) => [s.key, norm(`${s.title}\n${s.text}`)])
	);
	return a
		.filter((s) => s.n !== null && b.get(s.key) !== norm(`${s.title}\n${s.text}`))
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
