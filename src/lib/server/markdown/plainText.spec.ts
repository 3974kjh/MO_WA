/**
 * I-6 읽기 경로 평문 대체(plainText.ts): 렌더하지 않고 body_md를 이스케이프해 보인다.
 * XSS 모음(렌더러와 같은 RAW·MD 공격 문자열 + 리치 블록 안 공격 문자열)을 그대로 넣어 태그가 하나도 생기지 않는지 본다.
 */
import { fromHtml } from 'hast-util-from-html';
import { visit } from 'unist-util-visit';
import { describe, expect, it } from 'vitest';
import { MAX_REPORT_BYTES } from './render';
import { PLAIN_MAX_BYTES, PLAIN_TOO_LARGE_MESSAGE, renderPlainText } from './plainText';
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
	it('상한은 렌더러와 같고, 넘으면 고정 문구', () => {
		expect(PLAIN_MAX_BYTES).toBe(MAX_REPORT_BYTES);
		expect(renderPlainText('가'.repeat(70_000)).a).toBe(`<p>${PLAIN_TOO_LARGE_MESSAGE}</p>`);
		expect(renderPlainText('a'.repeat(PLAIN_MAX_BYTES)).a).not.toContain(PLAIN_TOO_LARGE_MESSAGE);
	});
	it('200KB 최악 입력(꺾쇠·빈 줄 반복)도 선형: 50ms 안', () => {
		const worst = [
			'<'.repeat(PLAIN_MAX_BYTES - 1),
			'\n'.repeat(PLAIN_MAX_BYTES - 1),
			'&"\'<>\n'.repeat(34_000)
		];
		for (const w of worst) {
			let best = Infinity;
			for (let k = 0; k < 3; k++) {
				const t0 = performance.now();
				renderPlainText(w);
				best = Math.min(best, performance.now() - t0);
			}
			expect(best).toBeLessThan(50);
		}
	});
});
