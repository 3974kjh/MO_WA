/**
 * IP-1 `/principles` 본문 모양 잡기(서버 전용, 읽기 경로). **렌더하지 않는다**.
 * 루트의 **직계 자식** 중 `<h2>`(평문 대체는 `## `로 시작하는 `<p>`)를 경계로 묶는다. HTML 파서로 한 번 파싱한다
 * (review M-1: 정규식 분할 없음 — 속성값 안의 `<h2>`·`<blockquote>` 글자는 파서에게 속성 문자열일 뿐이라 경계가 될 수 없다).
 *
 * - 렌더 결과·렌더 캐시(서식 있음): cacheSlices.ts `sanitizedTopLevelSlices`로 **최상위 자식 범위만** 골라 조각을 만든다.
 *   이미 살균된 렌더러 출력의 연속 구간을 그대로 직렬화할 뿐(ReportView가 캐시를 통째로 보일 때와 같은 신뢰 모델)이라
 *   두 번째 sanitize를 하지 않는다 — 하면 applyRich가 살균 뒤에 붙인 표·kpi·tranche·flow·배지·체크리스트 서식이 벗겨진다(review M-2).
 * - 평문 대체(fallback 'plain-text', `<p>`·`<br>`·`<a>`뿐이고 리치 클래스 없음): 제목 줄이 문단 안에 있어 문단을 나눠야 하므로
 *   노드를 새로 묶고 sanitizeFragment를 다시 거친다(잃을 서식이 없다).
 * 절 래퍼·제목은 화면 컴포넌트가 글자로 그린다. 본문 글자(이모지·기호 포함)는 바꾸지 않는다(review L-1).
 */
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import type { Element, ElementContent, Root, RootContent } from 'hast';
import type { RenderedReport } from '$lib/markdown/types';
import { sanitizedTopLevelSlices } from '$lib/server/markdown/cacheSlices';
import { sanitizeFragment } from '$lib/server/markdown/render';
import {
	SPLIT_B_PRE_KEY,
	SPLIT_B_PRE_TITLE,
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

/** 평문 대체 전용: 새로 묶은 노드 → 재살균 */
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

/** 묶인 본문 한 덩어리: 조각 만들기 + (부록용) 하위 제목 앞까지 자르기 */
type Part = {
	title: string;
	/** 절 키를 제목 대신 정할 때(B 머리말 절 = SPLIT_B_PRE_KEY, F3-4 Info-1) */
	key?: string;
	body(): HtmlChunk;
	/** 제목이 prefix로 시작하는 첫 하위 제목(h3) **앞까지** (없으면 전체) */
	bodyBeforeSub(prefix: string): HtmlChunk;
};
type Grouped = { pre: HtmlChunk | null; parts: Part[] };

const chunkOf = (a: HtmlChunk['a']): HtmlChunk => ({ a, b: EMPTY, hasSplit: false });

/** 렌더 결과·캐시 한 덩어리(a 또는 b): 최상위 자식 범위만 고른다(재살균 없음, M-2). idPrefix: 부록 h3 id 접두(Info-9) */
function groupRenderedHtml(html: RenderedReport['a'], idPrefix?: string): Grouped {
	const sl = sanitizedTopLevelSlices(html);
	const kids = sl.children;
	const blank = (i: number) => kids[i].tag === null && kids[i].text.trim() === '';
	const range = (from: number, to: number) => {
		let a = from;
		let b = to;
		while (a < b && blank(a)) a++;
		while (b > a && blank(b - 1)) b--;
		return chunkOf(sl.slice(a, b, idPrefix === undefined ? undefined : { idPrefix }));
	};
	const heads: number[] = [];
	kids.forEach((k, i) => k.tag === 'h2' && heads.push(i));
	const firstHead = heads[0] ?? kids.length;
	const parts = heads.map((h, j): Part => {
		const end = heads[j + 1] ?? kids.length;
		return {
			title: kids[h].text.trim(),
			body: () => range(h + 1, end),
			bodyBeforeSub(prefix) {
				let cut = end;
				for (let i = h + 1; i < end; i++) {
					if (kids[i].tag === 'h3' && kids[i].text.trim().startsWith(prefix)) {
						cut = i;
						break;
					}
				}
				return range(h + 1, cut);
			}
		};
	});
	let hasPre = false;
	for (let i = 0; i < firstHead; i++) if (kids[i].text.trim() !== '') hasPre = true;
	return { pre: hasPre ? range(0, firstHead) : null, parts };
}

/** B 머리말 절 제목(doc.ts에서 정의 — 원문 '바뀜' 비교와 같은 키를 쓴다, 후속 3 리뷰 Info-2) */
export { SPLIT_B_PRE_TITLE };

/**
 * 렌더 결과·캐시: A/B 분리(hasSplit, render.ts splitParts)면 a 뒤에 b를 이어 절로 나눈다(Info-8 — 예전엔 a만 써서 B가 사라짐).
 * `## A-…`/`## B-…`형은 b가 h2로 시작해 그대로 절이 되고, `# A. 요약`/`# B. 상세 근거`형에서 b의 첫 h2 앞 글은 SPLIT_B_PRE_TITLE 절로.
 * 렌더러가 한 문서의 a·b에 같은 used 집합으로 id를 매기므로 a·b 사이 id 충돌은 없다.
 */
function groupRendered(report: RenderedReport, idPrefix?: string): Grouped {
	const ga = groupRenderedHtml(report.a, idPrefix);
	if (!report.hasSplit) return ga;
	const gb = groupRenderedHtml(report.b, idPrefix);
	const bPre: Part[] = gb.pre
		? [
				{
					title: SPLIT_B_PRE_TITLE,
					key: SPLIT_B_PRE_KEY,
					body: () => gb.pre!,
					bodyBeforeSub: () => gb.pre!
				}
			]
		: [];
	return { pre: ga.pre, parts: [...ga.parts, ...bPre, ...gb.parts] };
}

/** 평문 대체: `<p>## 제목<br>…</p>`를 나눠 다시 묶고 재살균 */
function groupPlain(report: RenderedReport): Grouped {
	let children = fromHtml(String(report.a), { fragment: true }).children;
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
	const { pre, groups } = group(children, true, 2);
	return {
		pre: pre.every((n) => textOf(n).trim() === '') ? null : chunk(pre),
		parts: groups.map((g) => ({
			title: g.title,
			body: () => chunk(g.nodes),
			bodyBeforeSub(prefix) {
				const cut = g.nodes.findIndex((n) => headingOf(n, true, 3)?.title.startsWith(prefix));
				return chunk(cut < 0 ? g.nodes : g.nodes.slice(0, cut));
			}
		}))
	};
}

const grouped = (report: RenderedReport, idPrefix?: string) =>
	report.fallback === 'plain-text' ? groupPlain(report) : groupRendered(report, idPrefix);
const isProfileTitle = (title: string) =>
	sectionKey(title).n === null && stripEmoji(title).trim() === PROFILE_SECTION_TITLE;

/**
 * 렌더 결과를 절로 나눈다(A/B 분리면 a+b, Info-8).
 * opts.changed: 지난 판 보기에서 현행과 다른 절 키(sectionKey) 목록.
 */
export function shapePrinciplesDoc(
	report: RenderedReport,
	opts: { changed?: readonly string[] } = {}
): PrincipleDocView {
	const plain = report.fallback === 'plain-text';
	const { pre, parts } = grouped(report);
	const changed = new Set(opts.changed ?? []);
	const used = new Set<string>();
	const sections: PrincipleSectionView[] = parts.map((g, i) => {
		const { n, key: titleKey } = sectionKey(g.title);
		const key = g.key ?? titleKey;
		const isProfile = isProfileTitle(g.title);
		let id = n !== null ? `sec-${n}` : isProfile ? 'appendix-profile' : `part-${i + 1}`;
		if (used.has(id)) id = `part-${i + 1}`;
		used.add(id);
		return {
			id,
			kind: n !== null ? 'sec' : isProfile ? 'appendix' : 'other',
			n,
			title: titleWithoutNumber(g.title),
			short: shortTitle(g.title),
			body: g.body(),
			changed: changed.has(key)
		};
	});
	return {
		memo: pre ? { body: pre, date: null, lines: 0 } : null,
		sections,
		plain,
		truncated: report.truncated === true
	};
}

/**
 * 부록용(Q-P1): 출처 판의 렌더 결과에서 투자 성향 분석 절**만** 꺼낸다 — 한 번 파싱, 그 절만 조각으로
 * (다른 절은 조각으로 만들지 않음, review Info-1 CPU). 매매일지 템플릿(하위 제목부터 그 절 끝까지)은 뺀다.
 * 조각 안 id는 APPENDIX_ID_PREFIX를 붙인다(현행 본문과 h3 id 중복 방지, Info-9).
 */
export const APPENDIX_ID_PREFIX = 'apx-';

export function profileAppendix(
	report: RenderedReport
): { section: PrincipleSectionView; plain: boolean } | null {
	const plain = report.fallback === 'plain-text';
	// 다른 판에서 오는 부록: 조각 안 id(h3 `h-…`)에 접두사를 붙여 현행 본문 id와 겹치지 않게(Info-9)
	const g = grouped(report, APPENDIX_ID_PREFIX).parts.find((x) => isProfileTitle(x.title));
	if (!g) return null;
	return {
		plain,
		section: {
			id: 'appendix-profile',
			kind: 'appendix',
			n: null,
			title: titleWithoutNumber(g.title),
			short: shortTitle(g.title),
			body: g.bodyBeforeSub(PROFILE_EXCLUDE_SUBTITLE),
			changed: false
		}
	};
}
