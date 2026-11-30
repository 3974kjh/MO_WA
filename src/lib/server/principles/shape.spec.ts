import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { describe, expect, it } from 'vitest';
import { GLOSSARY } from '$lib/content/glossary';
import {
	FIXTURE_PRINCIPLES_CURRENT,
	FIXTURE_PRINCIPLES_OLD,
	withRichBlock
} from '$lib/fixtures/principles';
import { renderPlainText } from '$lib/server/markdown/plainText';
import { renderReport } from '$lib/server/markdown/render';
import { sanitizedTopLevelSlices } from '$lib/server/markdown/cacheSlices';
import { changedSectionKeys } from '$lib/principles/doc';
import { bHeadOf } from './mdParts';
import { SPLIT_B_PRE_TITLE, profileAppendix, shapePrinciplesDoc } from './shape';

const tags = (h: string, t: string) => [
	(h.match(new RegExp(`<${t}[\\s>]`, 'g')) ?? []).length,
	(h.match(new RegExp(`</${t}>`, 'g')) ?? []).length
];
const balanced = (h: string) =>
	['ul', 'ol', 'li', 'p', 'blockquote', 'details', 'pre'].every((t) => {
		const [o, c] = tags(h, t);
		return o === c;
	});

describe('IP-1 본문 절 나누기(렌더 캐시 조각, 새 태그 없음)', () => {
	it('렌더 캐시: sec-1~12 + 부록, 조각마다 태그 균형, h2는 조각 밖으로', () => {
		const doc = shapePrinciplesDoc(renderReport(FIXTURE_PRINCIPLES_OLD), { changed: ['8'] });
		expect(doc.plain).toBe(false);
		expect(doc.sections.map((s) => s.id)).toEqual([
			...Array.from({ length: 12 }, (_, i) => `sec-${i + 1}`),
			'appendix-profile'
		]);
		expect(doc.memo).not.toBeNull();
		for (const s of doc.sections) {
			expect(s.body.a).not.toMatch(/<h2/);
			expect(balanced(s.body.a)).toBe(true);
		}
		expect(doc.sections.find((s) => s.id === 'sec-8')?.changed).toBe(true);
		expect(doc.sections.find((s) => s.id === 'sec-1')).toMatchObject({
			title: '투자 철학 (기본 전제)',
			short: '투자 철학',
			n: 1
		});
	});
	it('중첩(인용) 안의 h2는 자르지 않음, 제목 맨 앞 장식 이모지만 빼고 본문 글자는 그대로(L-1)', () => {
		const html =
			'<blockquote>\n<h2 id="h-x">안쪽</h2>\n</blockquote>\n<h2 id="h-1">📌 1. 가</h2>\n<p>본문 📜 ✅ 분할 매수 / ❌ 몰빵 매수 ⚠ ➡ ©</p>\n';
		const doc = shapePrinciplesDoc({ a: html, b: '', hasSplit: false, toc: [] } as never);
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1']);
		expect(doc.memo?.body.a).toContain('안쪽');
		expect(doc.sections[0].title).toBe('가');
		expect(doc.sections[0].body.a).toBe('<p>본문 📜 ✅ 분할 매수 / ❌ 몰빵 매수 ⚠ ➡ ©</p>');
	});
	it('L-1: 코드·표 안의 기호도 그대로', () => {
		const r = renderReport(
			'## 1. 가\n\n| 구분 | 방식 |\n|---|---|\n| ✅ | 분할 매수 |\n| ❌ | 몰빵 매수 |\n\n```\n⚠ ☑ ™ ®\n```\n'
		);
		const a = String(shapePrinciplesDoc(r).sections[0].body.a);
		for (const sym of ['✅', '❌', '⚠', '☑', '™', '®']) expect(a).toContain(sym);
	});
	it('평문 대체(캐시 없음): `<p>## ` 경계로 나누고 문서 제목 줄은 뺌', () => {
		const doc = shapePrinciplesDoc(renderPlainText(FIXTURE_PRINCIPLES_OLD));
		expect(doc.plain).toBe(true);
		expect(doc.sections.map((s) => s.id).slice(0, 3)).toEqual(['sec-1', 'sec-2', 'sec-3']);
		expect(doc.sections.at(-1)?.id).toBe('appendix-profile');
		expect(doc.memo?.body.a).not.toContain('# 나의');
		for (const s of doc.sections) expect(balanced(s.body.a)).toBe(true);
	});
	it('부록: 매매일지 템플릿 하위 제목부터는 뺌(캐시·평문 모두)', () => {
		for (const r of [
			renderReport(FIXTURE_PRINCIPLES_OLD),
			renderPlainText(FIXTURE_PRINCIPLES_OLD)
		]) {
			const a = profileAppendix(r)?.section;
			expect(a?.id).toBe('appendix-profile');
			expect(a?.body.a).toContain('성향');
			expect(a?.body.a).not.toContain('매매일지 템플릿');
			expect(a?.body.a).not.toContain('부록에서는 빠지는');
			// 같은 절을 전체 분할로 얻은 것과 매매일지 앞까지 같다
			const full = shapePrinciplesDoc(r).sections.find((s) => s.kind === 'appendix')!;
			// (부록 조각의 id에는 apx- 접두가 붙는다 — Info-9)
			const unprefixed = String(a?.body.a).replaceAll('id="apx-', 'id="');
			expect(String(full.body.a).startsWith(unprefixed.slice(0, 200))).toBe(true);
		}
	});
	it('Info-8: A/B 분리(## A-/## B-)면 B 절도 나온다 — 글자 손실 없음', () => {
		const md =
			'## A-1 요약\n\n가나다\n\n## A-2 핵심\n\n라마\n\n## B-1 근거\n\n바사아\n\n### 세부\n\n자차';
		const r = renderReport(md);
		expect(r.hasSplit).toBe(true);
		const doc = shapePrinciplesDoc(r);
		expect(doc.sections.map((s) => s.title)).toEqual(['A-1 요약', 'A-2 핵심', 'B-1 근거']);
		const all = doc.sections.map((s) => visibleText(String(s.body.a))).join('|');
		for (const w of ['가나다', '라마', '바사아', '세부', '자차']) expect(all).toContain(w);
		expect(new Set(doc.sections.map((s) => s.id)).size).toBe(3);
	});
	it('Info-8: # A. 요약 / # B. 상세 근거 형이면 B 머리말은 "B. 상세 근거" 절, 이어지는 번호 절도 나온다', () => {
		const md =
			'# A. 요약\n\n머리 글\n\n## 1. 첫 절\n\n하나\n\n# B. 상세 근거\n\nB 머리말 글\n\n## 2. 근거 절\n\n둘\n\n| 구분 | 값 |\n|---|---|\n| x | 1 |';
		const r = renderReport(md);
		expect(r.hasSplit).toBe(true);
		const doc = shapePrinciplesDoc(r);
		expect(doc.memo && visibleText(String(doc.memo.body.a))).toContain('머리');
		expect(doc.sections.map((s) => [s.id, s.title])).toEqual([
			['sec-1', '첫 절'],
			['part-2', SPLIT_B_PRE_TITLE],
			['sec-2', '근거 절']
		]);
		expect(visibleText(String(doc.sections[1].body.a))).toContain('머리말');
		expect(String(doc.sections[2].body.a)).toContain('class="tbl-wrap"'); // B 쪽 서식도 그대로
		// 조각을 이으면 a + b(h2 제외)와 같다 — 글자·서식 손실 없음
		const joined = [doc.memo!.body.a, ...doc.sections.map((s) => s.body.a)].map(String).join('');
		expect(squash(joined)).toBe(
			squash(cacheWithoutTopH2(String(r.a)) + cacheWithoutTopH2(String(r.b)))
		);
	});
	it('후속 3 리뷰 Info-2: B 머리말만 고치면 그 절만 바뀜 표시(원문 비교 키 = 절 키)', () => {
		const md = (pre: string) =>
			`# A. 요약\n\n머리\n\n## 1. 첫 절\n\n하나\n\n# B. 상세 근거\n\n${pre}\n\n## 2. 근거 절\n\n둘`;
		const changed = changedSectionKeys(md('B 머리말'), md('B 머리말 고침'), bHeadOf);
		const doc = shapePrinciplesDoc(renderReport(md('B 머리말')), { changed });
		expect(doc.sections.map((s) => [s.title, s.changed])).toEqual([
			['첫 절', false],
			[SPLIT_B_PRE_TITLE, true],
			['근거 절', false]
		]);
	});
	it('F3-4 Info-1: 분리 문서에 `## B. 상세 근거` 절을 직접 써도 그 절만 바꾸면 머리말 절은 바뀜이 아니다', () => {
		const md = (body: string) =>
			`# A. 요약\n\n## 1. x\n\na\n\n# B. 상세 근거\n\n머리\n\n## B. 상세 근거\n\n${body}\n`;
		const changed = changedSectionKeys(md('본문2'), md('본문1'), bHeadOf);
		const doc = shapePrinciplesDoc(renderReport(md('본문2')), { changed });
		expect(doc.sections.map((s) => [s.id, s.changed])).toEqual([
			['sec-1', false],
			['part-2', false],
			['part-3', false]
		]);
		const c2 = changedSectionKeys(md('본문1').replace('머리', '머리 고침'), md('본문1'), bHeadOf);
		const d2 = shapePrinciplesDoc(renderReport(md('본문1').replace('머리', '머리 고침')), {
			changed: c2
		});
		expect(d2.sections.map((s) => [s.id, s.changed])).toEqual([
			['sec-1', false],
			['part-2', true],
			['part-3', false]
		]);
	});
	it('Info-8: 분리 없는 문서는 예전과 같다(b 무시 경로 없음)', () => {
		const r = renderReport('## 1. a\n\nx\n\n## B-1 b\n\ny');
		expect(r.hasSplit).toBe(false);
		expect(shapePrinciplesDoc(r).sections.map((s) => s.id)).toEqual(['sec-1', 'part-2']);
	});
	it('Info-9: 다른 판의 부록 조각 id는 apx- 접두 — 현행 본문 h3 id와 겹치지 않고, 조각 안 #링크도 따라간다', () => {
		const cur = renderReport('## 1. 원칙\n\n### 손절 기준\n\nx');
		const old = renderReport(
			'## 1. 원칙\n\n### 손절 기준\n\ny\n\n## 투자 성향 분석\n\n### 손절 기준\n\n[위로](#h-손절-기준-2) z'
		);
		const doc = shapePrinciplesDoc(cur);
		const apx = profileAppendix(old)!.section;
		const ids = (h: string) => [...h.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
		const curIds = doc.sections.flatMap((s) => ids(String(s.body.a)));
		const apxIds = ids(String(apx.body.a));
		expect(curIds).toEqual(['h-손절-기준']);
		expect(apxIds).toEqual(['apx-h-손절-기준-2']);
		// 렌더러는 #조각을 퍼센트 인코딩 — 접두사만 앞에 붙는다
		expect(String(apx.body.a)).toContain(`href="#apx-${encodeURIComponent('h-손절-기준-2')}"`);
		// 같은 제목·같은 slug여도(각 판 첫 h3) 겹치지 않는다
		const old2 = renderReport('## 투자 성향 분석\n\n### 손절 기준\n\nq');
		expect(ids(String(profileAppendix(old2)!.section.body.a))).toEqual(['apx-h-손절-기준']);
		// 현행 문서 쪽(shapePrinciplesDoc)은 접두 없음
		expect(String(shapePrinciplesDoc(old).sections[0].body.a)).toContain('id="h-손절-기준"');
	});
	it('Info-9: idPrefix 형식 검사 — 안전한 글자만, id·href 값 말고는 그대로', () => {
		const r = renderReport('## 1. a\n\n### b\n\n[ext](https://example.com) [in](#h-b)');
		const sl = sanitizedTopLevelSlices(r.a);
		for (const bad of ['', 'x', 'A-', 'a"-', 'a b-', '-', 'apx_', 'a'.repeat(20) + '-'])
			expect(() => sl.slice(0, 99, { idPrefix: bad })).toThrow();
		const pre = String(sl.slice(0, 99, { idPrefix: 'apx-' }));
		const plain = String(sl.slice(0, 99));
		expect(pre.replaceAll('apx-', '')).toBe(plain);
		expect(pre).toContain('href="https://example.com"');
		expect(pre).toContain('href="#apx-h-b"');
		// 원본 트리는 바뀌지 않는다(복제본에서만)
		expect(String(sl.slice(0, 99))).toBe(plain);
		// 리치 블록·픽스처 전체: 접두사를 빼면 바이트까지 같다(클래스·속성·구조 그대로)
		for (const md of [RICH_MD, FIXTURE_PRINCIPLES_OLD]) {
			const s2 = sanitizedTopLevelSlices(renderReport(md).a);
			const n = s2.children.length;
			expect(String(s2.slice(0, n, { idPrefix: 'apx-' })).replaceAll('apx-', '')).toBe(
				String(s2.slice(0, n))
			);
		}
	});
	it('번호 절 중복 → 뒤의 것은 part-k(앵커 중복 없음)', () => {
		const doc = shapePrinciplesDoc(renderReport('## 1. a\nx\n\n## 1. b\ny'));
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1', 'part-2']);
	});
});

/** 캐시에서 최상위 h2만 뺀 것(파서로 — 픽스처에는 속성 속 태그 글자 없음) */
function cacheWithoutTopH2(html: string): string {
	const root = fromHtml(html, { fragment: true });
	root.children = root.children.filter((n) => !(n.type === 'element' && n.tagName === 'h2'));
	return toHtml(root);
}
const joinedHtml = (doc: ReturnType<typeof shapePrinciplesDoc>) =>
	[doc.memo?.body.a ?? '', ...doc.sections.map((s) => s.body.a)].join('');
const squash = (h: string) => h.replace(/>\s+</g, '><').trim();
const classesOf = (h: string) => [...h.matchAll(/\sclass="([^"]*)"/g)].map((m) => m[1]).sort();
const attrsOf = (h: string) =>
	[
		...h.matchAll(
			/\s(aria-hidden|role|id|href|title|alt|src|target|rel|tabindex|data-gloss)="([^"]*)"/g
		)
	]
		.map((m) => `${m[1]}=${m[2]}`)
		.sort();

/** R-FMT-14 리치 블록 전부(BODY_MD_DESCRIPTION 문법) — 실제 렌더러로 캐시를 만든다 */
const RICH_MD = [
	'> 개정 메모',
	'',
	'## 1. 표·리치 블록',
	'',
	'| 구분 | 1회차 | 2회차 |',
	'|---|---|---|',
	'| 비중 | 30% | 70% |',
	'',
	'> [!WARNING]',
	'> 신용 금지',
	'',
	':::kpi',
	'- 목표: +30% · 예시',
	'- 손절: −8% · 단기',
	':::',
	'',
	':::tranche 분할',
	'- 1회차 | 30% | 조건',
	'- 2회차 | 70% | 조건',
	':::',
	'',
	'## 2. 흐름·배지·체크',
	'',
	':::flow 절차',
	'- 확인 | 설명',
	'- ! 매수 | 설명',
	':::',
	'',
	'[[매수]] [[룰상 금지]] [[완료]]',
	'',
	'- [ ] 체크',
	'- [x] 완료',
	'',
	'> [!NOTE]',
	'> 참고 [링크](https://example.com "제목")',
	'',
	'### 하위 제목',
	'',
	'끝 ✅ ❌ ⚠'
].join('\n');

describe('IP-1 M-2: 렌더 캐시 조각은 서식(클래스·속성)까지 캐시와 같다(재살균 없음)', () => {
	it('리치 블록: 이어 붙인 조각 = 캐시(최상위 h2 제외), 클래스·속성 목록 동일', () => {
		const r = renderReport(RICH_MD);
		const doc = shapePrinciplesDoc(r);
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1', 'sec-2']);
		const joined = joinedHtml(doc);
		const want = cacheWithoutTopH2(String(r.a));
		expect(squash(joined)).toBe(squash(want));
		expect(classesOf(joined)).toEqual(classesOf(want));
		expect(attrsOf(joined)).toEqual(attrsOf(want));
		// 리뷰 class-loss 목록이 실제로 들어 있는지(픽스처가 리치 블록을 만들었는지)
		for (const c of [
			'tbl-wrap',
			'tbl',
			'callout',
			'kpi-wrap',
			'k-v up',
			'k-v down',
			'tranche',
			'tr-bar',
			'flow',
			'fs',
			'bd buy',
			'task',
			'task done',
			'ck',
			'sr'
		])
			expect(
				classesOf(joined).some((x) => x === c || x.startsWith(c + ' ') || x.split(' ').includes(c)),
				c
			).toBe(true);
		expect(joined).toMatch(/<dl class="kpi[^"]*"><div class="k"><dt class="k-l">/);
		expect(joined).toContain('aria-hidden="true"');
	});
	it('픽스처 원칙 문서: 이어 붙인 조각 = 캐시(최상위 h2 제외), h3 id까지', () => {
		for (const [md, opts] of [
			[FIXTURE_PRINCIPLES_OLD, {}],
			[withRichBlock(FIXTURE_PRINCIPLES_CURRENT), {}],
			[withRichBlock(FIXTURE_PRINCIPLES_CURRENT), { glossary: GLOSSARY }]
		] as const) {
			const r = renderReport(md, opts);
			const doc = shapePrinciplesDoc(r);
			expect(squash(joinedHtml(doc))).toBe(squash(cacheWithoutTopH2(String(r.a))));
		}
	});
	it('부록 조각도 서식 유지(같은 헬퍼, 하위 제목 앞까지)', () => {
		const md =
			RICH_MD +
			'\n\n## 투자 성향 분석\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] 확인\n\n### 매매일지 템플릿\n\n- 빠짐';
		const a = profileAppendix(renderReport(md))!.section.body.a;
		expect(a).toContain('class="tbl-wrap"');
		expect(a).toContain('class="task done"');
		expect(a).not.toContain('빠짐');
	});
	it('헬퍼는 범위만 고른다: 범위 밖·소수·NaN은 잘림, 원본 트리를 내주지 않음', () => {
		const r = renderReport('## 1. a\n\nx\n\n## 2. b\n\ny');
		const sl = sanitizedTopLevelSlices(r.a);
		expect(Object.isFrozen(sl.children)).toBe(true);
		expect(Object.isFrozen(sl.children[0])).toBe(true);
		expect(Object.keys(sl.children[0]).sort()).toEqual(['tag', 'text']);
		const all = sl.slice(0, sl.children.length);
		expect(sl.slice(-5, 999)).toBe(all);
		expect(sl.slice(NaN, NaN)).toBe('');
		// Nit-3: 한쪽만 NaN이어도 빈 값(예전: slice(NaN, 2)가 앞 2개를 돌려줌)
		expect(sl.slice(NaN, 2)).toBe('');
		expect(sl.slice(0, NaN)).toBe('');
		expect(sl.slice(undefined as unknown as number, 2)).toBe('');
		expect(sl.slice(-Infinity, Infinity)).toBe(all);
		expect(sl.slice(0.9, 2.9)).toBe(sl.slice(0, 2));
		expect(sl.slice(3, 1)).toBe('');
		expect(squash(String(all))).toBe(squash(String(r.a)));
	});
});

/** 보이는 글자(태그 제외)만 — 파서로 읽는다 */
function visibleText(html: string): string {
	const walk = (n: {
		type: string;
		value?: string;
		children?: unknown[];
		tagName?: string;
	}): string =>
		n.type === 'text' ? (n.value ?? '') : ((n.children ?? []) as (typeof n)[]).map(walk).join('');
	return walk(fromHtml(html, { fragment: true }) as never).replace(/\s+/g, '');
}
/** 원래 캐시에서 최상위 h2만 빼고 남는 글자 */
function textWithoutTopH2(html: string): string {
	const root = fromHtml(html, { fragment: true });
	root.children = root.children.filter((n) => !(n.type === 'element' && n.tagName === 'h2'));
	return visibleText(toHtml(root));
}
const topH2Count = (html: string) =>
	fromHtml(html, { fragment: true }).children.filter(
		(n) => n.type === 'element' && n.tagName === 'h2'
	).length;
const joinedText = (doc: ReturnType<typeof shapePrinciplesDoc>) =>
	visibleText([doc.memo?.body.a ?? '', ...doc.sections.map((s) => s.body.a)].join(''));

describe('IP-1 M-1: 속성값 안의 태그 글자는 절 경계가 아니다(HTML 파서 분할)', () => {
	const md = (attr: string) =>
		[
			'## 1. 가',
			'',
			`첫 절 [링크](https://example.com/a "${attr}") 와 ![그림 ${attr}](https://example.com/i.png) 끝.`,
			'',
			'## 2. 나',
			'',
			'둘째 절 본문',
			'',
			'> 인용 안',
			'',
			'## 3. 다',
			'',
			'셋째 절'
		].join('\n');
	for (const attr of [
		'<h2>9. 가짜 절</h2>',
		'<blockquote>',
		'</blockquote></blockquote>',
		"<h2 id='sec-9'>",
		'</p><h2>4. 끼어든 절</h2><p>'
	]) {
		it(`링크 title·이미지 alt = ${JSON.stringify(attr)}`, () => {
			const r = renderReport(md(attr));
			const doc = shapePrinciplesDoc(r);
			expect(doc.sections.map((s) => s.id)).toEqual(['sec-1', 'sec-2', 'sec-3']);
			expect(doc.sections.map((s) => s.title)).toEqual(['가', '나', '다']);
			const first = String(doc.sections[0].body.a);
			expect(first).toContain('링크</a>');
			expect(first).toContain('끝.');
			// 속성 잔해가 보이는 글자로 새지 않음
			expect(visibleText(first)).not.toMatch(/target=|rel=|">/);
			expect(String(doc.sections[1].body.a)).toContain('둘째 절 본문');
			expect(String(doc.sections[1].body.a)).toContain('인용 안');
			expect(String(doc.sections[2].body.a)).toContain('셋째 절');
			expect(joinedText(doc)).toBe(textWithoutTopH2(String(r.a)));
		});
	}
	it('인용 안의 h2는 최상위 절로 승격되지 않음(닫는 태그 글자가 속성에 있어도)', () => {
		const r = renderReport(
			'## 1. 가\n\n> [x](https://e.com "</blockquote></blockquote>")\n>\n> ## 7. 인용 속 제목\n\n## 2. 나\n\n끝'
		);
		const doc = shapePrinciplesDoc(r);
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1', 'sec-2']);
		expect(String(doc.sections[0].body.a)).toContain('인용 속 제목');
	});
	it('퍼즈 3,000건: 절 수 = 실제 최상위 h2 수, 이어 붙인 글자 = 원문 글자(제목 제외)', () => {
		let seed = 20261130;
		const rnd = (n: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % n;
		};
		const bits = [
			'<h2>',
			'</h2>',
			'<blockquote>',
			'</blockquote>',
			'<details>',
			'</p>',
			'<ul><li>',
			'"',
			"'",
			'&lt;h2&gt;',
			'## 5. 가짜',
			'✅',
			'❌'
		];
		const attr = () =>
			Array.from({ length: 1 + rnd(4) }, () => bits[rnd(bits.length)])
				.join('x')
				.replace(/"/g, "'");
		const para = () => {
			const k = rnd(5);
			if (k === 0) return `글 [링크](https://e.com/${rnd(99)} "${attr()}") 뒤`;
			if (k === 1)
				return `![${attr().replace(/[[\]]/g, '')}](https://e.com/i${rnd(9)}.png) 그림 뒤`;
			if (k === 2) return `> 인용 [q](https://e.com "${attr()}")\n>\n> ## 9. 인용 안 제목`;
			if (k === 3) return `- 항목 ${attr().replace(/[<>]/g, '')}\n- 둘`;
			return `보통 문단 ${rnd(1000)}`;
		};
		for (let t = 0; t < 3000; t++) {
			const n = 1 + rnd(5);
			const parts: string[] = [];
			if (rnd(2)) parts.push(para());
			for (let i = 1; i <= n; i++) {
				parts.push(`## ${i}. 절${i}`);
				for (let j = rnd(3); j >= 0; j--) parts.push(para());
			}
			const r = renderReport(parts.join('\n\n'));
			const doc = shapePrinciplesDoc(r);
			expect(doc.sections.length).toBe(topH2Count(String(r.a)));
			expect(doc.sections.map((s) => s.id)).toEqual(
				Array.from({ length: n }, (_, i) => `sec-${i + 1}`)
			);
			expect(joinedText(doc)).toBe(textWithoutTopH2(String(r.a)));
		}
	}, 120_000);
});
