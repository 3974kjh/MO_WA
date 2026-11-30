import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { describe, expect, it } from 'vitest';
import { FIXTURE_PRINCIPLES_OLD } from '$lib/fixtures/principles';
import { renderPlainText } from '$lib/server/markdown/plainText';
import { renderReport } from '$lib/server/markdown/render';
import { profileAppendix, shapePrinciplesDoc } from './shape';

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
			expect(String(full.body.a).startsWith(String(a?.body.a).slice(0, 200))).toBe(true);
		}
	});
	it('번호 절 중복 → 뒤의 것은 part-k(앵커 중복 없음)', () => {
		const doc = shapePrinciplesDoc(renderReport('## 1. a\nx\n\n## 1. b\ny'));
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1', 'part-2']);
	});
});

describe('IP-1 조각 재sanitize는 결과를 바꾸지 않음', () => {
	it('렌더 캐시 조각을 이어 붙이면 원래 본문(h2·h3 id 제외)과 같은 블록들', () => {
		const r = renderReport(FIXTURE_PRINCIPLES_OLD);
		const doc = shapePrinciplesDoc(r);
		const joined = [doc.memo?.body.a ?? '', ...doc.sections.map((s) => s.body.a)].join('');
		// 재sanitize는 id 속성을 받지 않는다(스키마) → h3 앵커 id만 빠지고 나머지는 같아야 한다. 이 화면 앵커는 절 래퍼가 맡는다
		const stripped = String(r.a)
			.replace(/<h2\b[^>]*>[\s\S]*?<\/h2>\n?/g, '')
			.replace(/<h3 id="[^"]*">/g, '<h3>');
		expect(joined.replace(/\s+/g, '')).toBe(stripped.replace(/\s+/g, ''));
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
