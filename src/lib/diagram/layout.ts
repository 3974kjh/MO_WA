/**
 * 흐름도 배치 엔진(t479). make-document-boot가 쓰는 diagram-design 스킬(MIT, © 2025 Cathryn Lavery)의
 * 흐름도 규칙과 그 봇의 생성기(svgkit.py, 빌드 때 좌표를 손으로 주는 Python)를 **브라우저용 TS로 옮긴 것**이다.
 *
 * 그대로 쓰지 못한 이유: svgkit.py는 Python이고 좌표를 사람이 정해 정적 HTML에 박는 빌드 도구라 MO_WA처럼
 * 글(리포트 본문)에서 그때그때 그림을 만들 수 없다. 그래서 같은 모양(노드·엣지 규칙)을 내는 자동 배치를 여기서 한다.
 *
 * 옮겨 온 규칙(diagram-design SKILL·type-flowchart·style-guide, svgkit.py)
 * - 위→아래 흐름. 단계 = 둥근 사각형(rx 6), 분기 = 마름모, 시작·끝 = 타원(rx 20), 합류 = 점(r 4)
 * - 연결선은 직교(꺾이는 곳 r 8 둥글림), 굵기 1.2, 화살촉 8×6. 선을 먼저, 상자를 나중에 그린다
 * - 화살표 라벨은 배경색 가림 사각형(rx 2, 높이 16) 위 12px 500
 * - 한글은 12px 아래로 줄이지 않는다(제목 13·설명 12). 글자 폭은 svgkit tw()와 같은 어림(한글 1em, 그 밖 0.6em)
 * - 강조(accent)는 그림 하나에 1~2개, 모든 좌표는 4px 격자 근처의 정수
 * - 노드 9개·화살표 12개를 넘으면 "그림 둘로 나누라"가 원 규칙이지만, 본문 글을 잃지 않도록 상한까지 그린다
 *
 * MO_WA 차이: viewBox 폭을 **담는 칸의 실제 폭**으로 다시 배치한다(min-width 고정 + 가로 스크롤 대신) → 가로 넘침 0.
 * 순수 함수(DOM 없음)라 서버·테스트에서 그대로 검증할 수 있다. 그리기는 ./svg.ts.
 */

export type FlowStep = {
	kind: 'step';
	title: string;
	sub?: string;
	/** 번호 꼬리표(1, 2 …) */
	n?: number;
	accent?: boolean;
	/** 시작·끝(타원) */
	end?: boolean;
};
export type FlowBranch = {
	/** 갈래 조건(예·아니오·`T 도달`) */
	label: string;
	title: string;
	sub?: string;
	/** 다음 단계로 합류하지 않고 끝나는 갈래(타원) */
	end?: boolean;
	accent?: boolean;
};
export type FlowDecision = { kind: 'decision'; title: string; branches: FlowBranch[] };
export type FlowItem = FlowStep | FlowDecision;

export type DShape = 'rect' | 'oval' | 'diamond';
export type DNode = {
	shape: DShape;
	x: number;
	y: number;
	w: number;
	h: number;
	lines: string[];
	sub: string[];
	align: 'c' | 'l';
	accent: boolean;
	tag?: string;
	/** 노드 위 글자(좁은 화면 갈래 조건) */
	cap?: string;
	/** 줄여 보였을 때 전체 글(툴팁) */
	full?: string;
};
export type DEdge = { d: string; arrow: boolean };
export type DLabel = { x: number; y: number; w: number; text: string };
export type DLegend = { kind: 'rect' | 'diamond' | 'oval' | 'dot' | 'accent'; text: string };
export type DLayout = {
	w: number;
	h: number;
	nodes: DNode[];
	edges: DEdge[];
	labels: DLabel[];
	dots: { x: number; y: number }[];
	legend: { y: number; items: (DLegend & { x: number })[][] } | null;
};

export const DG = Object.freeze({
	pad: 16,
	minW: 260,
	maxNode: 520,
	title: 13,
	sub: 12,
	lh: 18,
	slh: 16,
	padX: 16,
	padY: 12,
	gap: 32,
	r: 8,
	maxLines: 3,
	maxSubLines: 8,
	chainMinCol: 112,
	chainGapX: 28,
	chainGapY: 36,
	branchMinCol: 148,
	branchMaxCol: 240,
	branchGap: 16
});

const isWide = (o: number) =>
	(o >= 0x1100 && o <= 0x11ff) ||
	(o >= 0x2e80 && o <= 0x9fff) ||
	(o >= 0xac00 && o <= 0xd7a3) ||
	(o >= 0xf900 && o <= 0xfaff) ||
	(o >= 0xff00 && o <= 0xffef);

/** 글자 폭 어림(px). svgkit tw(): 한글·한자 1em, 그 밖 0.6em(공백·마침표류는 좁게) */
export function textWidth(s: string, size: number): number {
	let w = 0;
	for (const ch of s) {
		const o = ch.codePointAt(0) ?? 0;
		if (isWide(o)) w += size;
		else if (ch === ' ') w += size * 0.3;
		else if (".,:;'|!il()[]".includes(ch)) w += size * 0.34;
		else w += size * 0.6;
	}
	return w;
}

/** 단어 단위 줄바꿈(긴 단어는 글자 단위). maxLines를 넘으면 끝 줄을 `…`로 줄이고 cut=true */
export function wrapText(
	s: string,
	maxW: number,
	size: number,
	maxLines: number = DG.maxLines
): { lines: string[]; cut: boolean; broke?: boolean } {
	const text = s.replace(/\s+/g, ' ').trim();
	if (!text) return { lines: [], cut: false };
	let broke = false;
	const lines: string[] = [];
	let cur = '';
	const push = () => {
		if (cur) lines.push(cur);
		cur = '';
	};
	for (const word of text.split(' ')) {
		const cand = cur ? `${cur} ${word}` : word;
		if (textWidth(cand, size) <= maxW) {
			cur = cand;
			continue;
		}
		push();
		if (textWidth(word, size) <= maxW) {
			cur = word;
			continue;
		}
		broke = true;
		for (const ch of word) {
			if (textWidth(cur + ch, size) > maxW) push();
			cur += ch;
		}
	}
	push();
	if (lines.length <= maxLines) return { lines, cut: false, broke };
	const kept = lines.slice(0, maxLines);
	let last = kept[maxLines - 1];
	while (last && textWidth(`${last}…`, size) > maxW) last = Array.from(last).slice(0, -1).join('');
	kept[maxLines - 1] = `${last.trimEnd()}…`;
	return { lines: kept, cut: true, broke };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** 직교 꺾은선 → path d. 꺾이는 곳은 r(기본 8)로 둥글린다(짧은 마디는 절반까지만) */
export function orthoPath(pts: [number, number][], r: number = DG.r): string {
	const p = pts.filter((q, i) => i === 0 || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]);
	if (p.length < 2) return '';
	let d = `M${r1(p[0][0])},${r1(p[0][1])}`;
	for (let i = 1; i < p.length - 1; i++) {
		const [ax, ay] = p[i - 1];
		const [bx, by] = p[i];
		const [cx, cy] = p[i + 1];
		const l1 = Math.hypot(bx - ax, by - ay);
		const l2 = Math.hypot(cx - bx, cy - by);
		const k = Math.min(r, l1 / 2, l2 / 2);
		const sx = bx - ((bx - ax) / (l1 || 1)) * k;
		const sy = by - ((by - ay) / (l1 || 1)) * k;
		const ex = bx + ((cx - bx) / (l2 || 1)) * k;
		const ey = by + ((cy - by) / (l2 || 1)) * k;
		d += ` L${r1(sx)},${r1(sy)} Q${r1(bx)},${r1(by)} ${r1(ex)},${r1(ey)}`;
	}
	const z = p[p.length - 1];
	return `${d} L${r1(z[0])},${r1(z[1])}`;
}

type Box = { lines: string[]; sub: string[]; cut: boolean; w: number; h: number };

/** 상자 하나의 글 줄과 크기. inner = 글이 들어갈 폭 */
function measureBox(title: string, sub: string | undefined, inner: number, minH = 44): Box {
	const t = wrapText(title, inner, DG.title);
	const s = sub ? wrapText(sub, inner, DG.sub, DG.maxSubLines) : { lines: [], cut: false };
	const tw = Math.max(0, ...t.lines.map((l) => textWidth(l, DG.title)));
	const sw = Math.max(0, ...s.lines.map((l) => textWidth(l, DG.sub)));
	const h =
		DG.padY * 2 + t.lines.length * DG.lh + (s.lines.length ? 4 + s.lines.length * DG.slh : 0);
	return {
		lines: t.lines,
		sub: s.lines,
		cut: t.cut || s.cut,
		w: Math.max(tw, sw),
		h: Math.max(minH, h)
	};
}

const full = (title: string, sub?: string) => (sub ? `${title} — ${sub}` : title);

/** 범례(분기·끝·합류가 있을 때만). 줄이 넘치면 다음 줄로 */
function legendOf(L: DLayout, W: number, top: number): number {
	const has = (s: DShape) => L.nodes.some((n) => n.shape === s);
	if (!has('diamond') && !has('oval')) return top;
	const kinds: DLegend[] = [{ kind: 'rect', text: '단계' }];
	if (has('diamond')) kinds.push({ kind: 'diamond', text: '분기(조건)' });
	if (has('oval')) kinds.push({ kind: 'oval', text: '끝' });
	if (L.dots.length) kinds.push({ kind: 'dot', text: '합류' });
	if (L.nodes.some((n) => n.accent)) kinds.push({ kind: 'accent', text: '핵심' });
	const rows: (DLegend & { x: number })[][] = [[]];
	let x = DG.pad;
	for (const k of kinds) {
		const w = 24 + 8 + textWidth(k.text, 12) + 16;
		if (x + w > W - DG.pad && rows[rows.length - 1].length) {
			rows.push([]);
			x = DG.pad;
		}
		rows[rows.length - 1].push({ ...k, x });
		x += w;
	}
	const y = top + 12;
	L.legend = { y, items: rows };
	return y + 12 + rows.length * 24;
}

/**
 * 세로 흐름도(단계·분기). width = 그릴 칸 폭(px).
 * - 넓으면 갈래를 옆으로 나란히(버스선 → 각 갈래, 끝나지 않는 갈래는 점에서 합류)
 * - 좁으면 갈래를 아래로 쌓는다(왼쪽 레일 → 각 갈래, 조건은 상자 위 글자, 오른쪽 레일로 합류)
 */
export function layoutFlow(items: FlowItem[], width: number): DLayout {
	const W = Math.max(DG.minW, Math.round(width));
	const inner = W - DG.pad * 2;
	const cx = Math.round(W / 2);
	const L: DLayout = { w: W, h: 0, nodes: [], edges: [], labels: [], dots: [], legend: null };
	const maxNode = Math.min(inner, DG.maxNode);

	// 세로 줄기 상자 폭: 단계 상자 중 가장 긴 글에 맞추되 [180, maxNode]
	const steps = items.filter((i): i is FlowStep => i.kind === 'step');
	const tagW = (s: FlowStep) => (s.n !== undefined ? 32 : 0);
	const natural = Math.max(
		0,
		...steps.map(
			(s) =>
				Math.max(textWidth(s.title, DG.title), s.sub ? textWidth(s.sub, DG.sub) : 0) +
				DG.padX * 2 +
				tagW(s) +
				8
		)
	);
	const spineW = Math.round(Math.min(maxNode, Math.max(180, natural)));

	/** 이전 항목에서 나오는 선의 시작점(하나). null이면 연결 없음(첫 항목·모두 끝난 갈래) */
	let out: [number, number] | null = null;
	let y: number = DG.pad;

	const connect = (tx: number, ty: number) => {
		if (!out) return;
		const [ox, oy] = out;
		const pts: [number, number][] =
			ox === tx
				? [
						[ox, oy],
						[tx, ty]
					]
				: [
						[ox, oy],
						[ox, oy + 14],
						[tx, oy + 14],
						[tx, ty]
					];
		L.edges.push({ d: orthoPath(pts), arrow: true });
	};

	items.forEach((it, idx) => {
		const hasNext = idx < items.length - 1;
		if (it.kind === 'step') {
			const top = out ? y + DG.gap : y;
			const b = measureBox(it.title, it.sub, spineW - DG.padX * 2 - tagW(it));
			const node: DNode = {
				shape: it.end ? 'oval' : 'rect',
				x: cx - spineW / 2,
				y: top,
				w: spineW,
				h: b.h,
				lines: b.lines,
				sub: b.sub,
				align: it.n !== undefined ? 'l' : 'c',
				accent: !!it.accent,
				tag: it.n !== undefined ? String(it.n) : undefined,
				full: b.cut ? full(it.title, it.sub) : undefined
			};
			connect(cx, top);
			L.nodes.push(node);
			out = [cx, top + b.h];
			y = top + b.h;
			return;
		}

		// ── 분기(마름모) ──
		const top = out ? y + DG.gap : y;
		const branches = it.branches;
		const k = branches.length;
		const wide = k > 0 && k * DG.branchMinCol + (k - 1) * DG.branchGap <= inner;
		const maxHw = wide ? inner / 2 : inner / 2 - 20;
		// 마름모 글 폭은 대각선의 55% 이하(넓게 쓰면 마름모가 위아래로 길어진다), 대신 5줄까지
		const textMax = Math.min(220, maxHw * 2 * 0.55);
		const t = wrapText(it.title, textMax, DG.title, 5);
		const tw0 = Math.max(...t.lines.map((l) => textWidth(l, DG.title)), 40);
		const T = t.lines.length * DG.lh;
		// 마름모 안 글: 가장 위 줄 높이에서 가로 폭이 글 폭보다 넓어야 한다. hw = 2hh 비율(예시 100×48)
		let hh = Math.max(28, Math.ceil((tw0 + 2 * T) / 4 + 10));
		let hw = hh * 2;
		if (hw > maxHw) {
			hw = maxHw;
			// 폭이 모자라 눌린 마름모: 높이는 글이 들어갈 만큼만(가장 위·아래 줄에서 폭이 글 폭 이상)
			hh = Math.max(28, Math.ceil(T / 2 / Math.max(0.2, 1 - (tw0 + 16) / (2 * hw)) + 8));
		}
		hw = Math.round(hw);
		connect(cx, top);
		const dCy = top + hh;
		L.nodes.push({
			shape: 'diamond',
			x: cx - hw,
			y: top,
			w: hw * 2,
			h: hh * 2,
			lines: t.lines,
			sub: [],
			align: 'c',
			accent: false,
			full: t.cut ? it.title : undefined
		});
		const dBottom = top + hh * 2;
		if (!k) {
			out = [cx, dBottom];
			y = dBottom;
			return;
		}
		const goesOn = hasNext && branches.some((b) => !b.end);
		const ends: [number, number][] = [];

		if (wide) {
			const colW = Math.min(DG.branchMaxCol, (inner - (k - 1) * DG.branchGap) / k);
			const boxes = branches.map((b) => measureBox(b.title, b.sub, colW - DG.padX * 2));
			const bh = Math.max(...boxes.map((b) => b.h));
			const yBus = dBottom + 16;
			const nTop = dBottom + 56;
			branches.forEach((br, i) => {
				const c = Math.round(cx + (i - (k - 1) / 2) * (colW + DG.branchGap));
				L.edges.push({
					d: orthoPath([
						[cx, dBottom],
						[cx, yBus],
						[c, yBus],
						[c, nTop]
					]),
					arrow: true
				});
				L.labels.push(labelAt(c, yBus + 20, br.label));
				const b = boxes[i];
				L.nodes.push({
					shape: br.end ? 'oval' : 'rect',
					x: c - colW / 2,
					y: nTop,
					w: colW,
					h: bh,
					lines: b.lines,
					sub: b.sub,
					align: 'c',
					accent: !!br.accent,
					full: b.cut ? full(br.title, br.sub) : undefined
				});
				if (!br.end) ends.push([c, nTop + bh]);
			});
			y = nTop + bh;
			if (goesOn && ends.length > 1) {
				const yM = y + 16;
				for (const [ex, ey] of ends)
					L.edges.push({
						d: orthoPath([
							[ex, ey],
							[ex, yM],
							[cx, yM]
						]),
						arrow: false
					});
				L.dots.push({ x: cx, y: yM });
				out = [cx, yM];
				y = yM - 8;
			} else out = goesOn ? ends[0] : null;
			return;
		}

		// 좁은 화면: 아래로 쌓기
		const railL = DG.pad + 4;
		const nx = railL + 20;
		const railR = W - DG.pad - 4;
		const nw = (goesOn ? railR - 12 : W - DG.pad) - nx;
		let ny = dBottom + 12;
		branches.forEach((br) => {
			const b = measureBox(br.title, br.sub, nw - DG.padX * 2);
			const capTop = ny;
			const nTop = capTop + 22;
			const c = nTop + b.h / 2;
			L.edges.push({
				d: orthoPath([
					[cx - hw, dCy],
					[railL, dCy],
					[railL, c],
					[nx, c]
				]),
				arrow: true
			});
			L.nodes.push({
				shape: br.end ? 'oval' : 'rect',
				x: nx,
				y: nTop,
				w: nw,
				h: b.h,
				lines: b.lines,
				sub: b.sub,
				align: 'c',
				accent: !!br.accent,
				cap: br.label,
				full: b.cut ? full(br.title, br.sub) : undefined
			});
			if (!br.end) ends.push([nx + nw, c]);
			ny = nTop + b.h + 12;
		});
		y = ny - 12;
		if (goesOn && ends.length) {
			const yM = y + 16;
			for (const [ex, ey] of ends)
				L.edges.push({
					d: orthoPath([
						[ex, ey],
						[railR, ey],
						[railR, yM],
						[cx, yM]
					]),
					arrow: false
				});
			if (ends.length > 1) L.dots.push({ x: cx, y: yM });
			out = [cx, yM];
			y = yM - 8;
		} else out = null;
	});

	L.h = Math.ceil(legendOf(L, W, y + DG.pad));
	return L;
}

function labelAt(x: number, y: number, text: string): DLabel {
	const t = text.length > 14 ? `${Array.from(text).slice(0, 13).join('')}…` : text;
	return { x, y, w: Math.ceil((textWidth(t, 12) + 10) / 4) * 4, text: t };
}

export type ChainNode = string | { title: string; sub?: string };

/**
 * 가로 흐름(`A → B → C`). 한 줄에 다 들어가면 한 줄, 아니면 여러 줄로 접는다
 * (줄 끝 → 다음 줄 첫 상자는 줄 사이 틈으로 꺾어 내려간다).
 * accent: 강조할 마디 번호(기본 = 마지막 마디, 결과라서). -1이면 강조 없음.
 */
export function layoutChain(items: ChainNode[], width: number, accent?: number): DLayout {
	const W = Math.max(DG.minW, Math.round(width));
	const inner = W - DG.pad * 2;
	const nodes = items.map((it) => (typeof it === 'string' ? { title: it } : it));
	const n = nodes.length;
	const ac = accent ?? (n > 1 ? n - 1 : -1);
	const L: DLayout = { w: W, h: 0, nodes: [], edges: [], labels: [], dots: [], legend: null };
	let perRow = 1;
	for (let k = n; k >= 1; k--) {
		const colW = (inner - (k - 1) * DG.chainGapX) / k;
		if (colW < DG.chainMinCol) continue;
		// 한 줄에 놓을 수: 어느 마디도 줄지 않고 단어 중간에서 끊기지 않을 때
		const ok = nodes.every((s) => {
			const t = wrapText(s.title, colW - 20, DG.title);
			const d = s.sub ? wrapText(s.sub, colW - 20, DG.sub) : null;
			return !t.cut && !t.broke && !(d && (d.cut || d.broke));
		});
		if (ok) {
			perRow = k;
			break;
		}
	}
	const rows = Math.ceil(n / perRow);
	perRow = Math.ceil(n / rows);
	const colW = Math.min(perRow === 1 ? 480 : 240, (inner - (perRow - 1) * DG.chainGapX) / perRow);
	const rowW = perRow * colW + (perRow - 1) * DG.chainGapX;
	const x0 = (W - rowW) / 2;
	const boxes = nodes.map((s) => {
		const t = wrapText(s.title, colW - 20, DG.title, 6);
		const d = s.sub ? wrapText(s.sub, colW - 20, DG.sub, 4) : { lines: [], cut: false };
		return {
			t,
			d,
			h: DG.padY * 2 + t.lines.length * DG.lh + (d.lines.length ? 4 + d.lines.length * DG.slh : 0)
		};
	});
	const h = Math.max(44, ...boxes.map((b) => b.h));
	nodes.forEach((s, i) => {
		const r = Math.floor(i / perRow);
		const c = i % perRow;
		const x = Math.round(x0 + c * (colW + DG.chainGapX));
		const y = DG.pad + r * (h + DG.chainGapY);
		const b = boxes[i];
		L.nodes.push({
			shape: 'rect',
			x,
			y,
			w: Math.round(colW),
			h,
			lines: b.t.lines,
			sub: b.d.lines,
			align: 'c',
			accent: i === ac,
			full: b.t.cut || b.d.cut ? full(s.title, s.sub) : undefined
		});
		if (i === 0) return;
		const p = L.nodes[i - 1];
		if (c > 0) {
			L.edges.push({
				d: orthoPath([
					[p.x + p.w, y + h / 2],
					[x, y + h / 2]
				]),
				arrow: true
			});
		} else {
			const yM = p.y + h + DG.chainGapY / 2;
			L.edges.push({
				d: orthoPath([
					[p.x + p.w / 2, p.y + h],
					[p.x + p.w / 2, yM],
					[x + colW / 2, yM],
					[x + colW / 2, y]
				]),
				arrow: true
			});
		}
	});
	L.h = DG.pad * 2 + rows * h + (rows - 1) * DG.chainGapY;
	return L;
}

/** 화면 읽기 도구용 한 줄 설명(svgkit desc와 같은 꼴: 노드·연결 수 + 흐름 글) */
export function describeFlow(items: FlowItem[]): string {
	const parts = items.map((it) =>
		it.kind === 'step'
			? `${it.n !== undefined ? `${it.n}. ` : ''}${full(it.title, it.sub)}`
			: `분기 「${it.title}」: ${it.branches.map((b) => `${b.label} → ${full(b.title, b.sub)}${b.end ? '(끝)' : ''}`).join(', ')}`
	);
	return parts.join(' → ');
}
