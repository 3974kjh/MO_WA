/**
 * IP-1 `/principles` 본문 모양 잡기(서버 전용, 읽기 경로). **렌더하지 않는다**.
 * 저장된 렌더 캐시(또는 평문 대체)의 sanitize된 HTML을 HTML 파서(hast-util-from-html, parse5)로 **한 번** 파싱하고,
 * 루트의 **직계 자식** 중 `<h2>`(평문 대체는 `## `로 시작하는 `<p>`)를 경계로 묶는다(review M-1: 정규식 분할 제거 —
 * 속성값 안의 `<h2>`·`<blockquote>` 같은 글자는 파서에게 그냥 속성 문자열이라 경계가 될 수 없다).
 * 묶음마다 toHtml → sanitizeFragment를 다시 거친다(브랜드는 sanitize 결과로만, 캐스트 없음). 새 태그·속성을 넣지 않는다
 * (절 래퍼·제목은 화면 컴포넌트가 글자로 그림). 본문 글자(이모지·기호 포함)는 바꾸지 않는다(review L-1).
 */
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import type { Element, ElementContent, Root, RootContent } from 'hast';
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

const EMPTY = sanitizeFragment('');

function textOf(n: RootContent | ElementContent): string {
	if (n.type === 'text') return n.value;
	if (n.type === 'element') return n.children.map(textOf).join('');
	return '';
}

const isEl = (n: RootContent, tag: string): n is Element =>
	n.type === 'element' && n.tagName === tag;
const isBlankNode = (n: RootContent) =>
	n.type === 'comment' || (n.type === 'text' && n.value.trim() === '');

/**
 * 직계 자식 n이 절 제목이면 { title, rest }. rest = 평문 대체에서 제목 줄 뒤 같은 문단에 이어진 내용(새 <p>로).
 * level 2 = 절, 3 = 하위 제목(부록의 매매일지 템플릿 자르기용).
 */
function headingOf(
	n: RootContent,
	plain: boolean,
	level: 2 | 3
): { title: string; rest: Element | null } | null {
	if (!plain) return isEl(n, `h${level}`) ? { title: textOf(n).trim(), rest: null } : null;
	if (!isEl(n, 'p')) return null;
	const first = n.children[0];
	const mark = '#'.repeat(level) + ' ';
	if (
		!first ||
		first.type !== 'text' ||
		!first.value.startsWith(mark) ||
		first.value.startsWith(mark.trimEnd() + '#')
	)
		return null;
	// 평문 대체: <p>## 제목<br>나머지…</p> → 제목 = 첫 <br> 앞까지의 글자
	const brAt = n.children.findIndex((c) => isEl(c as RootContent, 'br'));
	const head = brAt < 0 ? n.children : n.children.slice(0, brAt);
	const title = head.map(textOf).join('').slice(mark.length).trim();
	const tail = brAt < 0 ? [] : n.children.slice(brAt + 1);
	const rest: Element | null = tail.some((c) => textOf(c).trim() !== '' || c.type === 'element')
		? { type: 'element', tagName: 'p', properties: {}, children: tail }
		: null;
	return { title, rest };
}

function chunk(nodes: RootContent[]): HtmlChunk {
	// 경계의 공백 글자만 떼어 낸다(내용 아님)
	let a = 0;
	let b = nodes.length;
	while (a < b && isBlankNode(nodes[a])) a++;
	while (b > a && isBlankNode(nodes[b - 1])) b--;
	const root: Root = { type: 'root', children: nodes.slice(a, b) };
	return { a: sanitizeFragment(toHtml(root)), b: EMPTY, hasSplit: false };
}

type Group = { title: string; nodes: RootContent[] };

/** 직계 자식을 제목 기준으로 묶는다. pre = 첫 제목 앞 */
function group(
	children: RootContent[],
	plain: boolean,
	level: 2 | 3
): { pre: RootContent[]; groups: Group[] } {
	const pre: RootContent[] = [];
	const groups: Group[] = [];
	for (const n of children) {
		const h = headingOf(n, plain, level);
		if (h) {
			groups.push({ title: h.title, nodes: h.rest ? [h.rest] : [] });
		} else if (groups.length) groups[groups.length - 1].nodes.push(n);
		else pre.push(n);
	}
	return { pre, groups };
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
	const root = fromHtml(String(report.a), { fragment: true });
	let children = root.children;
	if (plain) {
		// 평문 대체의 문서 제목 줄(`# …`)은 머리가 맡는다
		const i = children.findIndex((n) => !isBlankNode(n));
		const f = children[i];
		if (
			f &&
			isEl(f, 'p') &&
			/^# (?!#)/.test(textOf(f)) &&
			!f.children.some((c) => isEl(c as RootContent, 'br'))
		)
			children = children.filter((_, j) => j !== i);
	}
	const { pre, groups } = group(children, plain, 2);
	const changed = new Set(opts.changed ?? []);
	const used = new Set<string>();
	const sections: PrincipleSectionView[] = groups.map((g, i) => {
		const { n, key } = sectionKey(stripEmoji(g.title));
		const isProfile = n === null && stripEmoji(g.title).trim() === PROFILE_SECTION_TITLE;
		let id = n !== null ? `sec-${n}` : isProfile ? 'appendix-profile' : `part-${i + 1}`;
		if (used.has(id)) id = `part-${i + 1}`;
		used.add(id);
		return {
			id,
			kind: n !== null ? 'sec' : isProfile ? 'appendix' : 'other',
			n,
			title: titleWithoutNumber(g.title),
			short: shortTitle(g.title),
			body: chunk(g.nodes),
			changed: changed.has(key)
		};
	});
	return {
		memo:
			pre.every(isBlankNode) || pre.every((n) => textOf(n).trim() === '')
				? null
				: { body: chunk(pre), date: null, lines: 0 },
		sections,
		plain,
		truncated: report.truncated === true
	};
}

/**
 * 부록용(Q-P1): 출처 판의 렌더 결과에서 투자 성향 분석 절**만** 꺼낸다 — 한 번 파싱, 그 절만 재sanitize
 * (다른 절은 조각으로 만들지 않음, review Info-1 CPU). 매매일지 템플릿(하위 제목부터 그 절 끝까지)은 뺀다.
 */
export function profileAppendix(
	report: RenderedReport
): { section: PrincipleSectionView; plain: boolean } | null {
	const plain = report.fallback === 'plain-text';
	const { groups } = group(fromHtml(String(report.a), { fragment: true }).children, plain, 2);
	const g = groups.find(
		(x) =>
			sectionKey(stripEmoji(x.title)).n === null &&
			stripEmoji(x.title).trim() === PROFILE_SECTION_TITLE
	);
	if (!g) return null;
	const cut = g.nodes.findIndex((n) =>
		headingOf(n, plain, 3)?.title.startsWith(PROFILE_EXCLUDE_SUBTITLE)
	);
	return {
		plain,
		section: {
			id: 'appendix-profile',
			kind: 'appendix',
			n: null,
			title: titleWithoutNumber(g.title),
			short: shortTitle(g.title),
			body: chunk(cut < 0 ? g.nodes : g.nodes.slice(0, cut)),
			changed: false
		}
	};
}
