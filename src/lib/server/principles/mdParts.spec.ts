import { describe, expect, it } from 'vitest';
import { changedSectionKeys, SPLIT_B_PRE_TITLE } from '$lib/principles/doc';
import { renderReport } from '$lib/server/markdown/render';
import {
	BHEAD_MEMO_MAX,
	bHeadMemoSize,
	bHeadOf,
	bHeadOfVersion,
	clearBHeadMemo,
	mdPartsTokens
} from './mdParts';
import { MAX_REPORT_BYTES } from '$lib/server/markdown/render';
import { RICH_CONTAINERS } from '$lib/server/markdown/richClasses';
import { shapePrinciplesDoc } from './shape';

// 코드 리뷰 F3-4 Nit-2(evidence/f34-bpre.txt, specs/pcrbf34.spec.ts)의 110가지 H1 형태
const A_FORMS = [
	'# A. 요약',
	'#  A. 요약',
	'   # A. 요약',
	'# **A.** 요약',
	'A. 요약\n=====',
	'# A) 요약',
	'# A.요약',
	'# A . 요약',
	'# A. 요약 #',
	'# 🅰 A. 요약'
];
const B_FORMS = [
	'# B. 상세 근거',
	'#  B. 상세',
	'   # B. 상세',
	'# **B.** 상세',
	'B. 상세\n=====',
	'# B) 상세',
	'# B.상세',
	'# B . 상세',
	'# B. 상세 #',
	'#\tB. 상세',
	'# _B._ 상세'
];

describe('bHeadOf: A/B 분리 판정이 렌더러와 같다(F3-4 Nit-2)', () => {
	it('110가지 H1 형태: 분리 여부가 renderReport().hasSplit과 같고, 머리말만 바꾸면 그 절(part-2)만 바뀜', () => {
		const bad: string[] = [];
		for (const af of A_FORMS)
			for (const bf of B_FORMS) {
				const mk = (pre: string) =>
					`${af}\n\n## 1. 첫 절\n\nA본문\n\n${bf}\n\n${pre}\n\n## 2. 둘째\n\nB본문\n`;
				const m1 = mk('머리말 하나');
				const m2 = mk('머리말 둘');
				const split = renderReport(m1).hasSplit;
				const ch = changedSectionKeys(m2, m1, bHeadOf);
				const d = shapePrinciplesDoc(renderReport(m2), { changed: ch });
				const marked = d.sections.filter((s) => s.changed).map((s) => s.id);
				const bPre = d.sections.find((s) => s.title === SPLIT_B_PRE_TITLE);
				const ok =
					(bHeadOf(m1) !== null) === split &&
					(split ? bPre?.changed === true && marked.length === 1 : marked.length <= 1);
				if (!ok)
					bad.push(`${JSON.stringify(af)} | ${JSON.stringify(bf)} split=${split} marked=${marked}`);
			}
		expect(bad).toEqual([]);
	});
	it('블록 안 H1(닫힌 컨테이너·인용·목록·코드)은 표식이 아니다 — 닫히지 않은 리치 블록 안은 최상위(렌더러 M-1)', () => {
		const cases = [
			'# A. 요약\n\n::: callout\n# B. x\n:::\n\n## 1. a',
			'# A. 요약\n\n::: details 더\n# B. x\n:::\n',
			'# A. 요약\n\n> # B. x\n',
			'# A. 요약\n\n- # B. x\n',
			'# A. 요약\n\n```\n# B. x\n```\n',
			'# A. 요약\n\n    # B. x\n',
			'# A. 요약\n\n::: flow 흐름\n# B. x\n\n## 1. a',
			'# A. 요약\n\n# B. 상세\n\n머리\n',
			'# B. 먼저\n\n# A. 다음\n\n## 1. a',
			'# 제목\n\n# B. x\n'
		];
		for (const md of cases)
			expect(bHeadOf(md) !== null, JSON.stringify(md)).toBe(renderReport(md).hasSplit);
	});
	it('줄 범위: ATX는 한 줄, setext는 밑줄까지(\\r\\n도 같은 줄 번호)', () => {
		expect(bHeadOf('# A. a\n\n## 1. x\n\n# B. b\n\ny')).toEqual({ start: 4, end: 5 });
		expect(bHeadOf('# A. a\n\nB. b\n===\n\ny')).toEqual({ start: 2, end: 4 });
		expect(bHeadOf('# A. a\r\n\r\n# B. b\r\n')).toEqual({ start: 2, end: 3 });
		expect(bHeadOf('## 1. a\n\n# B. b')).toBeNull();
	});
});

// tip4 리뷰 Nit-3: 컨테이너 모든 형태를 렌더러와 mdParts에 함께 돌려 판정이 갈라지면 실패(드리프트 시험).
// 렌더러 쪽 규칙(callout 종류·details 제목·닫히지 않은 리치 블록·리치 블록 그림 성공/실패)이 바뀌면 여기서 잡힌다.
const RICH_BODIES: Record<string, string[]> = {
	flow: ['', '- 매수 → 확인', '- a\n- b\n\n- c', '그냥 문단'],
	kpi: ['', '- 수익률: +3.2%\n- 평단: 52,300원', '- 콜론 없음'],
	tranche: ['', '- 1회차 | 10%\n- 2회차 | 20%', '- 비율 없음']
};
function containerForms(): { open: string; bodies: string[] }[] {
	const forms: { open: string; bodies: string[] }[] = [];
	for (const o of [
		'::: callout',
		'::: callout warn',
		'::: callout err',
		'::: callout info',
		'::: callout  warn  ',
		':::callout',
		'::: callout tip',
		'::: callout note',
		'::: callout warn extra',
		'::: callouts',
		'::: details',
		'::: details 더 보기',
		':::details',
		'::: detail',
		'::: foo',
		'::: warn'
	])
		forms.push({ open: o, bodies: [''] });
	for (const [name, bodies] of Object.entries(RICH_BODIES))
		for (const o of [`::: ${name}`, `::: ${name} 제목`, `:::${name}`, `::: ${name}s`])
			forms.push({ open: o, bodies });
	return forms;
}
const CLOSERS = [':::', '::::', ' :::', null]; // null = 닫지 않음(문서·상위 블록 끝까지)

describe('드리프트: 컨테이너 형태 × 닫기 × 위치 — 분리 판정이 renderReport와 같다(tip4 Nit-3)', () => {
	it('모든 형태', () => {
		const bad: string[] = [];
		let n = 0;
		const check = (md: string) => {
			n++;
			const r = renderReport(md).hasSplit;
			if ((bHeadOf(md) !== null) !== r) bad.push(`${JSON.stringify(md)} render=${r}`);
		};
		for (const { open, bodies } of containerForms())
			for (const body of bodies)
				for (const close of CLOSERS)
					for (const colons of [0, 1]) {
						const op = colons ? open.replace(/^:::/, '::::') : open;
						const cl = close === null ? '' : `${close}\n`;
						const inner = (b: string) => (body ? `${body}\n\n${b}` : b);
						// B H1이 블록 안 / 블록 뒤(닫히지 않은 블록이 삼키는지) / 블록 안 목록 뒤
						check(`# A. 요약\n\n## 1. a\n\nq\n\n${op}\n${inner('# B. x')}\n${cl}\n## 2. b\n`);
						check(`# A. 요약\n\n## 1. a\n\n${op}\n${inner('y')}\n${cl}\n# B. 상세\n\n## 2. b\n`);
						// 다른 블록 안에 놓인 컨테이너(인용·callout·리치 안 리치)
						check(`# A. 요약\n\n> ${op}\n> # B. x\n> ${close ?? ''}\n\n## 2. b\n`);
						check(`# A. 요약\n\n:::: callout\n${op}\n${inner('# B. x')}\n${cl}::::\n\n## 2. b\n`);
						check(`# A. 요약\n\n::::: kpi\n${op}\n${inner('# B. x')}\n${cl}:::::\n\n## 2. b\n`);
					}
		expect(n).toBeGreaterThan(1500);
		expect(bad).toEqual([]);
	});
	it('모든 형태: 블록으로 보는지(이름·검사·닫힘)가 렌더러와 같다 — 렌더러는 블록이 아니면 여는 줄을 글자로 남긴다', () => {
		// mdParts 쪽: 컨테이너 토큰이 있고, 리치 블록이면 닫는 줄을 찾았어야(render.ts markUnclosed) 블록
		const mdBlock = (md: string) => {
			const ts = mdPartsTokens(md);
			const i = ts.findIndex((t) => /^container_.*_open$/.test(t.type));
			if (i < 0) return false;
			const name = ts[i].type.slice('container_'.length, -'_open'.length);
			if (!(RICH_CONTAINERS as readonly string[]).includes(name)) return true;
			let d = 0;
			for (let j = i; j < ts.length; j++) {
				d += ts[j].nesting;
				if (d === 0)
					return /^:{3,}$/.test(ts[j].markup) && ts[j].markup.length >= ts[i].markup.length;
			}
			return false;
		};
		const bad: string[] = [];
		for (const { open, bodies } of containerForms())
			for (const body of bodies)
				for (const close of CLOSERS)
					for (const colons of [0, 1]) {
						const op = colons ? open.replace(/^:::/, '::::') : open;
						const md = `${op}\n${body || 'y'}\n${close === null ? '' : `${close}\n`}`;
						const r = renderReport(md);
						const rBlock = !`${r.a}${r.b}`.includes(op.trim()); // 여는 줄이 글자로 남았는가
						if (rBlock !== mdBlock(md)) bad.push(`${JSON.stringify(md)} render=${rBlock}`);
					}
		expect(bad).toEqual([]);
	});
	it('리뷰 Nit-2 재현: 닫힌 kpi 안 H1(그림 실패로 풀림) — 렌더러가 분리하면 bHeadOf도 같은 줄', () => {
		const md = '# A. 요약\n\n## 1. a\n\nq\n\n::: kpi\n# B. x\n:::\n\n## 2. b';
		expect(renderReport(md).hasSplit).toBe(true);
		expect(bHeadOf(md)).toEqual({ start: 7, end: 8 });
		// 그림이 그려지는 kpi(첫 목록만 그림, 나머지 자식은 그 자리)도 같다
		const ok = '# A. 요약\n\n::: kpi\n- 수익률: 1%\n\n# B. x\n:::\n\n## 2. b';
		expect(renderReport(ok).hasSplit).toBe(true);
		expect(bHeadOf(ok)).toEqual({ start: 5, end: 6 });
	});
});

describe('bHeadOf 비용(tip4 리뷰 L-4)', () => {
	it('렌더러 크기 상한을 넘으면 파싱 없이 null(렌더러도 폴백)', () => {
		const md = `# A. a\n\n# B. b\n\n${'x'.repeat(MAX_REPORT_BYTES)}`;
		expect(renderReport(md).fallback).toBe('too-large');
		expect(bHeadOf(md)).toBeNull();
		const under = `# A. a\n\n# B. b\n\n${'x'.repeat(MAX_REPORT_BYTES - 100)}`;
		expect(renderReport(under).hasSplit).toBe(true);
		expect(bHeadOf(under)).not.toBeNull();
	});
	it('H1 후보 줄이 둘 미만이면 파싱하지 않아도 null(렌더러도 분리 없음)', () => {
		for (const md of ['## 1. a\n\nb', '# A. a\n\n## B. b', 'x\n===\n\n## B', '  # A. a'])
			expect(bHeadOf(md), md).toBe(renderReport(md).hasSplit ? bHeadOf(md) : null);
	});
	it('판 id 메모: 결과가 bHeadOf와 같고, 같은 id에 다른 원문이면 다시 계산, 크기는 상한까지', () => {
		clearBHeadMemo();
		const a = '# A. a\n\n# B. b\n';
		const b = '# A. a\n\n## 1. x\n\n# B. b\n';
		expect(bHeadOfVersion('v1', a)).toEqual(bHeadOf(a));
		expect(bHeadOfVersion('v1', a)).toEqual(bHeadOf(a));
		expect(bHeadOfVersion('v1', b)).toEqual(bHeadOf(b));
		expect(bHeadOfVersion('v1', '## x')).toBeNull();
		for (let i = 0; i < BHEAD_MEMO_MAX * 2; i++) bHeadOfVersion(`k${i}`, a);
		expect(bHeadMemoSize()).toBe(BHEAD_MEMO_MAX);
		clearBHeadMemo();
	});
});

describe('블록 파서 + 제목만 인라인(후속 4 L-4): 제목 인라인 형태도 렌더러와 같다', () => {
	// 인라인 단계를 건너뛰므로 H1 글자 계산(parseInline + 참조 env)이 전체 파싱과 어긋나면 여기서 잡힌다
	const HEADS = [
		'B. 상세',
		'**B.** 상세',
		'`B.` 상세',
		'B\\. 상세',
		'\\B. 상세',
		'[B. 상세](https://e.x)',
		'[B. 상세][r]',
		'[B. 상세]',
		'![B. 그림](https://e.x/i.png) B. 뒤',
		'![x](https://e.x/i.png)B. 붙음',
		'&#66;. 상세',
		'&amp;B. 상세',
		'<b>B.</b> 상세',
		'*B*. 상세',
		'~~B.~~ 상세',
		'B.  \n 상세',
		'[B. x][missing]'
	];
	const REFS = [
		'',
		'\n\n[r]: https://e.x',
		'\n\n[B. 상세]: https://e.x',
		'\n\n[r]: https://e.x "t"'
	];
	it('제목 형태 × 참조 정의 위치(앞·뒤·없음) × B 위치', () => {
		const bad: string[] = [];
		let n = 0;
		for (const h of HEADS)
			for (const ref of REFS)
				for (const refFirst of [false, true]) {
					const body = `# A. 요약\n\n## 1. a\n\nx\n\n# ${h}\n\n## 2. b\n\ny`;
					const md = refFirst ? `${ref.trim()}\n\n${body}` : body + ref;
					n++;
					const r = renderReport(md).hasSplit;
					const got = bHeadOf(md);
					if ((got !== null) !== r) bad.push(`${JSON.stringify(md)} render=${r}`);
					// 분리면 줄 범위는 '# ' 제목 줄
					if (got && md.split('\n')[got.start] !== `# ${h.split('\n')[0]}`)
						bad.push(`line ${JSON.stringify(md)} ${JSON.stringify(got)}`);
				}
		expect(n).toBe(HEADS.length * REFS.length * 2);
		expect(bad).toEqual([]);
	});
	it('문단·표 칸의 인라인 토큰은 만들지 않는다(비용), 제목 글자만 따로 계산', () => {
		const ts = mdPartsTokens(
			'# A. a\n\n[x](http://e.x) **b**\n\n| a | b |\n|---|---|\n| [c](http://e.x) | d |\n'
		);
		const inl = ts.filter((t) => t.type === 'inline');
		expect(inl.length).toBeGreaterThan(2);
		expect(inl.every((t) => !t.children || t.children.length === 0)).toBe(true);
	});
});
