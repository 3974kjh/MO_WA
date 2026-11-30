/**
 * IP-1 `/principles` 본문 모양 잡기(서버 전용, 읽기 경로). **렌더하지 않는다**: 저장된 렌더 캐시(또는 평문 대체)의
 * sanitize된 HTML을 **최상위** `<h2>`(평문 대체는 `<p>## `) 경계에서만 잘라 절 조각으로 나눈다.
 * 조각마다 sanitizeFragment를 다시 거친다(브랜드는 sanitize 결과로만). 새 태그·속성을 HTML에 넣지 않는다(절 래퍼·제목은 화면 컴포넌트가 글자로 그림). 자른 조각은 원래 HTML의 연속 구간이라
 * 균형이 깨지지 않는다(중첩 안의 h2는 자르지 않음). 이모지는 글자만 지운다.
 */
import type { RenderedReport } from '$lib/markdown/types';
import { sanitizeFragment } from '$lib/server/markdown/render';
import {
	PROFILE_EXCLUDE_SUBTITLE,
	PROFILE_SECTION_TITLE,
	sectionKey,
	shortTitle,
	stripEmoji,
	titleWithoutNumber
} from '$lib/principles/doc';
import type { HtmlChunk, PrincipleDocView, PrincipleSectionView } from '$lib/principles/types';

const CONTAINER =
	/<(\/?)(blockquote|details|div|ul|ol|li|table|thead|tbody|tr|td|th|section|aside|figure|nav|dl|pre)\b[^>]*>/gi;
const EMOJI_RE = /\p{Extended_Pictographic}\uFE0F?/gu;

function decode(s: string): string {
	return s
		.replace(/<[^>]*>/g, '')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#0*39;/g, "'")
		.replace(/&amp;/g, '&');
}

/** pos 위치의 컨테이너 깊이(0 = 최상위) */
function depthAt(html: string, pos: number): number {
	let d = 0;
	CONTAINER.lastIndex = 0;
	for (let m = CONTAINER.exec(html); m && m.index < pos; m = CONTAINER.exec(html)) {
		d += m[1] ? -1 : 1;
	}
	return Math.max(0, d);
}

type Cut = { start: number; end: number; title: string };

/** 최상위 제목 위치. cache: `<h2 …>…</h2>`, plain: `<p>## …` (제목 뒤 같은 문단 나머지는 새 `<p>`로 이어짐) */
function headingCuts(html: string, plain: boolean, level: 2 | 3): Cut[] {
	const cuts: Cut[] = [];
	const re = plain
		? new RegExp(`<p>${'#'.repeat(level)} (?!#)([^<]*)(<br>\\n?)?`, 'g')
		: new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)</h${level}>\\n?`, 'g');
	for (let m = re.exec(html); m; m = re.exec(html)) {
		if (depthAt(html, m.index) !== 0) continue;
		cuts.push({ start: m.index, end: m.index + m[0].length, title: decode(m[1]).trim() });
	}
	return cuts;
}

const EMPTY = sanitizeFragment('');
/**
 * 조각도 브랜드 규칙(brand.spec)대로 sanitize를 한 번 더 거쳐 SanitizedHtml이 된다(캐스트 없음).
 * 입력이 이미 sanitize된 캐시의 연속 구간이라 결과는 같다(테스트로 확인). 단 스키마가 id를 받지 않아 h3 앵커 id는 빠진다
 * (이 화면의 앵커는 절 래퍼 sec-n이 맡음). 비용은 조각 크기만큼(원칙 본문 ~7KB).
 */
function chunk(html: string): HtmlChunk {
	return { a: sanitizeFragment(html.replace(EMOJI_RE, '')), b: EMPTY, hasSplit: false };
}

const isBlank = (html: string) => decode(html).trim() === '';

function sectionBody(html: string, cut: Cut, endAt: number, plain: boolean): string {
	const rest = html.slice(cut.end, endAt);
	// 평문 대체에서 제목 줄과 같은 문단에 이어진 글은 새 문단으로 연다(원래 <p>의 나머지)
	if (plain && /<br>\n?$/.test(html.slice(cut.start, cut.end))) return `<p>${rest}`;
	if (plain && !/<br>\n?$/.test(html.slice(cut.start, cut.end))) {
		// `<p>## 제목</p>` → 남은 `</p>` 한 개를 지운다
		return rest.replace(/^<\/p>\n?/, '');
	}
	return rest;
}

/**
 * 렌더 결과(a만; principles는 hasSplit=false)를 절로 나눈다.
 * opts.changed: 지난 판 보기에서 현행과 다른 절 키(sectionKey) 목록.
 */
export function shapePrinciplesDoc(
	report: RenderedReport,
	opts: { changed?: readonly string[] } = {}
): PrincipleDocView {
	const plain = report.fallback === 'plain-text';
	let html: string = report.a;
	if (plain) html = html.replace(/^<p># (?!#)[^<]*<\/p>\n?/, ''); // 평문 대체의 문서 제목 줄(# …)은 머리가 맡는다
	const cuts = headingCuts(html, plain, 2);
	const changed = new Set(opts.changed ?? []);
	const preEnd = cuts[0]?.start ?? html.length;
	const pre = html.slice(0, preEnd);
	const used = new Set<string>();
	const sections: PrincipleSectionView[] = cuts.map((cut, i) => {
		const { n, key } = sectionKey(cut.title);
		const isProfile = n === null && stripEmoji(cut.title).trim() === PROFILE_SECTION_TITLE;
		let id = n !== null ? `sec-${n}` : isProfile ? 'appendix-profile' : `part-${i + 1}`;
		if (used.has(id)) id = `part-${i + 1}`;
		used.add(id);
		return {
			id,
			kind: n !== null ? 'sec' : isProfile ? 'appendix' : 'other',
			n,
			title: titleWithoutNumber(cut.title),
			short: shortTitle(cut.title),
			body: chunk(sectionBody(html, cut, cuts[i + 1]?.start ?? html.length, plain)),
			changed: changed.has(key)
		};
	});
	return {
		memo: isBlank(pre) ? null : { body: chunk(pre), date: null, lines: 0 },
		sections,
		plain,
		truncated: report.truncated === true
	};
}

/** 부록용: 투자 성향 분석 절에서 매매일지 템플릿(하위 제목부터 그 절 끝까지)을 뺀다 */
export function profileAppendix(doc: PrincipleDocView): PrincipleSectionView | null {
	const sec = doc.sections.find((s) => s.kind === 'appendix');
	if (!sec) return null;
	const html: string = sec.body.a;
	const cut = headingCuts(html, doc.plain, 3).find((c) =>
		c.title.startsWith(PROFILE_EXCLUDE_SUBTITLE)
	);
	return { ...sec, changed: false, body: cut ? chunk(html.slice(0, cut.start)) : sec.body };
}
