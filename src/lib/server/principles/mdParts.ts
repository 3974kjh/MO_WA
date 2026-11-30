/**
 * 원문에서 A/B 분리의 B H1 위치 찾기(서버 전용) — 렌더러(render.ts splitParts)와 같은 판정을 같은 마크다운 토큰으로.
 * 렌더러는 최상위 H1 중 글자가 `A.`/`A)`·`B.`/`B)`로 시작하는 것(h1Part)이 A·B 둘 다 있을 때 나눈다.
 * 줄 정규식으로는 앞 공백·setext(`B. x\n===`)·강조(`# **B.**`)·탭 같은 형태를 렌더러와 다르게 보므로(F3-4 Nit-2)
 * 같은 설정의 markdown-it으로 토큰을 만들고 heading 글자로 판정한다. render.ts는 바꾸지 않는다 —
 * 블록 규칙(컨테이너 이름·검사)이 렌더러와 어긋나면 mdParts.spec.ts가 renderReport().hasSplit과 비교해 잡는다.
 */
import MarkdownIt, { type PluginWithParams } from 'markdown-it';
import containerPlugin from 'markdown-it-container';
import type Token from 'markdown-it/lib/token.mjs';
import type { MdBHead } from '$lib/principles/doc';
import { RICH_CONTAINERS } from '$lib/server/markdown/richClasses';

// render.ts와 같은 이유(CJS 타입 어긋남)로 같은 캐스트
const container = containerPlugin as unknown as PluginWithParams;

function createParser(): MarkdownIt {
	const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
	md.use(container, 'callout', {
		validate: (params: string) => /^callout(\s+(warn|err|info))?\s*$/.test(params.trim())
	});
	for (const name of RICH_CONTAINERS)
		md.use(container, name, {
			validate: (params: string) => new RegExp(`^${name}(\\s|$)`).test(params.trim())
		});
	md.use(container, 'details', {
		validate: (params: string) => /^details(\s|$)/.test(params.trim())
	});
	return md;
}
const parser = createParser();
const RICH = new Set<string>(RICH_CONTAINERS.map((n) => `container_${n}_open`));

/** render.ts h1Part와 같은 규칙 */
const h1Part = (text: string) => /^([AB])\s*[.)]/.exec(text.trim())?.[1] ?? null;

/** 인라인 토큰의 보이는 글자(렌더 결과 hast toString과 같게: 글자·코드만, 이미지 alt 제외, 줄바꿈은 \n) */
function inlineText(t: Token | undefined): string {
	let out = '';
	for (const c of t?.children ?? []) {
		if (c.type === 'text' || c.type === 'code_inline') out += c.content;
		else if (c.type === 'softbreak' || c.type === 'hardbreak') out += '\n';
	}
	return out;
}

/**
 * 렌더러가 닫는 `:::`를 못 찾은 리치 블록은 블록으로 그리지 않고 안쪽을 최상위로 둔다(render.ts markUnclosed, M-1).
 * 플러그인은 닫는 줄을 찾으면 닫는 토큰 markup에 그 표식(`:::`…)을 담는다.
 */
const closedRich = (open: Token, close: Token | undefined) =>
	!!close && /^:{3,}$/.test(close.markup) && close.markup.length >= open.markup.length;

/** A/B 분리 문서면 B 부분을 처음 여는 최상위 H1의 줄 범위, 아니면 null */
export function bHeadOf(md: string): MdBHead | null {
	const tokens = parser.parse(md, {});
	// 열린 컨테이너·인용·목록 깊이(렌더러 기준 '최상위'인지). 닫히지 않은 리치 블록은 깊이로 치지 않는다
	const stack: boolean[] = [];
	const closeOf = new Map<number, Token>();
	{
		const open: number[] = [];
		tokens.forEach((t, i) => {
			if (t.nesting === 1 && t.type !== 'heading_open' && t.type !== 'paragraph_open') open.push(i);
			else if (t.nesting === -1 && t.type !== 'heading_close' && t.type !== 'paragraph_close') {
				const o = open.pop();
				if (o !== undefined) closeOf.set(o, t);
			}
		});
	}
	let depth = 0;
	let seenA = false;
	let firstB: MdBHead | null = null;
	tokens.forEach((t, i) => {
		if (t.type === 'heading_open' || t.type === 'paragraph_open') {
			if (t.type === 'heading_open' && t.tag === 'h1' && depth === 0 && t.map) {
				const p = h1Part(inlineText(tokens[i + 1]));
				if (p === 'A') seenA = true;
				else if (p === 'B' && !firstB) firstB = { start: t.map[0], end: t.map[1] };
			}
			return;
		}
		if (t.type === 'heading_close' || t.type === 'paragraph_close') return;
		if (t.nesting === 1) {
			const counts = !(RICH.has(t.type) && !closedRich(t, closeOf.get(i)));
			stack.push(counts);
			if (counts) depth++;
		} else if (t.nesting === -1) {
			if (stack.pop()) depth--;
		}
	});
	return seenA && firstB ? firstB : null;
}
