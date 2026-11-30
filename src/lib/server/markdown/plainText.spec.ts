/**
 * I-6 읽기 경로 평문 대체(plainText.ts): 렌더하지 않고 body_md를 이스케이프해 보인다.
 * XSS 모음(렌더러와 같은 RAW·MD 공격 문자열 + 리치 블록 안 공격 문자열)을 그대로 넣어 태그가 하나도 생기지 않는지 본다.
 */
import { fromHtml } from 'hast-util-from-html';
import { visit } from 'unist-util-visit';
import { describe, expect, it } from 'vitest';
import {
	PLAIN_MAX_BYTES,
	PLAIN_TRUNCATED_NOTE,
	TRUNCATE_LINE_WINDOW,
	plainCutIndex,
	renderPlainText
} from './plainText';
import { MD_PAYLOADS, RAW_PAYLOADS } from './xssCorpus.testdata';

const RICH = [
	'<img src=x onerror=alert(1)>',
	'<script>alert(1)</script>',
	'"><svg onload=alert(1)>',
	"'><svg onload=alert(1)>",
	'javascript:alert(1)',
	'" class="evil',
	'&lt;script&gt;alert(1)&lt;/script&gt;',
	'&#x3C;script&#x3E;',
	'</p><script>alert(1)</script>',
	'<!--<img src=x onerror=alert(1)>-->',
	'<![CDATA[<script>alert(1)</script>]]>'
].flatMap((p): [string, string][] => [
	[`flow ${p}`, `:::flow ${p}\n- ${p} | ${p}\n- ? ${p}\n  - ${p} → ${p}\n:::`],
	[`kpi ${p}`, `:::kpi ${p}\n- ${p}: ${p} · ${p}\n:::`],
	[`tranche ${p}`, `:::tranche ${p}\n- ${p} | 10% | ${p}\n:::`],
	[
		`alert·badge·task·table ${p}`,
		`> [!WARNING]\n> ${p}\n\n- [ ] ${p}\n[[${p}]]\n| ${p} |\n|---|\n| ${p} |`
	]
]);
const CORPUS: [string, string][] = [...RAW_PAYLOADS, ...MD_PAYLOADS, ...RICH];

/** 결과에 p·br 말고는 어떤 요소도, 어떤 속성도 없다 */
function assertInert(html: string) {
	const tree = fromHtml(html, { fragment: true });
	visit(tree, (node) => {
		if (node.type === 'element') {
			expect(['p', 'br'], `요소 <${node.tagName}>`).toContain(node.tagName);
			expect(Object.keys(node.properties), `<${node.tagName}> 속성`).toEqual([]);
		}
		expect(node.type, '주석·doctype 없음').not.toMatch(/comment|doctype/);
	});
	expect(html).not.toMatch(/<(?!\/?p>|br>)/);
}

describe('renderPlainText: XSS 모음', () => {
	it(`모음 크기 ${CORPUS.length}건`, () => {
		expect(CORPUS.length).toBeGreaterThan(100);
	});
	it.each(CORPUS)('%s', (_n, src) => {
		const r = renderPlainText(src);
		assertInert(r.a);
		expect(r.b).toBe('');
		expect(r.fallback).toBe('plain-text');
		// 글자는 하나도 빠지지 않는다: 텍스트 내용을 다시 읽으면 원문(줄바꿈·빈 줄 제외)과 같다
		const text: string[] = [];
		visit(fromHtml(r.a, { fragment: true }), 'text', (t) => void text.push(t.value));
		const squash = (s: string) => s.replace(/\s+/g, '');
		expect(squash(text.join(''))).toBe(squash(src));
	});
});

describe('renderPlainText: 형태', () => {
	it('빈 줄은 문단, 문단 안 줄바꿈은 <br>, CRLF도 같다', () => {
		expect(renderPlainText('a\nb\n\n\n c \r\nd').a).toBe('<p>a<br>b</p>\n<p> c <br>d</p>');
	});
	it('R-FMT-06·08 문구가 글자 그대로 보인다', () => {
		const src =
			':::kpi 성과 지표\n- 수익률: +1.2%\n- ※ 매수 신호가 아님\n:::\n\n※ 이 글은 투자 권유가 아닌 정보 제공용입니다';
		const a = renderPlainText(src).a;
		expect(a).toContain('※ 매수 신호가 아님');
		expect(a).toContain('※ 이 글은 투자 권유가 아닌 정보 제공용입니다');
		expect(a).toContain(':::kpi 성과 지표');
	});
	it('빈 본문 → 빈 문자열, 목차·A/B 구분 없음', () => {
		expect(renderPlainText('')).toMatchObject({ a: '', b: '', hasSplit: false, toc: [] });
	});
	it('상한은 UTF-8 65,536바이트: 정확히 65,536이면 전부, 65,537이면 잘리고 truncated(안내는 HTML 밖, Nit-15)', () => {
		expect(PLAIN_MAX_BYTES).toBe(65_536);
		const full = renderPlainText('a'.repeat(65_536));
		expect(full.a).toBe(`<p>${'a'.repeat(65_536)}</p>`);
		expect(full).not.toHaveProperty('truncated');
		const over = renderPlainText('a'.repeat(65_537));
		expect(over.a).toBe(`<p>${'a'.repeat(65_536)}</p>`);
		expect(over.truncated).toBe(true);
		expect(over.a).not.toContain(PLAIN_TRUNCATED_NOTE);
		// 한글 3바이트: 21,845자 = 65,535바이트(들어감), 21,846자 = 65,538바이트(넘음 → 21,845자까지)
		expect(renderPlainText('가'.repeat(21_845)).truncated).toBeUndefined();
		expect(renderPlainText('가'.repeat(21_846)).truncated).toBe(true);
		expect(plainCutIndex('가'.repeat(21_846))).toBe(21_845);
	});
	it.each([
		['2바이트(é)', 'é', 2],
		['3바이트(가)', '가', 3],
		['4바이트 서러게이트 쌍(😀)', '😀', 4]
	])('멀티바이트 경계(%s): 문자를 쪼개지 않는다', (_n, ch, w) => {
		// 상한 바로 앞이 1바이트 남도록 채우고 멀티바이트 문자를 놓는다 → 그 문자는 통째로 빠진다
		const src = 'a'.repeat(PLAIN_MAX_BYTES - 1) + ch + 'tail';
		const cut = plainCutIndex(src)!;
		expect(cut).toBe(PLAIN_MAX_BYTES - 1);
		const shown = src.slice(0, cut);
		expect(new TextEncoder().encode(shown).length).toBeLessThanOrEqual(PLAIN_MAX_BYTES);
		expect(shown).not.toMatch(/[\ud800-\udbff]$/);
		// 문자가 꼭 맞게 들어가는 경우는 포함
		const fit = 'a'.repeat(PLAIN_MAX_BYTES - w) + ch + 'z';
		expect(plainCutIndex(fit)).toBe(PLAIN_MAX_BYTES - w + ch.length);
	});
	it('이스케이프 시퀀스를 쪼개지 않는다: 자르기는 원문에서, 이스케이프는 그 뒤', () => {
		const src = 'a'.repeat(PLAIN_MAX_BYTES - 2) + '<&>' + 'b';
		const a = renderPlainText(src).a;
		expect(a).toContain('&lt;&amp;</p>');
		expect(a).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#39;)/);
		assertInert(a);
	});
	it(`끝에서 ${TRUNCATE_LINE_WINDOW}바이트 안에 줄바꿈이 있으면 줄바꿈에서 자른다, 멀면 바이트 경계`, () => {
		const near = 'a'.repeat(PLAIN_MAX_BYTES - 1000) + '\n' + 'b'.repeat(5000);
		expect(plainCutIndex(near)).toBe(PLAIN_MAX_BYTES - 1000);
		expect(renderPlainText(near).a).toBe(`<p>${'a'.repeat(PLAIN_MAX_BYTES - 1000)}</p>`);
		const far = 'a'.repeat(PLAIN_MAX_BYTES - 3000) + '\n' + 'b'.repeat(5000);
		expect(plainCutIndex(far)).toBe(PLAIN_MAX_BYTES);
	});
	it('잘린 결과도 p·br·글자뿐이고(속성 0) 안내 문구는 HTML에 없다 — truncated만 실린다', () => {
		for (const [, payload] of CORPUS.slice(0, 40)) {
			const src = (payload + '\n').repeat(
				Math.ceil((PLAIN_MAX_BYTES * 1.5) / (payload.length + 1))
			);
			const r = renderPlainText(src);
			assertInert(r.a);
			expect(r.truncated).toBe(true);
			expect(r.a).not.toContain(PLAIN_TRUNCATED_NOTE);
		}
	});
	it('64KB 최악 입력(꺾쇠·빈 줄·혼합·1MB 입력)도 선형: 20ms 안', () => {
		const worst = [
			'<'.repeat(PLAIN_MAX_BYTES),
			'\n'.repeat(PLAIN_MAX_BYTES),
			'&"\'<>\n'.repeat(11_000),
			'<'.repeat(1024 * 1024)
		];
		for (const w of worst) {
			let best = Infinity;
			for (let k = 0; k < 3; k++) {
				const t0 = performance.now();
				renderPlainText(w);
				best = Math.min(best, performance.now() - t0);
			}
			expect(best).toBeLessThan(20);
		}
	});
});
