/**
 * t482 오르내림 색 공통: 상승 = 빨강(up), 하락 = 파랑(down), 보합 = 회색(flat). 숫자·문자열·화살표 모두 여기서 정한다.
 * - 클래스: `mw-up` / `mw-down` / `mw-flat`(color-ext.css). 컴포넌트 안에서는 같은 이름의 `up`/`down`을 써도 된다.
 * - 글 속 토큰(splitUpDown): 부호가 붙은 값(`+1.83%`, `−5.01%`, `-0.36`, `+4조`)과 오르내림 화살표(▲▼△▽↑↓)만.
 *   날짜·구간(`2026-12-04`, `A-1`, `12/8~9`)은 앞 글자가 숫자·영문이라 잡지 않는다. `-`는 소수점이나 단위가 있을 때만(목록 기호·하이픈 오인 방지).
 */
import { deltaDirection } from './number';

export type UpDown = 'up' | 'down' | 'flat';

export function upDownOf(v: number | null | undefined, digits = 2): UpDown | null {
	if (v == null || !Number.isFinite(v)) return null;
	return deltaDirection(v, digits);
}

export function upDownClass(v: number | null | undefined, digits = 2): string {
	const d = upDownOf(v, digits);
	return d ? `mw-${d}` : '';
}

const UNIT = '(?:%p|%|bp|pt|원|억원|억|조원|조|만원|만|달러|배|건|곳|세대|주|bp)';
// 1: 앞 경계, 2: 부호, 3: 숫자, 4: 단위
// §31-2 조임 1: 부호와 숫자 사이 공백은 허용하지 않는다(3주 - 2주, 매수 + 3주는 계산 기호)
const SIGNED = new RegExp(
	`(^|[\\s(\\[（:：,·~→/「])([+＋]|[−-])([$₩]?\\d[\\d,]*(?:\\.\\d+)?)(\\s?${UNIT})?`,
	'g'
);
const ARROW_UP = '▲△↑⬆';
const ARROW_DOWN = '▼▽↓⬇';
const ARROW = new RegExp(`[${ARROW_UP}${ARROW_DOWN}]`, 'g');

export interface UpDownPiece {
	text: string;
	dir: 'up' | 'down' | null;
}

/** 글을 [보통 | 상승 | 하락] 조각으로 나눈다. 오르내림이 없으면 조각 1개(dir=null) */
export function splitUpDown(s: string): UpDownPiece[] {
	type Hit = { start: number; end: number; dir: 'up' | 'down' };
	const hits: Hit[] = [];
	for (const m of s.matchAll(SIGNED)) {
		const sign = m[2];
		const num = m[3];
		const unit = m[4];
		const down = sign === '-' || sign === '−';
		if (sign === '-' && !unit && !num.includes('.')) continue;
		if (/^[$₩]?0(?:[.,]0+)?$/.test(num)) continue; // +0.00 = 보합
		const start = m.index! + m[1].length;
		hits.push({
			start,
			end: start + sign.length + (m[0].length - m[1].length - sign.length),
			dir: down ? 'down' : 'up'
		});
	}
	for (const m of s.matchAll(ARROW)) {
		const i = m.index!;
		if (hits.some((h) => i >= h.start && i < h.end)) continue;
		// 화살표 바로 뒤 숫자(▲ 1.2%)까지 같은 색
		const tail = /^\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:%p|%|bp|원|억|조))?/.exec(s.slice(i + 1));
		hits.push({
			start: i,
			end: i + 1 + (tail ? tail[0].length : 0),
			dir: ARROW_UP.includes(m[0]) ? 'up' : 'down'
		});
	}
	if (!hits.length) return [{ text: s, dir: null }];
	hits.sort((a, b) => a.start - b.start);
	const out: UpDownPiece[] = [];
	let at = 0;
	for (const h of hits) {
		if (h.start < at) continue;
		if (h.start > at) out.push({ text: s.slice(at, h.start), dir: null });
		out.push({ text: s.slice(h.start, h.end), dir: h.dir });
		at = h.end;
	}
	if (at < s.length) out.push({ text: s.slice(at), dir: null });
	return out;
}

const SKIP =
	'svg,code,pre,kbd,.up,.down,.mw-up,.mw-down,.mw-flat,.num.up,.num.down,script,style,[data-no-updown]';

/**
 * 리포트 본문(sanitize된 DOM) 글 속 오르내림 값에 색을 입힌다: 텍스트 노드를 span.mw-up/.mw-down 조각으로 나눈다.
 * 글자는 그대로(textContent 같음). 이미 색이 있는 칸(서버 표 칸·KPI)·SVG·코드는 건너뛴다. 반환: 칠한 조각 수.
 */
export function tintUpDown(root: HTMLElement): number {
	const doc = root.ownerDocument;
	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: (n) => {
			const p = n.parentElement;
			if (!p || p.closest(SKIP)) return NodeFilter.FILTER_REJECT;
			return /[+＋−\-▲▼△▽↑↓⬆⬇]/.test(n.nodeValue ?? '')
				? NodeFilter.FILTER_ACCEPT
				: NodeFilter.FILTER_REJECT;
		}
	});
	const nodes: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
	let count = 0;
	for (const t of nodes) {
		const parts = splitUpDown(t.nodeValue ?? '');
		if (parts.length === 1 && !parts[0].dir) continue;
		const frag = doc.createDocumentFragment();
		for (const p of parts) {
			if (!p.dir) frag.appendChild(doc.createTextNode(p.text));
			else {
				const sp = doc.createElement('span');
				sp.className = `mw-${p.dir}`;
				sp.textContent = p.text;
				frag.appendChild(sp);
				count++;
			}
		}
		t.replaceWith(frag);
	}
	return count;
}
