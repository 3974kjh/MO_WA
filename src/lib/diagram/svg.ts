/**
 * 흐름도 그리기(브라우저 전용, t479). ./layout.ts 배치 결과를 SVG로 만든다.
 * - createElementNS + setAttribute(고정 이름) + textContent만 쓴다. innerHTML·outerHTML·insertAdjacentHTML 없음(테스트로 검사)
 *   → 본문 글은 늘 글자로만 들어가 XSS 경로가 없다.
 * - 색은 class + 디자인 토큰(CSS 변수)이라 다크·라이트를 따른다(스타일 한 벌을 문서에 한 번 넣는다).
 * - 담는 칸 폭이 바뀌면(ResizeObserver) 그 폭으로 다시 배치한다 → viewBox = 실제 폭, 가로 넘침 없음.
 * - role="img" + aria-labelledby(title·desc) — diagram-design 접근성 규칙.
 */
import { splitUpDown } from '$lib/format/updown';
import type { DLayout, DNode } from './layout';

const NS = 'http://www.w3.org/2000/svg';
let seq = 0;

/** 그림 스타일(토큰). 문서에 한 번만 넣는다 */
export const DIAGRAM_CSS = `
.dg-fig{margin:16px 0;padding:4px 0;background:var(--color-surface-2);border:1px solid var(--color-line);border-radius:var(--radius-md,12px);--dg-bg:var(--color-surface-2);max-width:100%;overflow:hidden;display:block}
.dg-fig.dg-bare{margin:8px 0}
.dg-cap{display:block;padding:10px 16px 0;font-size:var(--text-sm,14px);font-weight:600;color:var(--color-text)}
.dg{display:block;max-width:100%;height:auto;font-family:inherit}
.dg .dg-e{fill:none;stroke:var(--color-muted);stroke-width:1.2}
.dg .dg-mk{fill:var(--color-muted)}
.dg .dg-n{fill:var(--color-surface);stroke:var(--color-line-strong);stroke-width:1}
.dg .dg-n.end{fill:var(--dg-bg);stroke-dasharray:none}
.dg .dg-n.ac{fill:var(--color-accent-soft);stroke:var(--color-accent);stroke-width:1.4}
.dg .dg-t{fill:var(--color-text);font-size:13px;font-weight:600}
.dg .dg-s{fill:var(--color-muted);font-size:12px;font-weight:400}
.dg .dg-c{fill:var(--color-muted);font-size:12px;font-weight:500}
.dg .dg-mask{fill:var(--dg-bg)}
.dg .dg-lt{fill:var(--color-muted);font-size:12px;font-weight:500}
.dg .dg-tag{fill:none;stroke:var(--color-line-strong);stroke-width:.8}
.dg .dg-n.ac + .dg-tag{stroke:var(--color-accent)}
.dg .dg-tagt{fill:var(--color-muted);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
.dg .dg-dot{fill:var(--color-muted)}
.dg .dg-rule{stroke:var(--color-line);stroke-width:.8}
.dg .dg-lg{fill:var(--color-muted);font-size:12px;font-weight:500}
.dg .dg-up{fill:var(--color-up);font-weight:700}
.dg .dg-down{fill:var(--color-down);font-weight:700}
`;

export function ensureDiagramCss(doc: Document): void {
	if (doc.getElementById('dg-css')) return;
	const st = doc.createElement('style');
	st.id = 'dg-css';
	st.textContent = DIAGRAM_CSS;
	doc.head.appendChild(st);
}

type Attrs = Record<string, string | number>;
function el<K extends keyof SVGElementTagNameMap>(
	doc: Document,
	tag: K,
	attrs: Attrs = {},
	text?: string
): SVGElementTagNameMap[K] {
	const e = doc.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
	if (text !== undefined) e.textContent = text;
	return e;
}

const f1 = (n: number) => String(Math.round(n * 10) / 10);

/** t482: 상자 글 속 오르내림 값(+1.83%·−5.01%·▲▼)은 빨강·파랑 tspan으로(글자는 그대로) */
function textLine(doc: Document, attrs: Attrs, line: string): SVGTextElement {
	const parts = splitUpDown(line);
	if (parts.length === 1 && !parts[0].dir) return el(doc, 'text', attrs, line);
	const t = el(doc, 'text', attrs);
	for (const p of parts) {
		if (!p.dir) t.appendChild(doc.createTextNode(p.text));
		else t.appendChild(el(doc, 'tspan', { class: `dg-${p.dir}` }, p.text));
	}
	return t;
}

function drawNode(doc: Document, n: DNode, g: SVGGElement): void {
	const cls = `dg-n${n.accent ? ' ac' : ''}${n.shape === 'oval' ? ' end' : ''}`;
	if (n.full) g.appendChild(el(doc, 'title', {}, n.full));
	if (n.shape === 'diamond') {
		const cx = n.x + n.w / 2;
		const cy = n.y + n.h / 2;
		g.appendChild(
			el(doc, 'polygon', {
				class: cls,
				points: `${f1(cx)},${f1(n.y)} ${f1(n.x + n.w)},${f1(cy)} ${f1(cx)},${f1(n.y + n.h)} ${f1(n.x)},${f1(cy)}`
			})
		);
	} else {
		g.appendChild(
			el(doc, 'rect', {
				class: cls,
				x: f1(n.x),
				y: f1(n.y),
				width: f1(n.w),
				height: f1(n.h),
				rx: n.shape === 'oval' ? Math.min(20, n.h / 2) : 6
			})
		);
	}
	if (n.cap) g.appendChild(el(doc, 'text', { class: 'dg-c', x: f1(n.x), y: f1(n.y - 7) }, n.cap));
	const tagged = n.tag !== undefined;
	if (tagged) {
		g.appendChild(
			el(doc, 'rect', {
				class: 'dg-tag',
				x: f1(n.x + 10),
				y: f1(n.y + 13),
				width: 22,
				height: 16,
				rx: 2
			})
		);
		g.appendChild(
			el(
				doc,
				'text',
				{ class: 'dg-tagt', x: f1(n.x + 21), y: f1(n.y + 25), 'text-anchor': 'middle' },
				n.tag
			)
		);
	}
	const left = n.align === 'l';
	const tx = left ? n.x + 16 + (tagged ? 26 : 0) : n.x + n.w / 2;
	const anchor = left ? 'start' : 'middle';
	const block = n.lines.length * 18 + (n.sub.length ? 4 + n.sub.length * 16 : 0);
	// 글 덩어리를 상자 가운데에(위 여백 = 아래 여백). 기준선 = 줄 윗변 + 13
	let y = n.y + (n.h - block) / 2 + 13;
	for (const line of n.lines) {
		g.appendChild(
			textLine(doc, { class: 'dg-t', x: f1(tx), y: f1(y), 'text-anchor': anchor }, line)
		);
		y += 18;
	}
	if (n.sub.length) y += 2;
	for (const line of n.sub) {
		g.appendChild(
			textLine(doc, { class: 'dg-s', x: f1(tx), y: f1(y), 'text-anchor': anchor }, line)
		);
		y += 16;
	}
}

/** 배치 → SVG 요소. title·desc는 글자(textContent)로만 */
export function drawDiagram(
	doc: Document,
	L: DLayout,
	meta: { title: string; desc: string }
): SVGSVGElement {
	const id = `dg${++seq}`;
	const svg = el(doc, 'svg', {
		class: 'dg',
		viewBox: `0 0 ${L.w} ${L.h}`,
		width: L.w,
		height: L.h,
		role: 'img',
		'aria-labelledby': `${id}-t ${id}-d`
	});
	svg.appendChild(el(doc, 'title', { id: `${id}-t` }, meta.title));
	svg.appendChild(el(doc, 'desc', { id: `${id}-d` }, meta.desc));
	const defs = el(doc, 'defs');
	const mk = el(doc, 'marker', {
		id: `${id}-a`,
		markerWidth: 8,
		markerHeight: 6,
		refX: 7,
		refY: 3,
		orient: 'auto',
		markerUnits: 'userSpaceOnUse'
	});
	mk.appendChild(el(doc, 'polygon', { class: 'dg-mk', points: '0 0, 8 3, 0 6' }));
	defs.appendChild(mk);
	svg.appendChild(defs);
	// 선 → 라벨 → 점 → 상자(diagram-design: 화살표를 먼저 그려 상자가 선 끝을 덮는다)
	for (const e of L.edges) {
		const p = el(doc, 'path', { class: 'dg-e', d: e.d });
		if (e.arrow) p.setAttribute('marker-end', `url(#${id}-a)`);
		svg.appendChild(p);
	}
	for (const lb of L.labels) {
		svg.appendChild(
			el(doc, 'rect', {
				class: 'dg-mask',
				x: f1(lb.x - lb.w / 2),
				y: f1(lb.y - 8),
				width: lb.w,
				height: 16,
				rx: 2
			})
		);
		svg.appendChild(
			el(
				doc,
				'text',
				{ class: 'dg-lt', x: f1(lb.x), y: f1(lb.y + 4), 'text-anchor': 'middle' },
				lb.text
			)
		);
	}
	for (const d of L.dots)
		svg.appendChild(el(doc, 'circle', { class: 'dg-dot', cx: f1(d.x), cy: f1(d.y), r: 4 }));
	for (const n of L.nodes) {
		const g = el(doc, 'g');
		drawNode(doc, n, g);
		svg.appendChild(g);
	}
	if (L.legend) {
		const lg = el(doc, 'g', { 'aria-hidden': 'true' });
		lg.appendChild(
			el(doc, 'line', { class: 'dg-rule', x1: 16, y1: L.legend.y, x2: L.w - 16, y2: L.legend.y })
		);
		L.legend.items.forEach((row, r) => {
			const ly = L.legend!.y + 22 + r * 24;
			for (const it of row) {
				const x = it.x;
				if (it.kind === 'diamond')
					lg.appendChild(
						el(doc, 'polygon', {
							class: 'dg-n',
							points: `${x + 12},${ly - 8} ${x + 24},${ly} ${x + 12},${ly + 8} ${x},${ly}`
						})
					);
				else if (it.kind === 'dot')
					lg.appendChild(el(doc, 'circle', { class: 'dg-dot', cx: x + 12, cy: ly, r: 4 }));
				else
					lg.appendChild(
						el(doc, 'rect', {
							class: `dg-n${it.kind === 'accent' ? ' ac' : ''}${it.kind === 'oval' ? ' end' : ''}`,
							x,
							y: ly - 8,
							width: 24,
							height: 16,
							rx: it.kind === 'oval' ? 8 : 4
						})
					);
				lg.appendChild(el(doc, 'text', { class: 'dg-lg', x: x + 32, y: ly + 4 }, it.text));
			}
		});
		svg.appendChild(lg);
	}
	return svg;
}

type Mounted = { build: (w: number) => DLayout; meta: { title: string; desc: string }; w: number };
const mounted = new WeakMap<Element, Mounted>();
let ro: ResizeObserver | null = null;

function paint(host: Element, m: Mounted, width: number): void {
	const w = Math.floor(width);
	if (w <= 0 || w === m.w) return;
	m.w = w;
	const svg = drawDiagram(host.ownerDocument, m.build(w), m.meta);
	const old = host.querySelector(':scope > svg.dg');
	if (old) old.replaceWith(svg);
	else host.appendChild(svg);
}

/**
 * host(그림 칸) 안에 흐름도를 그리고, 칸 폭이 바뀌면 다시 그린다. 처음 그림은 바로(폭을 알면) 그린다
 * → 하이드레이션 직후 한 번에 자리를 잡는다. 돌려준 함수로 관찰을 끊는다.
 */
export function mountDiagram(
	host: HTMLElement,
	build: (w: number) => DLayout,
	meta: { title: string; desc: string }
): () => void {
	ensureDiagramCss(host.ownerDocument);
	const m: Mounted = { build, meta, w: 0 };
	mounted.set(host, m);
	// 폭을 아직 모르면(문서 밖·접힌 칸) 640으로 먼저 그려 글이 비지 않게 하고, 폭이 잡히면 다시 그린다
	paint(host, m, host.clientWidth || 640);
	if (typeof ResizeObserver !== 'undefined') {
		ro ??= new ResizeObserver((entries) => {
			for (const en of entries) {
				const mm = mounted.get(en.target);
				if (mm) paint(en.target, mm, en.contentRect.width);
			}
		});
		ro.observe(host);
	}
	return () => {
		ro?.unobserve(host);
		mounted.delete(host);
	};
}

/** root 안의 흐름도 관찰을 모두 끊는다(본문이 바뀌거나 사라질 때) */
export function releaseDiagrams(root: Element): void {
	for (const h of Array.from(root.querySelectorAll('.dg-fig'))) {
		ro?.unobserve(h);
		mounted.delete(h);
	}
}
