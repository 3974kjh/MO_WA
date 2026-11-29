/**
 * 코드 리뷰(rich-md-p1 02d46405) M-1·M-2·L-2 회귀 테스트.
 * 원칙(PM 2026-11-29): 리치 블록이 그리지 못한 내용은 하나도 사라지지 않는다. 파싱은 선형 시간.
 */
import { describe, expect, it } from 'vitest';
import { buildWriteTimeCachedRender } from '$lib/server/mcp/tools/cached-render';
import { MAX_REPORT_BYTES, renderReport } from './render';
import { splitArrow, splitLabel } from './rich';
import { RICH_LIMITS, htmlClassesAllowed } from './richClasses';

const all = (md: string) => {
	const r = renderReport(md);
	return { ...r, html: r.a + r.b };
};
/** 같은 입력을 n번 렌더한 가장 빠른 시간(ms). 다른 테스트 워커 간섭을 줄인다 */
function minMs(src: string, n = 3, fn: (s: string) => unknown = renderReport): number {
	fn(src); // 첫 실행(JIT·GC 준비)은 버린다
	let best = Infinity;
	for (let i = 0; i < n; i++) {
		const t = performance.now();
		fn(src);
		best = Math.min(best, performance.now() - t);
	}
	return best;
}
const fill = (bytes: number, unit: string) =>
	unit.repeat(Math.floor(bytes / new TextEncoder().encode(unit).length));

describe('M-1 리치 블록이 소비하지 않은 내용은 남는다', () => {
	it('R1 닫는 :::가 없는 흐름도는 평문: 여는 줄은 글자, 뒤 절·B 영역·목차 유지', () => {
		const r = all(
			'# A. 요약\n:::flow 매수 계획\n- 1차 | 진입\n- 2차 | 추가\n\n## 손절 기준\n-8% 이탈 시 [[손절]] 전량 매도.\n\n# B. 상세 근거\n## 근거\n본문'
		);
		expect(r.a).toContain('<p>:::flow 매수 계획</p>');
		expect(r.a).toContain('<li>1차 | 진입</li>');
		expect(r.a).toContain('손절 기준');
		expect(r.a).toContain('<span class="bd stop">손절</span>');
		expect(r.hasSplit).toBe(true);
		expect(r.b).toContain('본문');
		expect(r.toc.map((t) => t.text)).toEqual(['손절 기준', '근거']);
		expect(r.html).not.toContain('class="flow"');
	});
	it('닫지 않은 :::kpi·:::tranche도 평문이고, 앞에 닫힌 블록은 그대로 그린다', () => {
		const r = all(':::kpi\n- 수익률: +1%\n:::\n\n:::tranche 회차\n- 1회차 | 10%\n\n## 다음 절\n끝');
		expect(r.html).toContain('<dl class="kpi n1">');
		expect(r.html).toContain('<p>:::tranche 회차</p>');
		expect(r.html).toContain('<li>1회차 | 10%</li>');
		expect(r.toc.map((t) => t.text)).toEqual(['다음 절']);
	});
	it('R2 kpi 안 문단(R-FMT-08 봇 추정치 라벨)이 남는다', () => {
		const r = all(':::kpi\n기준 2026-11-29 종가, 봇 추정치 포함\n- 수익률: +1.2%\n:::\n');
		expect(r.html).toContain('<p>기준 2026-11-29 종가, 봇 추정치 포함</p>');
		expect(r.html).toContain('<dd class="k-v up">+1.2%</dd>');
		expect(r.html.indexOf('봇 추정치')).toBeLessThan(r.html.indexOf('kpi-wrap'));
	});
	it('R4 kpi 안 콜론 없는 항목(R-FMT-06 "매수 신호가 아님")이 그림 바로 뒤 평문 목록으로 남는다', () => {
		const r = all(':::kpi\n- 수익률: +1.2%\n- 매수 계획서 점검 기준이며 매수 신호가 아님\n:::');
		expect(r.html).toContain('<li>매수 계획서 점검 기준이며 매수 신호가 아님</li>');
		expect(r.html.indexOf('매수 신호가 아님')).toBeGreaterThan(r.html.indexOf('kpi-wrap'));
	});
	it('R3 회차 잘못된 행(잔여·150%)이 남는다', () => {
		const r = all(
			':::tranche\n- 1회차 | 30% | 즉시\n- 2회차 | 잔여 | 조건 충족 시\n- 3회차 | 150% | 오타\n:::'
		);
		expect(r.html).toContain('<li>2회차 | 잔여 | 조건 충족 시</li>');
		expect(r.html).toContain('<li>3회차 | 150% | 오타</li>');
	});
	it('N-9 회차 % 형식: 정수 세 자리·소수 한 자리까지만, 소수 둘째 자리·네 자리 %는 범위 밖으로 남는다', () => {
		const r = all(
			':::tranche\n- a | 12.5% | 됨\n- b | 12.55% | 둘째 자리\n- c | 1000% | 네 자리\n- d | 0100% | 네 자리\n- e | 100.0% | 됨\n:::'
		);
		expect((r.html.match(/class="tr"/g) ?? []).length).toBe(2);
		expect(r.html).toContain('<li>b | 12.55% | 둘째 자리</li>');
		expect(r.html).toContain('<li>c | 1000% | 네 자리</li>');
		expect(r.html).toContain('<li>d | 0100% | 네 자리</li>');
	});
	it(`R5 흐름도 ${RICH_LIMITS.flowNodes + 1}번째 노드부터, 갈래 ${RICH_LIMITS.branches + 1}번째부터, KPI ${RICH_LIMITS.kpi + 1}번째부터 평문으로 남는다`, () => {
		const flow = all(
			':::flow\n' + Array.from({ length: 42 }, (_, i) => `- s${i + 1}`).join('\n') + '\n:::'
		);
		expect(flow.html).toContain('<li>s41</li>');
		expect(flow.html).toContain('<li>s42</li>');
		const br = all(
			':::flow\n- ? 질문\n' +
				Array.from({ length: 6 }, (_, i) => `  - 경우${i} → 결과${i}`).join('\n') +
				'\n:::'
		);
		expect(br.html).toContain('<li>경우4 → 결과4</li>');
		expect(br.html).toContain('<li>경우5 → 결과5</li>');
		const kpi = all(
			':::kpi\n' + Array.from({ length: 10 }, (_, i) => `- 지표${i}: ${i}`).join('\n') + '\n:::'
		);
		expect(kpi.html).toContain('<li>지표8: 8</li>');
		expect(kpi.html).toContain('<li>지표9: 9</li>');
	});
	it('블록 안의 다른 목록·하위 목록·표·이미지 항목도 남는다', () => {
		const r = all(
			[
				':::flow',
				'- 1단계 | 설명',
				'  - 하위 메모 A',
				'- ![차트](/img/a.png)',
				':::',
				'',
				':::kpi',
				'- 수익률: +1%',
				'',
				'| 표 | 값 |',
				'|---|---|',
				'| x | 1 |',
				'',
				'1. 두 번째 목록',
				':::'
			].join('\n')
		);
		expect(r.html).toContain('<li>하위 메모 A</li>');
		expect(r.html).toContain('src="/img/a.png"');
		expect(r.html).toContain('<td>x</td>');
		expect(r.html).toContain('두 번째 목록');
	});
	it('남긴 내용도 체크리스트·배지·숫자 칸 처리를 받는다(한 번만)', () => {
		const r = all(':::kpi\n- 수익률: +1%\n- [ ] 점검 [[완료]]\n:::');
		expect(r.html).toContain(
			'<li class="task"><span class="ck" aria-hidden="true"></span><span class="sr">할 일: </span>점검 <span class="bd done">완료</span></li>'
		);
		expect((r.html.match(/class="ck"/g) ?? []).length).toBe(1);
	});
	it('중첩(N-1): 안쪽 :::가 바깥 블록을 닫아도 글자는 남는다', () => {
		const r = all(':::kpi\n:::flow 안쪽\n- a | b\n:::\n- k: 1\n:::');
		expect(r.html).toContain('<p>:::flow 안쪽</p>');
		expect(r.html).toContain('<li>a | b</li>');
		expect(r.html).toContain('k: 1');
		expect(r.html).not.toContain('class="flow"');
		// 더 긴 바깥 표식(::::)은 markdown-it이 안쪽을 따로 연다: 그림은 차례로 나오고 글자는 그대로
		const four = all('::::kpi\n- k: 1\n:::flow 안쪽\n- a | b\n:::\n::::\n뒤');
		expect(four.html).toContain('<dd class="k-v">1</dd>');
		expect(four.html).toContain('<span class="fs-t">a</span>');
		expect(four.html).toContain('<p>뒤</p>');
	});
});

describe('M-2 선형 시간 분리', () => {
	it('splitArrow·splitLabel: 첫 구분자에서 한 번, 앞·뒤가 비면 null', () => {
		expect(splitArrow('예 → 매수 | 지정가')).toEqual(['예', '매수 | 지정가']);
		expect(splitArrow('a -> b → c')).toEqual(['a', 'b → c']);
		expect(splitArrow('→ b')).toBeNull();
		expect(splitArrow('a →  ')).toBeNull();
		expect(splitLabel('수익률: +1% · x: y')).toEqual(['수익률', '+1% · x: y']);
		expect(splitLabel('기준：값')).toEqual(['기준', '값']);
		expect(splitLabel(': x')).toBeNull();
		expect(splitLabel('콜론 없음')).toBeNull();
	});
	it('공백 20KB 항목(kpi·갈래) 렌더 < 50ms', () => {
		const ws = ' '.repeat(20 * 1024);
		expect(minMs(`:::kpi\n- a${ws}b\n:::`)).toBeLessThan(50);
		expect(minMs(`:::flow\n- ? q\n  - a${ws}b\n:::`)).toBeLessThan(50);
		expect(minMs(`:::kpi\n- a${ws}: b\n:::`)).toBeLessThan(50);
	});
	it('upsert_report 쓰기 경로(buildWriteTimeCachedRender)도 같은 입력에서 < 50ms', () => {
		const ws = ' '.repeat(20 * 1024);
		const w = (s: string) => buildWriteTimeCachedRender({ id: 'r1', version: 1, body_md: s });
		expect(w(`:::kpi\n- a${ws}b\n:::`)).not.toBeNull();
		expect(minMs(`:::kpi\n- a${ws}b\n:::`, 3, w)).toBeLessThan(50);
		expect(minMs(`:::flow\n- ? q\n  - a${ws}b\n:::`, 3, w)).toBeLessThan(50);
	});
});

/** 리치 문법 최악 입력의 읽기 경로 목표. RERENDER_BUDGET_MS(로그 기준, 60)와 별개로 원래 30ms를 지킨다 */
const READ_PATH_TARGET_MS = 30;
/** 리치 문법을 노린 최악 입력. 24KB(읽기 경로 상한)와 200KB(쓰기 경로 상한) */
const WORST: Record<string, (bytes: number) => string> = {
	'공백 kpi': (n) => `:::kpi\n- a${' '.repeat(n - 20)}b\n:::`,
	'공백 갈래': (n) => `:::flow\n- ? q\n  - a${' '.repeat(n - 40)}b\n:::`,
	'전각 공백 kpi': (n) => `:::kpi\n- a${fill(n - 20, '\u3000')}b\n:::`,
	'닫지 않은 ::: 반복': (n) => fill(n, ':::flow x\n- a | b\n'),
	'긴 화살표 줄': (n) => `:::flow\n- ? q\n  - ${fill(n - 30, '→ ')}\n:::`,
	'긴 콜론 줄': (n) => `:::kpi\n- ${fill(n - 20, ': ')}\n:::`,
	'| 반복 회차': (n) => `:::tranche\n- ${fill(n - 30, '| ')}\n:::`
};

describe('최악 입력 시간 예산(PM: 200KB 상한까지 선형)', () => {
	it.each(Object.keys(WORST))('%s: 24KB < 30ms(로그 기준 60ms보다 엄격), 200KB < 200ms', (k) => {
		const small = minMs(WORST[k](24 * 1024));
		const big = minMs(WORST[k](MAX_REPORT_BYTES - 64), 2);
		console.log(`[R-FMT-14 worst] ${k}: 24KB ${small.toFixed(1)}ms · 200KB ${big.toFixed(1)}ms`);
		expect(small).toBeLessThan(READ_PATH_TARGET_MS);
		expect(big).toBeLessThan(200);
	});
	it('요소가 많은 입력(흐름 노드·KPI 행·체크리스트·표·[[)은 크기에 비례(200KB/50KB < 10배, 이차면 16배)', () => {
		const dense: Record<string, (n: number) => string> = {
			'흐름 노드': (n) => `:::flow\n${fill(n - 20, '- s | d\n')}:::`,
			'KPI 행': (n) => `:::kpi\n${fill(n - 20, '- a: 1\n')}:::`,
			체크리스트: (n) => fill(n, '- [ ] x\n'),
			// markdown-it 자체가 `[`마다 링크를 시도한다(기존 파이프라인 비용, 선형)
			'[[ 반복': (n) => fill(n, '[['),
			'숫자 표': (n) => `| a | b |\n|---|---|\n${fill(n - 30, '| +1% | — |\n')}`
		};
		for (const [k, g] of Object.entries(dense)) {
			const a = minMs(g(50 * 1024), 2);
			const b = minMs(g(MAX_REPORT_BYTES - 64), 2);
			const small = minMs(g(24 * 1024), 2);
			console.log(
				`[R-FMT-14 dense] ${k}: 24KB ${small.toFixed(0)}ms · 50KB ${a.toFixed(0)}ms · 200KB ${b.toFixed(0)}ms · 비율 ${(b / a).toFixed(1)}`
			);
			expect(b / a).toBeLessThan(10);
		}
	}, 120_000);
});

describe('L-2 캐시 class 검사 토크나이저', () => {
	// 코드 리뷰 L-5(a2cfe105): 브라우저는 안쪽을 태그로 읽지 않는데 예전 토크나이저는 읽던 9건
	it.each([
		['주석(작은따옴표)', `<!--<a title='--><p class="evil">x</p>'>`],
		['가짜 주석 <!x', `<!x <a title='><p class="evil">x</p>'>`],
		['처리 명령 <?x', `<?x <a title='?><p class="evil">x</p>'>`],
		['CDATA', `<![CDATA[<a title=']]><p class="evil">x</p>'>`],
		['textarea', `<textarea><a title='</textarea><p class="evil">x</p>'>`],
		['title', `<title><a title='</title><p class="evil">x</p>'>`],
		['style', `<style><a title='</style><p class="evil">x</p>'>`],
		['script', `<script><a title='</script><p class="evil">x</p>'>`],
		['xmp', `<xmp><a title='</xmp><p class="evil">x</p>'>`],
		['주석만', '<p class="tbl">a</p><!-- x -->'],
		['대문자 SCRIPT', '<SCRIPT>x</SCRIPT>'],
		['noscript', '<noscript></noscript>'],
		// 코드 리뷰 L-7(954687af): 비정상 닫는 태그
		['</ x', `</ x <a title='><p class="evil">x</p>'>`],
		['</1', `</1 <a title='><p class="evil">x</p>'>`],
		['</ (공백)', `</ <a title='><p class="evil">x</p>'>`],
		["</'", `</'<a title='><p class="evil">x</p>'>`],
		['</p x="…">', `</p x="<a title='"><p class="evil">x</p>'>`],
		["</div y='…'>", `</div y='<b title="'><p class="evil">x</p>">`],
		['닫히지 않은 </p', '<p class="tbl">a</p']
	])('L-5 %s → 바로 실패', (_n, html) => {
		expect(htmlClassesAllowed(html)).toBe(false);
	});
	it.each([
		['작은따옴표', "<p class='evil'>x</p>"],
		['따옴표 없음', '<p class=evil>x</p>'],
		['대문자 속성', '<p CLASS="evil">x</p>'],
		['앞 속성 안 >', '<a title=">" class="evil">x</a>'],
		['앞 속성 안 > (작은따옴표)', '<a title=\'>\' class="evil">x</a>'],
		['작은따옴표 허용 class도 거부', "<p class='tbl'>x</p>"],
		['값 없는 class', '<p class>x</p>'],
		['같은 태그 class 두 번', '<p class="tbl" class="evil">x</p>'],
		['닫히지 않은 태그', '<p class="tbl"'],
		['닫히지 않은 따옴표', '<p title="x>y class="tbl">'],
		['줄바꿈 뒤 속성', '<p\nclass="evil">x</p>']
	])('%s → 실패', (_n, html) => {
		expect(htmlClassesAllowed(html)).toBe(false);
	});
	it.each([
		['허용 class', '<div class="callout warn"><b class="ic">!</b></div>'],
		['글자로 쓴 class=', '<p>a class="evil" b &lt;p class="evil"&gt;</p>'],
		['속성 값 안 class=', '<a href="/x" title="class=&#x22;evil&#x22;">x</a>'],
		['language-*', '<pre><code class="language-ts">x</code></pre>'],
		['닫는 태그', '</p><br/>'],
		['닫는 태그 뒤 공백', '<div class="flow"></div  ><h2>x</h2 >'],
		['class 없음', '<h2 id="h-a">a</h2>']
	])('%s → 통과', (_n, html) => {
		expect(htmlClassesAllowed(html)).toBe(true);
	});
	it('렌더 결과는 항상 통과하고, 200KB 검사도 선형(< 50ms)', () => {
		const r = all(fill(MAX_REPORT_BYTES - 64, '<x class=y> '));
		expect(htmlClassesAllowed(r.html)).toBe(true);
		const t = performance.now();
		htmlClassesAllowed(fill(400 * 1024, '<p title="a>b" class="tbl">'));
		expect(performance.now() - t).toBeLessThan(50);
	});
});
