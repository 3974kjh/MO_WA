/**
 * R-FMT-14 리치 블록 후처리 (sanitize **뒤**에만 돈다).
 *
 * 입력은 이미 sanitize된 hast다. 여기서 만드는 요소·class·속성은 모두 고정 값이고,
 * 본문 글자는 항상 텍스트 노드로만 옮긴다(hast-util-to-html이 이스케이프). 사용자 글자를 속성에 넣지 않는다.
 * - `div.flow` / `div.kpi` / `div.tranche`(markdown-it-container가 만든 표식) → 흐름도·KPI·회차 막대
 * - `> [!WARNING]` 등 GFM 경고 → 기존 `.callout`
 * - `- [ ]` / `- [x]` → 읽기 전용 체크(체크 모양은 CSS)
 * - 표 숫자 칸 정렬·부호 색, 인라인 배지 `[[단어]]`(허용 목록만, 자동 배지 없음)
 * 그리지 못하는 블록(항목 0개)은 표식을 풀고 원래 글자를 그대로 둔다(모르는 것은 평문, R-FMT-14 §2).
 */
import type { Element, ElementContent, Root, Text } from 'hast';
import { toString } from 'hast-util-to-string';
import { SKIP, visit } from 'unist-util-visit';
import { ALERTS, BADGES, RICH_LIMITS } from './richClasses';

const CALLOUT_ICON = { info: 'ⓘ', warn: '⚠', err: '✕' } as const;

function h(
	tag: string,
	cls: string[] | null,
	children: ElementContent[] = [],
	props: Record<string, string> = {}
): Element {
	return {
		type: 'element',
		tagName: tag,
		properties: { ...(cls ? { className: cls } : {}), ...props },
		children
	};
}
const txt = (value: string): Text => ({ type: 'text', value });

function hasClass(n: Element, c: string): boolean {
	const cls = n.properties.className;
	return Array.isArray(cls) && cls.includes(c);
}
function childEls(n: Element, tag?: string): Element[] {
	return n.children.filter(
		(c): c is Element => c.type === 'element' && (tag === undefined || c.tagName === tag)
	);
}
function firstList(n: Element): Element | undefined {
	return childEls(n).find((c) => c.tagName === 'ul' || c.tagName === 'ol');
}
/** li의 글자(하위 목록 제외) */
function liText(li: Element): string {
	return toString({
		...li,
		children: li.children.filter(
			(c) => !(c.type === 'element' && (c.tagName === 'ul' || c.tagName === 'ol'))
		)
	}).trim();
}
function titleOf(box: Element): string {
	const t = childEls(box, 'div').find((c) => hasClass(c, 'flow-title'));
	return t ? toString(t).trim() : '';
}

/** `+1.39%` → up, `−5.21%`·`-6bp` → down, 부호 없음 → null (R-FMT-07: 부호가 붙은 값만 색) */
export function signOf(v: string): 'up' | 'down' | null {
	const s = v.trim();
	if (/^\+\s?\d/.test(s)) return 'up';
	if (/^[−-]\s?\d/.test(s)) return 'down';
	return null;
}

/** `제목 | 설명` 노드 */
function stepBox(text: string, n: number | null): Element {
	const [title, ...rest] = text.split(/\s\|\s/);
	const body: ElementContent[] = [h('span', ['fs-t'], [txt(title.trim())])];
	if (rest.length) body.push(h('span', ['fs-d'], [txt(rest.join(' | ').trim())]));
	const kids: ElementContent[] = [];
	if (n !== null) kids.push(h('span', ['fs-n'], [txt(String(n))], { ariaHidden: 'true' }));
	kids.push(h('span', ['fs-b'], body));
	return h('div', ['fs-box'], kids);
}

function buildFlow(box: Element): Element | null {
	const list = firstList(box);
	if (!list) return null;
	const title = titleOf(box);
	const steps: ElementContent[] = [];
	let nodes = 0;
	let step = 0;
	let emphasized = false;
	for (const li of childEls(list, 'li')) {
		if (nodes >= RICH_LIMITS.flowNodes) break;
		const text = liText(li);
		if (!text) continue;
		nodes++;
		if (text.startsWith('?')) {
			const q = text.replace(/^\?\s*/, '');
			const sub = firstList(li);
			const branches: ElementContent[] = [];
			for (const b of sub ? childEls(sub, 'li').slice(0, RICH_LIMITS.branches) : []) {
				if (nodes >= RICH_LIMITS.flowNodes) break;
				const bt = liText(b);
				if (!bt) continue;
				nodes++;
				const m = bt.match(/^(.+?)\s*(?:→|->)\s*(.+)$/);
				const label = m ? m[1].trim() : '경우';
				branches.push(
					h('li', ['fb'], [h('span', ['fb-l'], [txt(`${label} →`)]), stepBox(m ? m[2] : bt, null)])
				);
			}
			steps.push(
				h(
					'li',
					['fs', 'q'],
					[
						h(
							'div',
							['fs-q'],
							[
								h('span', ['fs-qm'], [txt('?')], { ariaHidden: 'true' }),
								h('span', ['fs-t'], [txt(q)])
							]
						),
						...(branches.length ? [h('ul', ['fbs'], branches)] : [])
					]
				)
			);
		} else {
			step++;
			const bang = /^!\s*/.test(text);
			const em = bang && !emphasized;
			if (em) emphasized = true;
			steps.push(h('li', em ? ['fs', 'em'] : ['fs'], [stepBox(text.replace(/^!\s*/, ''), step)]));
		}
	}
	if (!steps.length) return null;
	const out: ElementContent[] = [];
	if (title) out.push(h('figcaption', ['flow-cap'], [txt(title)]));
	out.push(h('ol', ['flow-steps'], steps));
	return h(
		'figure',
		['flow'],
		out,
		title ? { role: 'group' } : { role: 'group', ariaLabel: '흐름도' }
	);
}

function buildKpi(box: Element): Element | null {
	const list = firstList(box);
	if (!list) return null;
	const items: ElementContent[] = [];
	for (const li of childEls(list, 'li')) {
		if (items.length >= RICH_LIMITS.kpi) break;
		const m = liText(li).match(/^(.+?)\s*[:：]\s*(.+)$/);
		if (!m) continue;
		const [v, ...sub] = m[2].split(/\s·\s/);
		const sv = signOf(v);
		const kids: ElementContent[] = [
			h('dt', ['k-l'], [txt(m[1].trim())]),
			h('dd', sv ? ['k-v', sv] : ['k-v'], [txt(v.trim())])
		];
		if (sub.length) {
			const ss = signOf(sub[0]);
			kids.push(h('dd', ss ? ['k-s', ss] : ['k-s'], [txt(sub.join(' · ').trim())]));
		}
		items.push(h('div', ['k'], kids));
	}
	if (!items.length) return null;
	const n = items.length;
	return h('div', ['kpi-wrap'], [h('dl', ['kpi', n <= 4 ? `n${n}` : 'n5'], items)]);
}

const PCT = /^(\d{1,3}(?:\.\d)?)%$/;

function buildTranche(box: Element): Element | null {
	const list = firstList(box);
	if (!list) return null;
	const rows: { name: string; pct: string; p: number; cond?: string }[] = [];
	for (const li of childEls(list, 'li')) {
		if (rows.length >= RICH_LIMITS.tranche) break;
		const [name, pct, ...cond] = liText(li)
			.split(/\s\|\s/)
			.map((s) => s.trim());
		const m = (pct ?? '').match(PCT);
		const p = m ? Number(m[1]) : NaN;
		if (!name || !m || !(p > 0 && p <= 100)) continue;
		rows.push({ name, pct: pct!, p, cond: cond.length ? cond.join(' | ') : undefined });
	}
	if (!rows.length) return null;
	const max = Math.max(...rows.map((r) => r.p));
	const cols = rows.map((r) => {
		const step = Math.max(1, Math.round((r.p / max) * 20)) * 5;
		return h(
			'li',
			['tr'],
			[
				h('span', ['tr-p'], [txt(r.pct)]),
				h('span', ['tr-bar', `h${step}`], [], { ariaHidden: 'true' }),
				h('span', ['tr-n'], [txt(r.name)]),
				...(r.cond ? [h('span', ['tr-c'], [txt(r.cond)])] : [])
			]
		);
	});
	const title = titleOf(box);
	return h(
		'figure',
		['tranche-fig'],
		[...(title ? [h('figcaption', ['flow-cap'], [txt(title)])] : []), h('ol', ['tranche'], cols)]
	);
}

/** 그리지 못한 블록: 표식 div를 풀고 원래 내용(제목은 문단)으로 되돌린다 */
function unwrap(box: Element): ElementContent[] {
	return box.children.map((c) =>
		c.type === 'element' && hasClass(c, 'flow-title') ? h('p', null, c.children) : c
	);
}

const NUM_CELL = /^[$₩]?\d[\d,.]*\s?(%p?|bp|원|주|억|만원)?$/;
const SIGNED_CELL = /^[+−-]\s?[$₩]?\d[\d,.]*\s?(%p?|bp|원|억|만원)?$/;

/** 요소의 직계 텍스트 자식에서 `[[단어]]`를 배지로 바꾼다(허용 목록만, 자동 배지 없음) */
function badgeChildren(n: Element): void {
	if (n.tagName === 'code' || n.tagName === 'pre') return;
	for (let i = 0; i < n.children.length; i++) {
		const c = n.children[i];
		if (c.type !== 'text' || !c.value.includes('[[')) continue;
		const parts: ElementContent[] = [];
		let last = 0;
		for (const m of c.value.matchAll(/\[\[([^[\]]{1,12})\]\]/g)) {
			const word = m[1].trim();
			const cls = Object.hasOwn(BADGES, word) ? BADGES[word] : undefined;
			if (!cls) continue;
			if (m.index > last) parts.push(txt(c.value.slice(last, m.index)));
			parts.push(h('span', ['bd', cls], [txt(word)]));
			last = m.index + m[0].length;
		}
		if (!parts.length) continue;
		if (last < c.value.length) parts.push(txt(c.value.slice(last)));
		n.children.splice(i, 1, ...parts);
		i += parts.length - 1;
	}
}
function badgeTree(n: Element): void {
	visit(n, 'element', (e) => {
		if (e.tagName === 'code' || e.tagName === 'pre') return SKIP;
		badgeChildren(e);
	});
}

function toCallout(n: Element): void {
	const first = childEls(n, 'p')[0];
	const t0 = first?.children[0];
	if (!first || t0?.type !== 'text') return;
	const m = t0.value.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/);
	if (!m) return;
	t0.value = t0.value.slice(m[0].length);
	const kind = ALERTS[m[1]];
	const body = h('div', ['callout-body'], n.children);
	n.tagName = 'div';
	n.properties = { className: ['callout', kind] };
	n.children = [h('b', ['ic'], [txt(CALLOUT_ICON[kind])]), body];
}

function toTask(n: Element): void {
	const first = n.children[0];
	const holder = first?.type === 'element' && first.tagName === 'p' ? first : n;
	const t0 = holder.children[0];
	if (t0?.type !== 'text') return;
	const m = t0.value.match(/^\[( |x|X)\]\s+/);
	if (!m) return;
	t0.value = t0.value.slice(m[0].length);
	const done = m[1] !== ' ';
	n.properties.className = done ? ['task', 'done'] : ['task'];
	holder.children.unshift(
		h('span', ['ck'], [], { ariaHidden: 'true' }),
		h('span', ['sr'], [txt(done ? '완료: ' : '할 일: ')])
	);
}

function alignTable(n: Element): void {
	const rows: Element[] = [];
	for (const sec of childEls(n)) {
		if (sec.tagName === 'tr') rows.push(sec);
		else for (const r of childEls(sec, 'tr')) rows.push(r);
	}
	const body = rows.filter((r) =>
		r.children.some((c) => c.type === 'element' && c.tagName === 'td')
	);
	for (const r of body)
		for (const td of childEls(r, 'td')) {
			const only = td.children.length === 1 ? td.children[0] : null;
			const s = (only?.type === 'text' ? only.value : toString(td)).trim();
			const sg = SIGNED_CELL.test(s) ? signOf(s) : null;
			if (sg) td.properties.className = ['num', sg];
			else if (s === '—' || NUM_CELL.test(s)) td.properties.className = ['num'];
		}
	const head = rows.find((r) => r.children.some((c) => c.type === 'element' && c.tagName === 'th'));
	if (!head || !body.length) return;
	childEls(head, 'th').forEach((th, ci) => {
		const cells = body.map((r) => childEls(r)[ci]).filter((c): c is Element => !!c);
		if (cells.length && cells.every((c) => hasClass(c, 'num'))) th.properties.className = ['num'];
	});
}

/** 한 번의 순회로 모든 리치 변환을 한다(40KB 렌더 예산 FE-15: 순회를 여러 번 돌지 않는다) */
export function applyRich(tree: Root): void {
	visit(tree, 'element', (n, i, p) => {
		switch (n.tagName) {
			case 'code':
			case 'pre':
				return SKIP;
			case 'div': {
				const kind = hasClass(n, 'flow')
					? 'flow'
					: hasClass(n, 'kpi')
						? 'kpi'
						: hasClass(n, 'tranche')
							? 'tranche'
							: null;
				if (!kind || !p || i === undefined) break;
				const out = kind === 'flow' ? buildFlow(n) : kind === 'kpi' ? buildKpi(n) : buildTranche(n);
				if (out) {
					badgeTree(out);
					p.children[i] = out;
					return [SKIP, i + 1];
				}
				const back = unwrap(n);
				p.children.splice(i, 1, ...back);
				return i; // 풀어 놓은 원래 내용을 이어서 순회
			}
			case 'blockquote':
				toCallout(n);
				break;
			case 'li':
				toTask(n);
				break;
			case 'table':
				alignTable(n);
				break;
		}
		badgeChildren(n);
	});
}
