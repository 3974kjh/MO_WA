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
 */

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
	wideCardAvg: 110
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
function tryStepParas(doc: Document, kids: Element[], i: number): number {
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

/** 모든 항목이 굵은 글자로 시작하는 번호 목록 → 세로 단계 흐름(번호는 ol 순서) */
function tryStepList(doc: Document, ol: Element): boolean {
	if (ol.tagName !== 'OL') return false;
	const items = listItems(ol);
	if (!items || items.length < 2 || items.length > VZ_LIMITS.listItems) return false;
	if (!items.every((li) => leadStrong(li))) return false;
	const start = Number(ol.getAttribute('start') ?? '1') || 1;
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

/** 문단·목록 항목의 `A → B → C`를 흐름 마디로. 성공하면 true */
export function tryChain(doc: Document, e: Element): boolean {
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
	let changed = 0;
	let i = 0;
	while (i < kids.length) {
		const e = kids[i];
		try {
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
			const steps = tryStepParas(doc, kids, i);
			if (steps) {
				changed++;
				i += steps;
				continue;
			}
			if (tryStepList(doc, e) || tryTimeline(doc, e) || tryCards(doc, e) || tryKey(e)) {
				changed++;
			} else if (e.tagName === 'P') {
				if (tryChain(doc, e)) changed++;
			} else if (isList(e)) {
				const items = listItems(e);
				if (items) for (const li of items) if (tryChain(doc, li)) changed++;
			}
		} catch {
			// 그리지 못한 블록은 원래 글자 그대로(이미 옮긴 노드는 같은 문서 안에 남는다)
		}
		i++;
	}
	return changed;
}
