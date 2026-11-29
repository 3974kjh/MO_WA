import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fromHtml } from 'hast-util-from-html';
import { visit } from 'unist-util-visit';
import { describe, expect, it } from 'vitest';
import { renderReport } from './render';
import {
	BADGES,
	RICH_CLASS_ALLOW,
	RICH_LIMITS,
	RICH_TAGS,
	htmlClassesAllowed
} from './richClasses';
import { ALLOWED_TAGS } from './schema';

const root = new URL('../../../../', import.meta.url).pathname;
const html = (md: string) => {
	const r = renderReport(md);
	return r.a + r.b;
};
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

function assertSafe(out: string) {
	const allowed = new Set<string>([...ALLOWED_TAGS, ...RICH_TAGS]);
	visit(fromHtml(out, { fragment: true }), 'element', (n) => {
		expect(allowed.has(n.tagName), `<${n.tagName}>`).toBe(true);
		for (const k of Object.keys(n.properties)) {
			expect(k.toLowerCase().startsWith('on'), k).toBe(false);
			expect(k.toLowerCase()).not.toBe('style');
		}
		const href = n.properties.href;
		if (href !== undefined)
			expect(String(href).toLowerCase()).not.toMatch(/^\s*(javascript|data|vbscript):/);
	});
	expect(out.toLowerCase()).not.toMatch(/<script|<iframe|<img[^>]*onerror|<svg|<style/);
	expect(htmlClassesAllowed(out), out).toBe(true);
}

describe('R-FMT-14 :::flow 흐름도', () => {
	const md = [
		':::flow 매수 흐름',
		'- 계획서 확정 | 기간·한도를 적는다',
		'- ? 조건 충족?',
		'  - 예 → 매수 | 지정가',
		'  - 아니오 → 다음 주',
		'- ! 1단계 매도 | 50%',
		'- ! 2단계 매도',
		':::'
	].join('\n');
	const out = html(md);
	it('번호 단계·판단·갈래·제목', () => {
		expect(out).toContain(
			'<figure class="flow" role="group"><figcaption class="flow-cap">매수 흐름</figcaption>'
		);
		expect(count(out, /class="fs-n"/g)).toBe(3); // 판단은 번호 없음
		expect(out).toContain('<span class="fb-l">예 →</span>');
		expect(out).toContain('<span class="fs-d">기간·한도를 적는다</span>');
		assertSafe(out);
	});
	it('강조(!)는 첫 번째 하나만', () => {
		expect(count(out, /class="fs em"/g)).toBe(1);
		expect(out).toContain('<span class="fs-t">2단계 매도</span>');
	});
	it(`노드 최대 ${RICH_LIMITS.flowNodes}개, 갈래 최대 ${RICH_LIMITS.branches}개`, () => {
		const many = html(
			[':::flow', ...Array.from({ length: 60 }, (_, i) => `- 단계 ${i}`), ':::'].join('\n')
		);
		expect(count(many, /class="fs"/g)).toBe(RICH_LIMITS.flowNodes);
		const br = html(
			[
				':::flow',
				'- ? 질문',
				...Array.from({ length: 7 }, (_, i) => `  - 경우${i} → 결과`),
				':::'
			].join('\n')
		);
		expect(count(br, /class="fb"/g)).toBe(RICH_LIMITS.branches);
	});
});

describe('R-FMT-14 :::kpi · :::tranche', () => {
	it('KPI: 개수별 열 class, 부호 색은 부호가 붙은 값만', () => {
		const out = html(
			[':::kpi', '- 수익률: +3.2% · 지난주 −1.1%', '- 평단: 52,300원', '- 손절선: −8%', ':::'].join(
				'\n'
			)
		);
		expect(out).toContain('<dl class="kpi n3">');
		expect(out).toContain('<dd class="k-v up">+3.2%</dd>');
		expect(out).toContain('<dd class="k-v">52,300원</dd>');
		expect(out).toContain('<dd class="k-v down">−8%</dd>');
		assertSafe(out);
		const many = html(
			[':::kpi', ...Array.from({ length: 12 }, (_, i) => `- 지표${i}: ${i}`), ':::'].join('\n')
		);
		expect(count(many, /class="k"/g)).toBe(RICH_LIMITS.kpi);
		expect(many).toContain('class="kpi n5"');
	});
	it('회차: 최대 회차 대비 높이, 잘못된 비율(0·999%·글자) 행은 그림 뒤 평문 목록으로 남는다', () => {
		const out = html(
			[
				':::tranche 회차',
				'- 1회차 | 10%',
				'- 2회차 | 40% | 직전가 아래',
				'- 이상 | 999%',
				'- 영 | 0%',
				'- 글자 | abc',
				':::'
			].join('\n')
		);
		expect(count(out, /class="tr"/g)).toBe(2);
		expect(out).toContain('tr-bar h25');
		expect(out).toContain('tr-bar h100');
		expect(out).toContain('<span class="tr-c">직전가 아래</span>');
		expect(out).toContain('<li>이상 | 999%</li>');
		expect(out).toContain('<li>영 | 0%</li>');
		expect(out).toContain('<li>글자 | abc</li>');
		assertSafe(out);
		const many = html(
			[':::tranche', ...Array.from({ length: 14 }, (_, i) => `- ${i}회차 | 5%`), ':::'].join('\n')
		);
		expect(count(many, /class="tr"/g)).toBe(RICH_LIMITS.tranche);
	});
});

describe('모르는·그리지 못하는 블록은 평문', () => {
	it(':::foo는 글자 그대로, 항목 없는 :::flow·:::kpi는 표식만 풀린다', () => {
		const out = html(
			':::foo\n- a\n:::\n\n:::flow 제목\n그냥 문단\n:::\n\n:::kpi\n- 콜론 없음\n:::'
		);
		expect(out).toContain(':::foo');
		expect(out).toContain('<p>제목</p>');
		expect(out).toContain('<p>그냥 문단</p>');
		expect(out).toContain('<li>콜론 없음</li>');
		expect(out).not.toMatch(/class="(flow|kpi|flow-title)"/);
	});
});

describe('경고·체크리스트·표·배지', () => {
	it('GFM 경고 → callout(NOTE/TIP/IMPORTANT info, WARNING warn, CAUTION err)', () => {
		for (const [k, c] of [
			['NOTE', 'info'],
			['TIP', 'info'],
			['IMPORTANT', 'info'],
			['WARNING', 'warn'],
			['CAUTION', 'err']
		]) {
			const out = html(`> [!${k}]\n> 내용`);
			expect(out).toContain(`<div class="callout ${c}">`);
			expect(out).not.toContain(`[!${k}]`);
		}
		expect(html('> [!FOO]\n> x')).toContain('[!FOO]');
	});
	it('체크리스트: 읽기 전용, 체크 모양은 CSS(.ck), 화면 낭독 글자 유지', () => {
		const out = html('- [ ] 시장관 일치 점검\n- [x] 완료 항목');
		expect(out).toContain(
			'<li class="task"><span class="ck" aria-hidden="true"></span><span class="sr">할 일: </span>시장관 일치 점검</li>'
		);
		expect(out).toContain('<li class="task done">');
		expect(out).not.toMatch(/<input/);
	});
	it('표: 숫자 칸 오른쪽(— 포함), 열 전체가 숫자면 머리글도, 부호 색은 부호 값만', () => {
		const out = html(
			'| 종목 | 수익률 | 가격 |\n|---|---|---|\n| A | +1.2% | 1,000원 |\n| B | −3% | — |'
		);
		expect(out).toContain('<th class="num">수익률</th>');
		expect(out).toContain('<th class="num">가격</th>');
		expect(out).toContain('<th>종목</th>');
		expect(out).toContain('<td class="num up">+1.2%</td>');
		expect(out).toContain('<td class="num down">−3%</td>');
		expect(out).toContain('<td class="num">—</td>');
	});
	it('배지: 작성자가 쓴 [[단어]] 허용 목록만, 자동 배지 없음, 코드 안은 그대로', () => {
		const out = html('[[매수]] [[손절]] [[모름]] 매수 계획서 손절 기준 `[[매도]]`');
		expect(out).toContain('<span class="bd buy">매수</span>');
		expect(out).toContain('<span class="bd stop">손절</span>');
		expect(out).toContain('[[모름]]');
		expect(count(out, /class="bd /g)).toBe(2);
		expect(out).toContain('<code>[[매도]]</code>');
		for (const [w, c] of Object.entries(BADGES))
			expect(html(`[[${w}]]`)).toContain(`<span class="bd ${c}">${w}</span>`);
	});
	it('흐름도 안의 배지도 그린다', () => {
		expect(html(':::flow\n- [[매수]] 1회차 | 10%\n:::')).toContain(
			'<span class="bd buy">매수</span>'
		);
	});
});

describe('XSS: 리치 블록 안의 공격 문자열', () => {
	const P = [
		'<img src=x onerror=alert(1)>',
		'<script>alert(1)</script>',
		'"><svg onload=alert(1)>',
		'javascript:alert(1)',
		'" class="evil'
	];
	it.each(P)('%s', (p) => {
		const md = [
			`:::flow ${p}`,
			`- ${p} | ${p}`,
			`- ? ${p}`,
			`  - ${p} → ${p}`,
			':::',
			`:::kpi ${p}`,
			`- ${p}: ${p} · ${p}`,
			':::',
			`:::tranche ${p}`,
			`- ${p} | 10% | ${p}`,
			':::',
			`> [!WARNING]\n> ${p}`,
			`- [ ] ${p}`,
			`[[${p}]] [[매수]]`,
			`| ${p} |\n|---|\n| ${p} |`
		].join('\n\n');
		const out = html(md);
		assertSafe(out);
		// 글자로는 남을 수 있지만(본문 텍스트) 실제 class 속성으로는 생기지 않는다
		visit(fromHtml(out, { fragment: true }), 'element', (n) => {
			expect(String(n.properties.className ?? '')).not.toContain('evil');
		});
	});
});

describe('class 계약(§3-11)', () => {
	it('rich.ts가 만드는 모든 class 문자열이 허용 목록 안', () => {
		const src = readFileSync(join(root, 'src/lib/server/markdown/rich.ts'), 'utf8');
		const lits = [...src.matchAll(/\[\s*('[a-z0-9-]+'(?:\s*,\s*'[a-z0-9-]+')*)\s*\]/g)].flatMap(
			(m) => [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1])
		);
		const tags = new Set(['ul', 'ol', 'li', 'td', 'th', 'tr', 'p', 'div']);
		for (const c of lits.filter((c) => !tags.has(c))) expect(RICH_CLASS_ALLOW.has(c), c).toBe(true);
		for (let h = 5; h <= 100; h += 5) expect(RICH_CLASS_ALLOW.has(`h${h}`)).toBe(true);
	});
	it('목록 밖 class·글자로 쓴 class="…"', () => {
		expect(htmlClassesAllowed('<p class="flow evil">x</p>')).toBe(false);
		expect(htmlClassesAllowed('<code class="language-ts">x</code><p>a class="evil" b</p>')).toBe(
			true
		);
	});
	it('applyRich는 render.ts에서만 쓴다(다른 필드·경로가 리치 변환을 따로 부르지 않음)', () => {
		const walk = (d: string): string[] =>
			readdirSync(d).flatMap((n) => {
				const p = join(d, n);
				return statSync(p).isDirectory()
					? walk(p)
					: /\.(ts|svelte)$/.test(p) && !/\.spec\.ts$/.test(p)
						? [p]
						: [];
			});
		const hits = walk(join(root, 'src'))
			.filter((p) =>
				/from\s+['"](\.\/|\$lib\/server\/markdown\/)rich['"]/.test(readFileSync(p, 'utf8'))
			)
			.map((p) => relative(root, p));
		expect(hits).toEqual(['src/lib/server/markdown/render.ts']);
	});
});
