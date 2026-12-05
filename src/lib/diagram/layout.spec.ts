/** t479 흐름도 배치 엔진(순수 함수): 칸 폭 안에 들어가는지, 상자가 겹치지 않는지, 글이 줄지 않는지 */
import { describe, expect, it } from 'vitest';
import {
	DG,
	describeFlow,
	layoutChain,
	layoutFlow,
	orthoPath,
	textWidth,
	wrapText,
	type DLayout,
	type FlowItem
} from './layout';

const WIDTHS = [260, 300, 328, 390, 560, 720, 1000];

function inside(L: DLayout) {
	for (const n of L.nodes) {
		expect(n.x).toBeGreaterThanOrEqual(0);
		expect(n.x + n.w).toBeLessThanOrEqual(L.w);
		expect(n.y).toBeGreaterThanOrEqual(0);
		expect(n.y + n.h).toBeLessThanOrEqual(L.h);
	}
	for (const e of L.edges)
		for (const m of e.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) {
			expect(Number(m[1])).toBeGreaterThanOrEqual(0);
			expect(Number(m[1])).toBeLessThanOrEqual(L.w);
			expect(Number(m[2])).toBeLessThanOrEqual(L.h);
		}
}
function noOverlap(L: DLayout) {
	for (let i = 0; i < L.nodes.length; i++)
		for (let j = i + 1; j < L.nodes.length; j++) {
			const a = L.nodes[i];
			const b = L.nodes[j];
			const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
			expect(apart, `${a.lines.join('')} / ${b.lines.join('')}`).toBe(true);
		}
}

describe('글 폭·줄바꿈', () => {
	it('한글 1em, 그 밖 0.6em 어림(svgkit tw)', () => {
		expect(textWidth('가나', 13)).toBe(26);
		expect(textWidth('AB', 10)).toBeCloseTo(12);
	});
	it('단어 단위로 줄을 나누고, 넘치면 끝 줄을 …로 줄인다', () => {
		const w = wrapText('외국인 기관 동시 순매수 확인', 60, 13, 10);
		expect(w.lines.every((l) => textWidth(l, 13) <= 60)).toBe(true);
		expect(w.lines.join(' ')).toBe('외국인 기관 동시 순매수 확인');
		const c = wrapText('가'.repeat(40), 52, 13, 2);
		expect(c.cut).toBe(true);
		expect(c.lines).toHaveLength(2);
		expect(c.lines[1].endsWith('…')).toBe(true);
	});
});

describe('직교 연결선', () => {
	it('곧은 선은 M·L, 꺾이면 둥근 모서리(Q, r 8)', () => {
		expect(
			orthoPath([
				[10, 0],
				[10, 40]
			])
		).toBe('M10,0 L10,40');
		const d = orthoPath([
			[10, 0],
			[10, 20],
			[60, 20],
			[60, 50]
		]);
		expect(d).toContain('Q10,20 18,20');
		expect(d.match(/Q/g)).toHaveLength(2);
	});
});

const PLAN: FlowItem[] = [
	{ kind: 'step', title: '회차 예정일 도래', sub: '그날 마감 기준으로 판단', n: 1 },
	{
		kind: 'decision',
		title: '직전 매수가보다 낮음 또는 외국인·기관 동시 순매수?',
		branches: [
			{ label: '예', title: '그 회차 매수', accent: true },
			{ label: '아니오', title: '다음 주로 미룸', sub: '앞당기기·합치기 금지', end: true }
		]
	},
	{ kind: 'step', title: '매수 기록', n: 2 },
	{
		kind: 'decision',
		title: 'T 도달?',
		branches: [
			{ label: 'T 도달', title: '50% 매도', sub: 'P1' },
			{ label: '하락', title: '손절', end: true },
			{ label: '그 사이', title: '보유' }
		]
	},
	{ kind: 'step', title: '다음 점검', end: true }
];

describe('세로 흐름도(단계·분기)', () => {
	it.each(WIDTHS)('폭 %ipx: 칸 안, 상자 겹침 없음, 위→아래 순서', (w) => {
		const L = layoutFlow(PLAN, w);
		expect(L.w).toBe(Math.max(DG.minW, w));
		inside(L);
		noOverlap(L);
		const spine = L.nodes.filter((n) => n.tag || n.shape === 'diamond');
		for (let i = 1; i < spine.length; i++) expect(spine[i].y).toBeGreaterThan(spine[i - 1].y);
		// 글은 줄지 않는다(이 정도 길이는 어느 폭에서도)
		expect(L.nodes.some((n) => n.full)).toBe(false);
	});
	it.each(WIDTHS)(
		'폭 %ipx: 마름모 글은 가장 위·아래 줄에서도 마름모 안, 높이는 글에 맞춤(과하게 크지 않음)',
		(w) => {
			for (const n of layoutFlow(PLAN, w).nodes.filter((x) => x.shape === 'diamond')) {
				const T = n.lines.length * DG.lh;
				const avail = n.w * (1 - T / 2 / (n.h / 2));
				const tw = Math.max(...n.lines.map((l) => textWidth(l, DG.title)));
				expect(avail).toBeGreaterThanOrEqual(tw);
				expect(n.h).toBeLessThanOrEqual(T + 140);
			}
		}
	);
	it('넓으면 갈래를 옆으로(선 위 라벨), 좁으면 아래로 쌓는다(상자 위 글자)', () => {
		const wide = layoutFlow(PLAN, 1000);
		expect(wide.labels.map((l) => l.text)).toEqual(['예', '아니오', 'T 도달', '하락', '그 사이']);
		expect(wide.nodes.some((n) => n.cap)).toBe(false);
		const narrow = layoutFlow(PLAN, 328);
		expect(narrow.labels).toHaveLength(0);
		expect(narrow.nodes.filter((n) => n.cap).map((n) => n.cap)).toEqual([
			'예',
			'아니오',
			'T 도달',
			'하락',
			'그 사이'
		]);
	});
	it('끝 갈래는 타원·합류하지 않고, 이어지는 갈래가 둘 이상이면 합류 점', () => {
		const L = layoutFlow(PLAN, 1000);
		expect(L.nodes.filter((n) => n.shape === 'oval').map((n) => n.lines.join(''))).toEqual([
			'다음 주로 미룸',
			'손절',
			'다음 점검'
		]);
		expect(L.dots).toHaveLength(1);
		expect(L.legend!.items.flat().map((i) => i.text)).toEqual([
			'단계',
			'분기(조건)',
			'끝',
			'합류',
			'핵심'
		]);
	});
	it('설명은 아주 길어도 8줄까지 보이고, 넘치면 상자에 전체 글(툴팁)', () => {
		const L = layoutFlow([{ kind: 'step', title: '가', sub: '나'.repeat(400) }], 320);
		expect(L.nodes[0].sub).toHaveLength(DG.maxSubLines);
		expect(L.nodes[0].full).toContain('나'.repeat(400));
	});
	it('describeFlow: 화면 읽기용 한 줄(번호·분기·끝)', () => {
		expect(describeFlow(PLAN.slice(0, 2))).toBe(
			'1. 회차 예정일 도래 — 그날 마감 기준으로 판단 → 분기 「직전 매수가보다 낮음 또는 외국인·기관 동시 순매수?」: 예 → 그 회차 매수, 아니오 → 다음 주로 미룸 — 앞당기기·합치기 금지(끝)'
		);
	});
});

describe('가로 흐름(A → B → C)', () => {
	const labels = [
		'시가 5,619.51(+1.83%)',
		'고가 5,682.55(+2.98%)',
		'저가 5,200.10(-5.60%)',
		'종가 5,241.55(-5.01%)'
	];
	it.each(WIDTHS)('폭 %ipx: 칸 안, 겹침 없음, 글 그대로', (w) => {
		const L = layoutChain(labels, w);
		inside(L);
		noOverlap(L);
		expect(L.nodes.map((n) => n.lines.join(' ').replace(/ /g, ''))).toEqual(
			labels.map((l) => l.replace(/ /g, ''))
		);
		if (w >= 300)
			expect(L.nodes.every((n) => n.lines.join(' ') === labels[L.nodes.indexOf(n)])).toBe(true);
		expect(L.edges).toHaveLength(labels.length - 1);
		expect(L.nodes.filter((n) => n.accent)).toHaveLength(1);
	});
	it('넓으면 한 줄, 좁으면 여러 줄로 접는다', () => {
		expect(new Set(layoutChain(labels, 1000).nodes.map((n) => n.y)).size).toBe(1);
		expect(new Set(layoutChain(labels, 300).nodes.map((n) => n.y)).size).toBeGreaterThan(1);
	});
	it('60자 마디도 가장 좁은 폭에서 줄지 않는다', () => {
		const L = layoutChain(['가'.repeat(60), '나'.repeat(60)], 260);
		expect(L.nodes.some((n) => n.full)).toBe(false);
	});
});
