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
import { isTooLarge } from '$lib/server/markdown/render';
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
/**
 * 블록만 보는 파서(후속 4 L-4: 페이지 로드 CPU). 분리 판정에 필요한 것은 블록 구조(H1·컨테이너 깊이)와 **최상위 H1의 글자**뿐이라
 * 모든 문단·표 칸의 인라인(링크·강조·괄호) 파싱을 건너뛴다 — 링크 199KB 문서에서 ~45ms → ~1ms. H1 글자는 그 H1만
 * 같은 설정의 parser.parseInline으로(블록 단계가 모은 참조 링크 정의 env를 넘겨) 전체 파싱과 같은 토큰을 얻는다.
 * core 규칙 중 'inline' 뒤 단계(linkify·replacements·smartquotes·text_join)는 인라인 자식을 다루므로 같이 끈다.
 */
const blockParser = createParser();
blockParser.core.ruler.disable(['inline', 'linkify', 'replacements', 'smartquotes', 'text_join']);
type ParseEnv = Record<string, unknown>;
/** 시험용(mdParts.spec 드리프트 시험): 판정에 쓰는 것과 같은 (블록) 파서의 토큰 */
export const mdPartsTokens = (md: string): Token[] => blockParser.parse(md, {});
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

/** 블록 파서가 남긴 heading의 inline 토큰(자식 없음, content = 원문 글자) → 전체 파싱과 같은 인라인 토큰의 보이는 글자 */
function headingText(t: Token | undefined, env: ParseEnv): string {
	if (!t || t.type !== 'inline') return '';
	return inlineText(parser.parseInline(t.content, env)[0]);
}

/**
 * 최상위 H1이 될 수 있는 줄(ATX `# ` 또는 setext `===` 밑줄, 들여쓰기 3칸까지)이 두 개 이상인가 — A·B 둘 다 있어야
 * 분리이므로 이것이 없으면 파서를 돌리지 않는다(tip4 리뷰 L-4: 페이지 로드 CPU)
 */
const H1_LINE = /^ {0,3}(?:#(?:[ \t]|$)|=+[ \t]*$)/gm;
const mayHaveTwoH1 = (md: string) => {
	H1_LINE.lastIndex = 0;
	return H1_LINE.test(md) && H1_LINE.test(md);
};

/**
 * A/B 분리 문서면 B 부분을 처음 여는 최상위 H1의 줄 범위, 아니면 null.
 * 렌더러가 원문을 그리지 않는 경우(크기 상한 초과 — renderReport 폴백)와 파서 예외는 분리 없음(null, 리뷰 Info-2).
 */
export function bHeadOf(md: string): MdBHead | null {
	if (typeof md !== 'string' || isTooLarge(md) || !mayHaveTwoH1(md)) return null;
	try {
		const env: ParseEnv = {};
		return scan(blockParser.parse(md, env), env);
	} catch {
		return null;
	}
}

/**
 * 리치 블록(flow·kpi·tranche)은 깊이로 치지 않는다: 렌더러 rich.ts applyRich가 블록을 그리면(buildBlock) 첫 목록만
 * 그림으로 바꾸고 나머지 자식은 그 자리(부모 수준)에 두며, 못 그리면(unwrap) 자식 전체를 부모 수준으로 푼다.
 * 닫히지 않은 블록은 render.ts markUnclosed가 처음부터 블록으로 만들지 않는다. 어느 경우든 블록 안 H1 표식은 블록이
 * 놓인 수준으로 올라온다(리뷰 Nit-2: 닫힌 kpi 안 H1). 그 판정을 렌더러와 비교하는 것은 mdParts.spec의 드리프트 시험
 */
function scan(tokens: Token[], env: ParseEnv): MdBHead | null {
	const stack: boolean[] = [];
	let depth = 0;
	let seenA = false;
	let firstB: MdBHead | null = null;
	tokens.forEach((t, i) => {
		if (t.type === 'heading_open' || t.type === 'paragraph_open') {
			if (t.type === 'heading_open' && t.tag === 'h1' && depth === 0 && t.map) {
				const p = h1Part(headingText(tokens[i + 1], env));
				if (p === 'A') seenA = true;
				else if (p === 'B' && !firstB) firstB = { start: t.map[0], end: t.map[1] };
			}
			return;
		}
		if (t.type === 'heading_close' || t.type === 'paragraph_close') return;
		if (t.nesting === 1) {
			const counts = !RICH.has(t.type);
			stack.push(counts);
			if (counts) depth++;
		} else if (t.nesting === -1) {
			if (stack.pop()) depth--;
		}
	});
	return seenA && firstB ? firstB : null;
}

/** 판(버전) id별 결과 메모 — 원문은 판마다 바뀌지 않는다. 최근 BHEAD_MEMO_MAX개만(오래된 것부터 버림) */
export const BHEAD_MEMO_MAX = 64;
const memo = new Map<string, { sig: string; v: MdBHead | null }>();
/** 원문 서명(길이 + FNV-1a 32비트). 같은 id에 다른 원문이 오면(시험 픽스처 등) 기억을 쓰지 않는다 */
function sigOf(md: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < md.length; i++) h = Math.imul(h ^ md.charCodeAt(i), 0x01000193);
	return `${md.length}:${(h >>> 0).toString(36)}`;
}
/**
 * bHeadOf를 판 id로 기억해 둔다(tip4 리뷰 L-4). 같은 판은 다음 로드부터 다시 파싱하지 않는다 — 비교하는 두 판 중
 * 현행처럼 여러 로드에 걸쳐 쓰이는 판은 한 번만 파싱한다.
 */
export function bHeadOfVersion(id: string, md: string): MdBHead | null {
	const sig = sigOf(md);
	const hit = memo.get(id);
	if (hit && hit.sig === sig) {
		memo.delete(id); // 최근 사용으로 올림
		memo.set(id, hit);
		return hit.v;
	}
	const v = bHeadOf(md);
	memo.delete(id);
	memo.set(id, { sig, v });
	while (memo.size > BHEAD_MEMO_MAX) memo.delete(memo.keys().next().value!);
	return v;
}
/** 시험용: 메모 크기·비우기 */
export const bHeadMemoSize = () => memo.size;
export const clearBHeadMemo = () => memo.clear();
