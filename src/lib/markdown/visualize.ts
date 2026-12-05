/**
 * 상세 본문 시각화(브라우저 전용, t478).
 *
 * 서버 renderReport()가 sanitize한 본문 DOM을 **화면에서만** 도형·흐름 블록으로 다시 배치한다.
 * - 서버 렌더러·렌더 캐시·RENDERER_VERSION은 그대로다(SSR CPU 0, 기존 리포트에도 바로 적용, DB 백필 없음).
 * - 새로 만드는 요소·class는 고정 값이고, 본문 글자는 원래(이미 sanitize된) 노드를 옮기거나 textContent로만 넣는다.
 *   innerHTML·outerHTML·insertAdjacentHTML을 쓰지 않는다(테스트로 검사).
 * - 패턴이 확실할 때만 바꾸고, 조금이라도 어긋나면 원래 글자를 그대로 둔다(오탐 시 평문).
 * - 본문 최상위 블록만 본다(이미 그림인 R-FMT-14 블록·표·코드 안은 건드리지 않는다).
 *
 * 패턴(작성 규약은 BODY_MD_DESCRIPTION에도 적는다)
 * 1) 비교: `**좋은 신호**` + 목록, `**나쁜 신호**` + 목록(장점/단점·호재/악재·강점/약점 …) → 2열 비교
 * 2) 단계: `**① …**` 문단(+목록)이 2번 이상 이어짐, 또는 모든 항목이 굵은 글자로 시작하는 번호 목록 → 세로 단계 흐름
 * 3) 타임라인: 모든 항목이 날짜(`11/24`, `2026-12-04`, `12월 3일`, `美 11/24:`)로 시작하는 목록
 * 4) 카드: 모든 항목이 `**라벨**`로 시작하는 목록 → 카드(값이 짧은 숫자면 지표 카드)
 * 5) 흐름 마디: `A → B → C`(화살표 2개 이상, 마디 60자 이하) 문단·목록 항목
 * 6) 요점: `**결론**: …`·`**핵심**: …` 문단 → 요점 카드
 * 7) `:::flow` 블록(서버가 그린 figure.flow) → 분기 마름모가 있는 흐름도(SVG)
 *
 * 2)·5)·7)의 흐름은 $lib/diagram(diagram-design 흐름도 규칙을 옮긴 SVG 엔진)으로 그린다(t479).
 * 마디 글이 글자뿐일 때만 그림으로 바꾸고, 링크·용어 풀이·이미지가 섞이면 원래 HTML 흐름 블록(vz-chain·vz-steps)을 쓴다
 * (그림 글은 글자로만 들어가 링크·풀이를 잃기 때문).
 */
import { describeFlow, layoutChain, layoutFlow, type FlowItem } from '$lib/diagram/layout';
import { mountDiagram } from '$lib/diagram/svg';

export const VZ_LIMITS = Object.freeze({
	/** 흐름 마디 최대 글자 수(라벨·꼬리 문장 제외) */
	chainSeg: 60,
	/** 흐름 마디 최대 개수 */
	chainNodes: 8,
	/** 흐름 앞 라벨(`코스피:`) 최대 글자 수 */
	chainLabel: 24,
	/** 카드·타임라인·단계로 바꿀 목록 항목 수 상한 */
	listItems: 16,
	/** 지표 카드로 볼 값 최대 글자 수 */
	kpiValue: 28,
	/** 이 평균 글자 수를 넘는 카드 목록은 한 줄에 하나 */
	wideCardAvg: 110,
	/** 흐름도(SVG)로 그릴 단계 수 상한(넘으면 HTML 단계 블록) */
	diagramSteps: 8,
	/** 흐름도 단계 제목·설명 최대 글자 수(넘으면 HTML 단계 블록) */
	diagramTitle: 40,
	diagramSub: 120
});

const POS = /^(장점|강점|호재|기회|좋은|긍정|상승\s?요인|상방|낙관|찬성|bull|upside|pros?\b)/i;
const NEG =
	/^(단점|약점|악재|위험|리스크|나쁜|부정|하락\s?요인|하방|비관|반대|bear|downside|cons?\b)/i;
const STEP_MARK = /^\s*([①-⑳]|\d{1,2}\s?단계|\d{1,2}단|step\s?\d{1,2})[.):]?\s*/i;
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
const DATE_LEAD =
	/^\s*((?:[美韓中日英歐]\s?)?(?:\d{4}[.-]\d{1,2}[.-]\d{1,2}|\d{1,2}\/\d{1,2}(?:\s?[~–-]\s?\d{1,2}(?:\/\d{1,2})?)?|\d{1,2}월(?:\s?\d{1,2}일)?)(?:\s?\([^)]{1,8}\))?)\s*(?:[:：]\s*|\s+)/;
const KEY_LEAD =
	/^(결론|핵심|요점|요약|한\s?줄\s?요약|판단|시사점|포인트|체크포인트|가중\s?평균)(\s*\([^)]{1,10}\))?\s*$/;
const ARROW = '→';

type Block = Element;

function make<K extends keyof HTMLElementTagNameMap>(
	doc: Document,
	tag: K,
	cls: string,
	text?: string
): HTMLElementTagNameMap[K] {
	const e = doc.createElement(tag);
	e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
}

const isEl = (n: Node | null | undefined): n is Element => !!n && n.nodeType === 1;
const isText = (n: Node | null | undefined): n is Text => !!n && n.nodeType === 3;
const blank = (n: Node) => isText(n) && !n.data.trim();
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** 공백 텍스트를 뺀 자식 노드 */
function meaningful(e: Element): Node[] {
	return Array.from(e.childNodes).filter((n) => !blank(n));
}

/** 목록의 li 자식(li 말고 다른 요소가 있으면 null) */
function listItems(list: Element): HTMLLIElement[] | null {
	const kids = Array.from(list.children);
	if (!kids.length || kids.some((k) => k.tagName !== 'LI')) return null;
	return kids as HTMLLIElement[];
}

/** 블록 요소(목록·표·코드·그림)를 안에 가진 li는 카드·타임라인으로 바꾸지 않는다 */
function hasBlockChild(li: Element): boolean {
	return !!li.querySelector('ul,ol,table,pre,figure,div,blockquote,p');
}

/** `p > strong` 하나뿐인 문단, 또는 h4·h5 → 라벨 글자 */
function labelText(e: Element | null): string | null {
	if (!e) return null;
	if (e.tagName === 'H4' || e.tagName === 'H5') return norm(e.textContent ?? '');
	if (e.tagName !== 'P') return null;
	const kids = meaningful(e);
	if (kids.length !== 1 || !isEl(kids[0]) || kids[0].tagName !== 'STRONG') return null;
	return norm(kids[0].textContent ?? '');
}

/** li·p가 굵은 글자(`<strong>`)로 시작하면 그 요소 */
function leadStrong(e: Element): HTMLElement | null {
	const first = meaningful(e)[0];
	return isEl(first) && first.tagName === 'STRONG' ? (first as HTMLElement) : null;
}

/** 첫 텍스트 노드 앞쪽의 `:`·`：`와 공백을 지운다 */
function stripLeadColon(nodes: Node[]): void {
	for (const n of nodes) {
		if (isText(n)) {
			const t = n.data.replace(/^\s*[:：]?\s*/, '');
			n.data = t;
			if (t) return;
			continue;
		}
		return;
	}
}

function moveAll(from: Node[], to: Element): void {
	for (const n of from) to.appendChild(n);
}

function plainLen(nodes: Node[]): number {
	return norm(nodes.map((n) => n.textContent ?? '').join('')).length;
}

const plainText = (nodes: Node[]) => norm(nodes.map((n) => n.textContent ?? '').join(''));

/** 글자 꾸밈만 있는 인라인(굵게·기울임·코드·배지). 링크·용어 풀이·이미지·입력이 있으면 false */
const INLINE_OK = /^(STRONG|EM|B|I|CODE|SPAN|SUB|SUP|SMALL|MARK|DEL|S|BR)$/;
function textOnly(nodes: Node[]): boolean {
	return nodes.every((n) => {
		if (isText(n)) return true;
		if (!isEl(n)) return false;
		if (!INLINE_OK.test(n.tagName) || n.classList.contains('gloss')) return false;
		return (
			!n.querySelector('a,img,input,button,.gloss,[tabindex]') && textOnly(Array.from(n.childNodes))
		);
	});
}

/** 흐름도 칸(그림은 문서에 붙은 뒤 폭을 재서 그린다 — mounts에 쌓았다가 한꺼번에) */
type Mount = () => void;
function diagramHost(
	doc: Document,
	tag: 'div' | 'span',
	kind: string,
	caption: string | null
): HTMLElement {
	const fig = make(doc, tag, 'dg-fig');
	fig.setAttribute('data-vz', kind);
	if (caption) fig.appendChild(make(doc, 'span', 'dg-cap', caption));
	return fig;
}

// ── 1) 비교 ─────────────────────────────────────────────────────────────────────────

type Side = 'pos' | 'neg';
function sideOf(label: string | null): Side | null {
	if (!label) return null;
	const s = label.replace(/^[[(「『]/, '');
	if (POS.test(s)) return 'pos';
	if (NEG.test(s)) return 'neg';
	return null;
}
const isList = (e: Element | null): e is HTMLUListElement | HTMLOListElement =>
	!!e && (e.tagName === 'UL' || e.tagName === 'OL');

/** [라벨, 목록, 라벨, 목록]이고 두 라벨이 서로 반대편이면 비교 블록 */
function tryCompare(doc: Document, kids: Element[], i: number): number {
	const [l1, a, l2, b] = kids.slice(i, i + 4);
	if (!l1 || !isList(a) || !l2 || !isList(b)) return 0;
	const s1 = sideOf(labelText(l1));
	const s2 = sideOf(labelText(l2));
	if (!s1 || !s2 || s1 === s2) return 0;
	const box = make(doc, 'div', 'vz-cmp');
	box.setAttribute('data-vz', 'compare');
	for (const [label, list, side] of [
		[l1, a, s1],
		[l2, b, s2]
	] as const) {
		const col = make(doc, 'section', `vz-cmp-col ${side}`);
		const head = make(doc, 'div', 'vz-cmp-h');
		const glyph = make(doc, 'span', 'vz-cmp-g', side === 'pos' ? '+' : '−');
		glyph.setAttribute('aria-hidden', 'true');
		const name = make(doc, 'span', 'vz-cmp-t');
		moveAll(Array.from(label.childNodes), name);
		head.append(glyph, name);
		col.append(head, list);
		box.appendChild(col);
	}
	l1.replaceWith(box);
	l2.remove();
	return 4;
}

// ── 2) 단계 ─────────────────────────────────────────────────────────────────────────

function stepMarkOf(p: Element): string | null {
	if (p.tagName !== 'P') return null;
	const s = leadStrong(p);
	if (!s) return null;
	const m = STEP_MARK.exec(s.textContent ?? '');
	return m ? m[1] : null;
}

/** 표식 글자(①·1단계)를 굵은 글자 앞에서 지운다(번호는 동그라미가 대신 보인다) */
function stripStepMark(strong: HTMLElement): void {
	const t = strong.firstChild;
	if (isText(t)) t.data = t.data.replace(STEP_MARK, '');
}

function stepNumber(mark: string, fallback: number): string {
	const ci = CIRCLED.indexOf(mark);
	if (ci >= 0) return String(ci + 1);
	const d = /\d{1,2}/.exec(mark);
	return d ? String(Number(d[0])) : String(fallback);
}

/** `**① …**` 문단(+바로 뒤 목록 하나)이 2번 이상 이어지면 세로 단계 흐름 */
function tryStepParas(doc: Document, kids: Element[], i: number, mounts: Mount[]): number {
	const steps: { p: Element; mark: string; body: Element | null }[] = [];
	let j = i;
	while (j < kids.length && steps.length < VZ_LIMITS.listItems) {
		const mark = stepMarkOf(kids[j]);
		if (!mark) break;
		const next = kids[j + 1] ?? null;
		const body = isList(next) ? next : null;
		steps.push({ p: kids[j], mark, body });
		j += body ? 2 : 1;
	}
	if (steps.length < 2) return 0;
	const flow = steps.some((x) => x.body)
		? null
		: stepsAsFlow(
				steps.map((x, k) => {
					const strong = leadStrong(x.p)!;
					return {
						title: [strong],
						strip: true,
						rest: Array.from(x.p.childNodes).filter((n) => n !== strong),
						n: Number(stepNumber(x.mark, k + 1))
					};
				})
			);
	if (flow) {
		steps[0].p.replaceWith(flowFigure(doc, flow, null, 'flowchart', mounts));
		for (const x of steps.slice(1)) x.p.remove();
		return j - i;
	}
	const ol = make(doc, 'ol', 'vz-steps');
	ol.setAttribute('data-vz', 'steps');
	steps.forEach((s, k) => {
		const li = make(doc, 'li', 'vz-step');
		const n = make(doc, 'span', 'vz-step-n', stepNumber(s.mark, k + 1));
		n.setAttribute('aria-hidden', 'true');
		const b = make(doc, 'div', 'vz-step-b');
		const strong = leadStrong(s.p);
		if (strong) stripStepMark(strong);
		const t = make(doc, 'div', 'vz-step-t');
		moveAll(Array.from(s.p.childNodes), t);
		b.appendChild(t);
		if (s.body) b.appendChild(s.body);
		li.append(n, b);
		ol.appendChild(li);
	});
	steps[0].p.replaceWith(ol);
	for (const s of steps.slice(1)) s.p.remove();
	return j - i;
}

/** 단계(제목·설명 글자)가 모두 짧은 글자뿐이면 흐름도 FlowItem[], 아니면 null */
function stepsAsFlow(
	rows: { title: Node[]; rest: Node[]; n: number; strip?: boolean }[]
): FlowItem[] | null {
	if (rows.length > VZ_LIMITS.diagramSteps) return null;
	const out: FlowItem[] = [];
	for (const r of rows) {
		if (!textOnly(r.title) || !textOnly(r.rest)) return null;
		const raw = plainText(r.title);
		const title = (r.strip ? raw.replace(STEP_MARK, '') : raw).replace(/[:：]$/, '').trim();
		const sub = plainText(r.rest).replace(/^[:：]\s*/, '');
		if (!title || title.length > VZ_LIMITS.diagramTitle || sub.length > VZ_LIMITS.diagramSub)
			return null;
		out.push({ kind: 'step', title, sub: sub || undefined, n: r.n });
	}
	return out;
}

function flowFigure(
	doc: Document,
	items: FlowItem[],
	caption: string | null,
	kind: string,
	mounts: Mount[]
): HTMLElement {
	const fig = diagramHost(doc, 'div', kind, caption);
	const desc = `흐름도: ${describeFlow(items)}`;
	mounts.push(() =>
		mountDiagram(fig, (w) => layoutFlow(items, w), { title: caption ?? '흐름', desc })
	);
	return fig;
}

/**
 * 번호 목록이 '순서'라는 신호: 바로 앞 제목·라벨 문단(60자 이하)에 흐름·단계·순서·인과 … 낱말.
 * 그냥 나열(원인 4가지·규칙 목록)을 화살표 흐름도로 그리면 뜻이 틀어지므로, 신호가 없으면 번호 카드(HTML 단계 블록)로 둔다.
 */
const SEQ_WORD =
	/(흐름|단계|순서|절차|과정|인과|경로|프로세스|진행|연쇄|메커니즘|로드맵|플로우|시나리오)/;
function sequenceContext(e: Element): boolean {
	const prev = e.previousElementSibling;
	if (!prev || !/^(H2|H3|H4|H5|P)$/.test(prev.tagName)) return false;
	const t = norm(prev.textContent ?? '');
	return t.length <= 60 && SEQ_WORD.test(t);
}

/** 모든 항목이 굵은 글자로 시작하는 번호 목록 → 세로 단계 흐름(번호는 ol 순서) */
function tryStepList(doc: Document, ol: Element, mounts: Mount[]): boolean {
	if (ol.tagName !== 'OL') return false;
	const items = listItems(ol);
	if (!items || items.length < 2 || items.length > VZ_LIMITS.listItems) return false;
	if (!items.every((li) => leadStrong(li))) return false;
	const start = Number(ol.getAttribute('start') ?? '1') || 1;
	const flow = !sequenceContext(ol)
		? null
		: stepsAsFlow(
				items.map((li, k) => {
					const strong = leadStrong(li)!;
					return {
						title: [strong],
						rest: Array.from(li.childNodes).filter((x) => x !== strong),
						n: start + k
					};
				})
			);
	if (flow) {
		ol.replaceWith(flowFigure(doc, flow, null, 'flowchart', mounts));
		return true;
	}
	ol.classList.add('vz-steps');
	ol.setAttribute('data-vz', 'steps');
	items.forEach((li, k) => {
		const nodes = Array.from(li.childNodes);
		li.classList.add('vz-step');
		const n = make(doc, 'span', 'vz-step-n', String(start + k));
		n.setAttribute('aria-hidden', 'true');
		const b = make(doc, 'div', 'vz-step-b');
		const strong = leadStrong(li)!;
		const t = make(doc, 'div', 'vz-step-t');
		t.appendChild(strong);
		const rest = nodes.filter((x) => x !== strong);
		stripLeadColon(rest);
		b.appendChild(t);
		if (plainLen(rest)) {
			const d = make(doc, 'div', 'vz-step-d');
			moveAll(rest, d);
			b.appendChild(d);
		}
		li.replaceChildren(n, b);
	});
	return true;
}

// ── 3) 타임라인 ──────────────────────────────────────────────────────────────────────

function tryTimeline(doc: Document, ul: Element): boolean {
	if (ul.tagName !== 'UL') return false;
	const items = listItems(ul);
	if (!items || items.length < 2 || items.length > VZ_LIMITS.listItems) return false;
	const dates: string[] = [];
	for (const li of items) {
		if (hasBlockChild(li)) return false;
		const first = li.firstChild;
		if (!isText(first)) return false;
		const m = DATE_LEAD.exec(first.data);
		if (!m) return false;
		// 날짜 뒤에 본문이 있어야 한다
		if (!first.data.slice(m[0].length).trim() && !first.nextSibling) return false;
		dates.push(m[1]);
	}
	ul.classList.add('vz-tl');
	ul.setAttribute('data-vz', 'timeline');
	items.forEach((li, k) => {
		const first = li.firstChild as Text;
		const m = DATE_LEAD.exec(first.data)!;
		first.data = first.data.slice(m[0].length);
		const nodes = Array.from(li.childNodes);
		const d = make(doc, 'span', 'vz-tl-d', norm(dates[k]));
		const b = make(doc, 'span', 'vz-tl-b');
		moveAll(nodes, b);
		li.classList.add('vz-tl-i');
		li.replaceChildren(d, b);
	});
	return true;
}

// ── 4) 카드 ─────────────────────────────────────────────────────────────────────────

function tryCards(doc: Document, ul: Element): boolean {
	if (ul.tagName !== 'UL') return false;
	const items = listItems(ul);
	if (!items || items.length < 2 || items.length > VZ_LIMITS.listItems) return false;
	if (!items.every((li) => leadStrong(li) && !hasBlockChild(li))) return false;
	// 체크리스트(읽기 전용 체크)는 그대로 둔다
	if (items.some((li) => li.querySelector('input'))) return false;
	const parts = items.map((li) => {
		const strong = leadStrong(li)!;
		const rest = Array.from(li.childNodes).filter((x) => x !== strong);
		return { li, strong, rest, len: plainLen(rest) };
	});
	const kpi = parts.every(
		(p) =>
			p.len > 0 &&
			p.len <= VZ_LIMITS.kpiValue &&
			/\d/.test(p.rest.map((n) => n.textContent ?? '').join('')) &&
			// 값 안에 또 `설명:`이 있으면 문장이다
			!/[:：]\s/.test(
				p.rest
					.map((n) => n.textContent ?? '')
					.join('')
					.replace(/^\s*[:：]/, '')
			)
	);
	const avg = parts.reduce((s, p) => s + p.len, 0) / parts.length;
	ul.classList.add('vz-cards');
	if (kpi) ul.classList.add('kpi');
	else if (avg > VZ_LIMITS.wideCardAvg) ul.classList.add('wide');
	ul.setAttribute('data-vz', kpi ? 'kpi' : 'cards');
	for (const p of parts) {
		stripLeadColon(p.rest);
		const t = make(doc, 'div', 'vz-card-t');
		t.appendChild(p.strong);
		const kids: Node[] = [t];
		if (plainLen(p.rest)) {
			const d = make(doc, 'div', 'vz-card-d');
			moveAll(p.rest, d);
			kids.push(d);
		}
		p.li.classList.add('vz-card');
		p.li.replaceChildren(...kids);
	}
	return true;
}

// ── 5) 흐름 마디 ─────────────────────────────────────────────────────────────────────

/**
 * 요소의 자식을 `→`로 나눈다. 화살표가 굵은 글자·링크·코드 안에 있으면 null(그대로 둠).
 * 반환: 마디별 노드 목록(텍스트 노드는 잘라서 새로 만든다 — 원래 노드는 그대로 두고 성공 때만 바꾼다).
 */
function splitArrows(doc: Document, e: Element): Node[][] | null {
	const segs: Node[][] = [[]];
	for (const n of Array.from(e.childNodes)) {
		if (isText(n)) {
			const pieces = n.data.split(ARROW);
			pieces.forEach((piece, k) => {
				if (k > 0) segs.push([]);
				if (piece) segs[segs.length - 1].push(doc.createTextNode(piece));
			});
		} else if (isEl(n)) {
			if ((n.textContent ?? '').includes(ARROW)) return null;
			if (/^(UL|OL|TABLE|PRE|DIV|P|BLOCKQUOTE|FIGURE|INPUT)$/.test(n.tagName)) return null;
			segs[segs.length - 1].push(n);
		} else return null;
	}
	return segs;
}

/** 마지막 마디의 꼬리 문장(`…(-5.01%). 거래대금 …`)을 떼어 낸다. 텍스트 노드 안에서만 자른다 */
function splitTail(doc: Document, seg: Node[]): { seg: Node[]; tail: Node[] } {
	let acc = 0;
	for (let k = 0; k < seg.length; k++) {
		const n = seg[k];
		const t = n.textContent ?? '';
		if (isText(n)) {
			const m = /[.。]\s+(?=\S)/.exec(t);
			if (m && acc + m.index <= VZ_LIMITS.chainSeg) {
				const cut = m.index + 1;
				return {
					seg: [...seg.slice(0, k), doc.createTextNode(t.slice(0, cut))],
					tail: [doc.createTextNode(t.slice(cut).replace(/^\s+/, '')), ...seg.slice(k + 1)]
				};
			}
		}
		acc += t.length;
		if (acc > VZ_LIMITS.chainSeg) break;
	}
	return { seg, tail: [] };
}

/** 첫 마디 앞 라벨(`코스피: 시가 …`)을 떼어 낸다. 첫 텍스트 노드 안의 첫 `:`만 */
function splitLabel(doc: Document, seg: Node[]): { label: Node[]; seg: Node[] } {
	const out = { label: [] as Node[], seg };
	let acc = 0;
	for (let k = 0; k < seg.length; k++) {
		const n = seg[k];
		const t = n.textContent ?? '';
		if (isText(n)) {
			const c = t.search(/[:：]\s/);
			if (c >= 0) {
				if (acc + c > VZ_LIMITS.chainLabel || acc + c === 0) return out;
				return {
					label: [...seg.slice(0, k), doc.createTextNode(t.slice(0, c))],
					seg: [doc.createTextNode(t.slice(c + 1).replace(/^\s+/, '')), ...seg.slice(k + 1)]
				};
			}
		}
		acc += t.length;
		if (acc > VZ_LIMITS.chainLabel) return out;
	}
	return out;
}

/** 괄호 짝이 맞는지(마디 안에서 열고 닫힘) */
function balanced(t: string): boolean {
	let round = 0;
	let square = 0;
	for (const ch of t) {
		if (ch === '(' || ch === '（') round++;
		else if (ch === ')' || ch === '）') round--;
		else if (ch === '[') square++;
		else if (ch === ']') square--;
		if (round < 0 || square < 0) return false;
	}
	return round === 0 && square === 0;
}

/** 문단·목록 항목의 `A → B → C`를 흐름 마디로. 성공하면 true */
export function tryChain(doc: Document, e: Element, mounts: Mount[] = []): boolean {
	const text = e.textContent ?? '';
	const arrows = text.split(ARROW).length - 1;
	if (arrows < 2 || arrows + 1 > VZ_LIMITS.chainNodes) return false;
	let segs = splitArrows(doc, e);
	if (!segs) return false;
	const head = splitLabel(doc, segs[0]);
	segs = [head.seg, ...segs.slice(1)];
	const last = splitTail(doc, segs[segs.length - 1]);
	segs[segs.length - 1] = last.seg;
	if (segs.some((s) => plainLen(s) === 0 || plainLen(s) > VZ_LIMITS.chainSeg)) return false;
	// 문장 속 값 변화(`가속(+22% → +25%)하는데 … 36% → 32%로`)는 흐름이 아니다:
	// 괄호가 마디 사이에서 갈리거나, 가운데 마디에 문장 끝(`다. `)이 있으면 그대로 둔다
	if (segs.some((s) => !balanced(plainText(s)))) return false;
	if (segs.slice(0, -1).some((s) => /[.。!?]\s+\S/.test(plainText(s)))) return false;
	if (segs.every((s) => textOnly(s))) {
		// 흐름도(SVG): 마디 글자 → 상자, 마지막 마침표 하나는 문장 부호라 뺀다
		const labels = segs.map((s, k) => {
			const t = plainText(s);
			return k === segs.length - 1 && /[^.]\.$/.test(t) ? t.slice(0, -1) : t;
		});
		const kids: Node[] = [];
		const cap = plainLen(head.label) ? plainText(head.label) : null;
		if (cap) {
			const l = make(doc, 'span', 'vz-chain-l');
			moveAll(head.label, l);
			kids.push(l);
		}
		const fig = diagramHost(doc, 'span', 'chain', null);
		const desc = `흐름도: ${labels.length}개 마디, ${labels.join(' → ')}`;
		mounts.push(() =>
			mountDiagram(fig, (w) => layoutChain(labels, w), { title: cap ?? '흐름', desc })
		);
		kids.push(fig);
		if (plainLen(last.tail)) {
			const t = make(doc, 'span', 'vz-chain-tail');
			moveAll(last.tail, t);
			kids.push(t);
		}
		e.classList.add('vz-chain-host', 'dg-host');
		e.replaceChildren(...kids);
		return true;
	}
	const wrap = make(doc, 'span', 'vz-chain');
	wrap.setAttribute('data-vz', 'chain');
	const kids: Node[] = [];
	if (plainLen(head.label)) {
		const l = make(doc, 'span', 'vz-chain-l');
		moveAll(head.label, l);
		kids.push(l);
	}
	segs.forEach((s, k) => {
		if (k > 0) {
			const a = make(doc, 'span', 'vz-arr', ARROW);
			a.setAttribute('aria-hidden', 'true');
			wrap.appendChild(a);
		}
		// 첫·끝 공백 정리
		const first = s[0];
		if (isText(first)) first.data = first.data.replace(/^\s+/, '');
		const end = s[s.length - 1];
		if (isText(end)) end.data = end.data.replace(/\s+$/, '');
		// 마지막 마디 끝의 마침표 하나는 상자 밖 문장 부호라 뺀다(`종가 5,241.55(-5.01%).`)
		if (k === segs.length - 1 && isText(end) && /[^.]\.$/.test(end.data))
			end.data = end.data.slice(0, -1);
		const node = make(doc, 'span', 'vz-node');
		moveAll(s, node);
		wrap.appendChild(node);
	});
	kids.push(wrap);
	if (plainLen(last.tail)) {
		const t = make(doc, 'span', 'vz-chain-tail');
		moveAll(last.tail, t);
		kids.push(t);
	}
	e.classList.add('vz-chain-host');
	e.replaceChildren(...kids);
	return true;
}

// ── 6) 요점 ─────────────────────────────────────────────────────────────────────────

function tryKey(e: Element): boolean {
	if (e.tagName !== 'P') return false;
	const s = leadStrong(e);
	if (!s) return false;
	const label = norm(s.textContent ?? '').replace(/[:：]$/, '');
	if (!KEY_LEAD.test(label)) return false;
	// 라벨 뒤에 본문이 있어야 한다(라벨만 있는 문단은 소제목)
	const rest = Array.from(e.childNodes).filter((n) => n !== s);
	if (!plainLen(rest)) return false;
	e.classList.add('vz-key');
	e.setAttribute('data-vz', 'key');
	return true;
}

// ── 7) :::flow 블록 → 흐름도 ─────────────────────────────────────────────────────────────

const END_MARK = /\s*\(끝\)\s*$/;
const txt = (e: Element | null) => norm(e?.textContent ?? '');

/** 서버 rich.ts가 그린 figure.flow(단계 li.fs, 분기 li.fs.q > ul.fbs > li.fb)를 FlowItem[]로. 모양이 다르면 null */
export function flowFromFigure(fig: Element): { items: FlowItem[]; caption: string | null } | null {
	const ol = fig.querySelector(':scope > ol.flow-steps');
	if (!ol) return null;
	const items: FlowItem[] = [];
	for (const li of Array.from(ol.children)) {
		if (!li.classList.contains('fs')) return null;
		if (li.classList.contains('q')) {
			const title = txt(li.querySelector(':scope > .fs-q > .fs-t'));
			if (!title) return null;
			const branches = Array.from(li.querySelectorAll(':scope > ul.fbs > li.fb')).map((b) => {
				const t = txt(b.querySelector('.fs-box .fs-t'));
				const d = txt(b.querySelector('.fs-box .fs-d'));
				const end = END_MARK.test(t) || END_MARK.test(d);
				return {
					label: txt(b.querySelector(':scope > .fb-l')).replace(/\s*→\s*$/, '') || '경우',
					title: t.replace(END_MARK, ''),
					sub: d.replace(END_MARK, '') || undefined,
					end
				};
			});
			if (branches.some((b) => !b.title)) return null;
			items.push({ kind: 'decision', title, branches });
		} else {
			const t = txt(li.querySelector('.fs-box .fs-t'));
			if (!t) return null;
			const d = txt(li.querySelector('.fs-box .fs-d'));
			const n = Number(txt(li.querySelector('.fs-box .fs-n'))) || undefined;
			const end = END_MARK.test(t) || END_MARK.test(d);
			items.push({
				kind: 'step',
				title: t.replace(END_MARK, ''),
				sub: d.replace(END_MARK, '') || undefined,
				n: end ? undefined : n,
				accent: li.classList.contains('em'),
				end
			});
		}
	}
	if (!items.length) return null;
	const cap = txt(fig.querySelector(':scope > figcaption'));
	return { items, caption: cap || null };
}

function tryFlowFigure(doc: Document, fig: Element, mounts: Mount[]): boolean {
	if (fig.tagName !== 'FIGURE' || !fig.classList.contains('flow')) return false;
	if (fig.querySelector('a,img,.gloss')) return false;
	const f = flowFromFigure(fig);
	if (!f) return false;
	fig.replaceWith(flowFigure(doc, f.items, f.caption, 'flowchart', mounts));
	return true;
}

// ── 진입점 ──────────────────────────────────────────────────────────────────────────

/** 이미 그린 R-FMT-14 블록 등 최상위에서도 건너뛰는 요소 */
function skippable(e: Element): boolean {
	return (
		e.tagName === 'FIGURE' || e.tagName === 'DIV' || e.tagName === 'TABLE' || e.tagName === 'PRE'
	);
}

/**
 * root(본문 `.part`)의 최상위 블록을 시각 블록으로 바꾼다. 같은 root에 두 번 돌아도 한 번만 바뀐다.
 * 바꾼 블록 수를 돌려준다. 블록 하나가 실패해도 나머지는 계속한다(실패한 블록은 원래 글자).
 */
export function visualizeReport(root: Element): number {
	if (root.getAttribute('data-vz-done') === '1') return 0;
	root.setAttribute('data-vz-done', '1');
	const doc = root.ownerDocument;
	const kids: Block[] = Array.from(root.children);
	const mounts: Mount[] = [];
	let changed = 0;
	let i = 0;
	while (i < kids.length) {
		const e = kids[i];
		try {
			if (tryFlowFigure(doc, e, mounts)) {
				changed++;
				i++;
				continue;
			}
			if (skippable(e)) {
				i++;
				continue;
			}
			const cmp = tryCompare(doc, kids, i);
			if (cmp) {
				changed++;
				i += cmp;
				continue;
			}
			const steps = tryStepParas(doc, kids, i, mounts);
			if (steps) {
				changed++;
				i += steps;
				continue;
			}
			if (tryStepList(doc, e, mounts) || tryTimeline(doc, e) || tryCards(doc, e) || tryKey(e)) {
				changed++;
			} else if (e.tagName === 'P') {
				if (tryChain(doc, e, mounts)) changed++;
			} else if (isList(e)) {
				const items = listItems(e);
				if (items) for (const li of items) if (tryChain(doc, li, mounts)) changed++;
			}
		} catch {
			// 그리지 못한 블록은 원래 글자 그대로(이미 옮긴 노드는 같은 문서 안에 남는다)
		}
		i++;
	}
	// 흐름도는 칸이 문서에 붙은 뒤 폭을 재서 그린다(그리기 실패 시 칸만 남지 않게 칸째 원래 글로 되돌리지는 않는다 —
	// 그림 글은 desc에도 있다)
	for (const m of mounts) {
		try {
			m();
		} catch {
			// 그림 없이 칸만
		}
	}
	return changed;
}
