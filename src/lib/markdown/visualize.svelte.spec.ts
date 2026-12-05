/**
 * t478 상세 본문 시각화(브라우저 DOM). 입력은 서버 renderReport()가 내는 모양의 sanitize된 HTML(테스트에서만 innerHTML로 만든다).
 * 패턴이 확실할 때만 바꾸고, 어긋나면 원래 글자 그대로인지, 본문 글자는 하나도 사라지지 않는지 본다.
 */
import { describe, expect, it } from 'vitest';
import { visualizeReport } from './visualize';

function root(html: string): HTMLElement {
	const d = document.createElement('div');
	d.className = 'part';
	d.innerHTML = html; // 테스트 픽스처 전용
	return d;
}
const text = (e: Element) => (e.textContent ?? '').replace(/\s+/g, '');
/** SVG 안 상자 글(text 요소만, title·desc 제외) */
const svgText = (svg: Element) =>
	[...svg.querySelectorAll('text')].map((t) => t.textContent).join(' ');

describe('visualizeReport: 패턴 → 시각 블록', () => {
	it('순서 신호(앞 제목 「… 흐름」) + 굵은 글자 번호 목록(글자뿐) → 단계 흐름도(SVG: 번호 꼬리표·제목·설명)', () => {
		const r = root(
			'<h3 id="h-f">하락 인과 흐름</h3><ol>\n<li><strong>오픈AI 매출 정체 → AI 의구심</strong>: 반도체로 번졌어요.</li>\n<li><strong>외국인 수급 반전</strong>: 하루 만에 매도.</li>\n</ol>'
		);
		expect(visualizeReport(r)).toBe(1);
		const fig = r.querySelector('.dg-fig[data-vz="flowchart"]')!;
		expect(r.querySelector('ol')).toBeNull();
		expect(r.querySelector('h3#h-f')).not.toBeNull();
		const svg = fig.querySelector('svg.dg')!;
		expect(svg.getAttribute('role')).toBe('img');
		expect([...svg.querySelectorAll('.dg-tagt')].map((e) => e.textContent)).toEqual(['1', '2']);
		const all = svgText(svg);
		expect(all).toContain('오픈AI 매출 정체 → AI 의구심');
		expect(all).toContain('하루 만에 매도.');
		// 상자 2개, 화살표 1개(선 먼저 → 상자 나중)
		expect(svg.querySelectorAll('rect.dg-n')).toHaveLength(2);
		expect(svg.querySelectorAll('path.dg-e')).toHaveLength(1);
		const kids = [...svg.children].map((e) => e.tagName);
		expect(kids.indexOf('path')).toBeLessThan(kids.indexOf('g'));
		// 화면 읽기: title·desc에 모든 단계 글
		const desc = svg.querySelector('desc')!.textContent!;
		expect(desc).toContain('1. 오픈AI 매출 정체 → AI 의구심 — 반도체로 번졌어요.');
		expect(desc).toContain('2. 외국인 수급 반전 — 하루 만에 매도.');
	});

	it('순서 신호가 없는 번호 목록(그냥 나열)은 화살표 흐름도가 아니라 번호 카드(HTML 단계 블록)', () => {
		const r = root(
			'<h3>오늘의 원인</h3><ol><li><strong>가</strong>: 하나</li><li><strong>나</strong>: 둘</li></ol>'
		);
		expect(visualizeReport(r)).toBe(1);
		expect(r.querySelector('svg')).toBeNull();
		expect(r.querySelectorAll('ol.vz-steps li.vz-step')).toHaveLength(2);
	});

	it('링크가 섞인 번호 목록 → HTML 단계 블록(링크 보존, 번호·제목·설명)', () => {
		const r = root(
			'<h3>진행 순서</h3><ol>\n<li><strong>가</strong>: <a href="https://example.com/a" rel="noopener noreferrer">근거</a> 참고.</li>\n<li><strong>나</strong>: 하루 만에 매도.</li>\n</ol>'
		);
		const before = text(r);
		expect(visualizeReport(r)).toBe(1);
		const ol = r.querySelector('ol.vz-steps')!;
		expect(ol.getAttribute('data-vz')).toBe('steps');
		const steps = ol.querySelectorAll('li.vz-step');
		expect(steps).toHaveLength(2);
		expect(steps[0].querySelector('.vz-step-n')!.textContent).toBe('1');
		expect(steps[0].querySelector('.vz-step-n')!.getAttribute('aria-hidden')).toBe('true');
		expect(steps[0].querySelector('.vz-step-d a')!.getAttribute('rel')).toBe('noopener noreferrer');
		expect(steps[1].querySelector('.vz-step-d')!.textContent).toBe('하루 만에 매도.');
		expect(text(r).replace(/[12]/g, '')).toBe(before.replace(/:/g, '').replace(/[12]/g, ''));
	});

	it('ol start 속성을 번호에 반영', () => {
		const r = root(
			'<p><strong>절차</strong></p><ol start="3"><li><strong>가</strong> 설명</li><li><strong>나</strong> 설명</li></ol>'
		);
		visualizeReport(r);
		expect([...r.querySelectorAll('.dg-tagt')].map((e) => e.textContent)).toEqual(['3', '4']);
	});

	it('글자뿐인 `**① …**` 문단만 이어지면(목록 없음) 단계 흐름도, 표식은 번호 꼬리표로', () => {
		const r = root('<p><strong>① 월</strong>: 충격 반영.</p><p><strong>② 화</strong>: 랠리.</p>');
		expect(visualizeReport(r)).toBe(1);
		const svg = r.querySelector('svg.dg')!;
		expect([...svg.querySelectorAll('.dg-tagt')].map((e) => e.textContent)).toEqual(['1', '2']);
		expect([...svg.querySelectorAll('.dg-t')].map((e) => e.textContent)).toEqual(['월', '화']);
		expect(r.children).toHaveLength(1);
	});

	it('`**① …**` 문단 + 목록이 이어지면 단계 흐름(표식은 동그라미 번호로)', () => {
		const r = root(
			'<h3 id="h-x">4단 인과</h3><p><strong>① 월(11/23): 충격 반영.</strong></p><ul><li>코스피 −3.31%</li></ul><p><strong>② 화(11/24): 랠리.</strong></p><ul><li>코스피 +6.32%</li></ul><p>다음 문단</p>'
		);
		expect(visualizeReport(r)).toBe(1);
		const ol = r.querySelector('ol.vz-steps')!;
		expect([...ol.querySelectorAll('.vz-step-n')].map((e) => e.textContent)).toEqual(['1', '2']);
		expect(ol.querySelector('.vz-step-t')!.textContent).toBe('월(11/23): 충격 반영.');
		expect(ol.querySelectorAll('.vz-step-b > ul')).toHaveLength(2);
		// 헤딩·뒤 문단은 그대로
		expect(r.children[0].tagName).toBe('H3');
		expect(r.lastElementChild!.textContent).toBe('다음 문단');
	});

	it('`- **라벨**: 설명` 목록 → 카드, 짧은 숫자 값이면 지표 카드', () => {
		const r = root(
			'<ul><li><strong>NAVER</strong> 162,200(-4.36%): 관망 유지.</li><li><strong>KT</strong> 44,350(+0.80%): 상승.</li></ul><ul><li><strong>PER</strong>: 20.0배</li><li><strong>FCF 수익률</strong>: 0.56%</li><li><strong>EV/EBITDA</strong>: 18.5배</li></ul>'
		);
		expect(visualizeReport(r)).toBe(2);
		const [cards, kpi] = r.querySelectorAll('ul.vz-cards');
		expect(cards.getAttribute('data-vz')).toBe('cards');
		expect(cards.querySelector('.vz-card-t')!.textContent).toBe('NAVER');
		expect(cards.querySelector('.vz-card-d')!.textContent).toBe('162,200(-4.36%): 관망 유지.');
		expect(kpi.classList.contains('kpi')).toBe(true);
		expect(kpi.querySelectorAll('.vz-card-d')[0].textContent).toBe('20.0배');
	});

	it('날짜로 시작하는 목록 → 타임라인', () => {
		const r = root(
			'<ul><li>美 11/24: BNP가 마이크론 하향.</li><li>11/26 한은 3.25%로 인상.</li><li>2026-12-04: 코스피 −5.01%.</li></ul>'
		);
		expect(visualizeReport(r)).toBe(1);
		const ul = r.querySelector('ul.vz-tl')!;
		expect([...ul.querySelectorAll('.vz-tl-d')].map((e) => e.textContent)).toEqual([
			'美 11/24',
			'11/26',
			'2026-12-04'
		]);
		expect(ul.querySelectorAll('.vz-tl-b')[1].textContent).toBe('한은 3.25%로 인상.');
	});

	it('장점·단점(좋은/나쁜 신호) 라벨 + 목록 한 쌍 → 2열 비교', () => {
		const r = root(
			'<p><strong>좋은 신호</strong></p><ul><li>질의 증가</li></ul><p><strong>나쁜 신호</strong></p><ul><li>단가 하락</li></ul>'
		);
		expect(visualizeReport(r)).toBe(1);
		const cmp = r.querySelector('.vz-cmp')!;
		const cols = cmp.querySelectorAll('.vz-cmp-col');
		expect(cols).toHaveLength(2);
		expect(cols[0].classList.contains('pos')).toBe(true);
		expect(cols[1].classList.contains('neg')).toBe(true);
		expect(cols[0].querySelector('.vz-cmp-t')!.textContent).toBe('좋은 신호');
		expect(cols[1].querySelector('li')!.textContent).toBe('단가 하락');
		expect(r.children).toHaveLength(1);
	});

	it('화살표 2개 이상(글자뿐) → 흐름도(라벨·꼬리 문장은 글로, 끝 마침표는 상자 밖, 마지막 마디 강조)', () => {
		const r = root(
			'<ul><li>코스피: 시가 5,619.51(+1.83%) → 고가 5,682.55(+2.98%) → 종가 5,241.55(-5.01%). 거래대금 33조.</li></ul>'
		);
		expect(visualizeReport(r)).toBe(1);
		const li = r.querySelector('li.vz-chain-host')!;
		expect(li.querySelector('.vz-chain-l')!.textContent).toBe('코스피');
		const svg = li.querySelector('.dg-fig[data-vz="chain"] svg.dg')!;
		const boxes = [...svg.querySelectorAll('g')].map((g) =>
			[...g.querySelectorAll('.dg-t')].map((t) => t.textContent).join(' ')
		);
		expect(boxes).toEqual([
			'시가 5,619.51(+1.83%)',
			'고가 5,682.55(+2.98%)',
			'종가 5,241.55(-5.01%)'
		]);
		expect(svg.querySelectorAll('path.dg-e')).toHaveLength(2);
		expect(svg.querySelectorAll('.dg-n.ac')).toHaveLength(1);
		expect(svg.querySelector('title')!.textContent).toBe('코스피');
		expect(li.querySelector('.vz-chain-tail')!.textContent).toBe('거래대금 33조.');
	});

	it(':::flow 블록(분기) → 마름모·갈래 라벨·끝(타원)·합류 점이 있는 흐름도', () => {
		const r = root(
			'<figure class="flow"><figcaption class="flow-cap">회차 집행</figcaption><ol class="flow-steps">' +
				'<li class="fs"><div class="fs-box"><span class="fs-n" aria-hidden="true">1</span><span class="fs-b"><span class="fs-t">예정일 도래</span></span></div></li>' +
				'<li class="fs q"><div class="fs-q"><span class="fs-qm" aria-hidden="true">?</span><span class="fs-t">직전 매수가보다 낮음?</span></div><ul class="fbs">' +
				'<li class="fb"><span class="fb-l">예 →</span><div class="fs-box"><span class="fs-b"><span class="fs-t">그 회차 매수</span></span></div></li>' +
				'<li class="fb"><span class="fb-l">아니오 →</span><div class="fs-box"><span class="fs-b"><span class="fs-t">다음 주로 미룸 (끝)</span><span class="fs-d">앞당기기 금지</span></span></div></li>' +
				'</ul></li>' +
				'<li class="fs em"><div class="fs-box"><span class="fs-n" aria-hidden="true">2</span><span class="fs-b"><span class="fs-t">기록</span></span></div></li>' +
				'</ol></figure>'
		);
		document.body.appendChild(r);
		r.style.width = '720px';
		expect(visualizeReport(r)).toBe(1);
		const fig = r.querySelector('.dg-fig[data-vz="flowchart"]')!;
		expect(fig.querySelector('.dg-cap')!.textContent).toBe('회차 집행');
		const svg = fig.querySelector('svg.dg')!;
		expect(svg.querySelectorAll('polygon.dg-n')).toHaveLength(2); // 마름모 + 범례
		expect([...svg.querySelectorAll('.dg-lt')].map((e) => e.textContent)).toEqual(['예', '아니오']);
		expect(svg.querySelectorAll('rect.dg-n.end').length).toBeGreaterThanOrEqual(1);
		expect(svgText(svg)).toContain('다음 주로 미룸');
		expect(svgText(svg)).not.toContain('(끝)');
		expect(svg.querySelectorAll('.dg-n.ac').length).toBeGreaterThanOrEqual(1);
		const desc = svg.querySelector('desc')!.textContent!;
		expect(desc).toContain(
			'분기 「직전 매수가보다 낮음?」: 예 → 그 회차 매수, 아니오 → 다음 주로 미룸 — 앞당기기 금지(끝)'
		);
		expect(Number(svg.getAttribute('width'))).toBe(Math.floor(fig.clientWidth));
		r.remove();
	});

	it('흐름도는 칸 폭으로 다시 배치된다(좁으면 갈래를 아래로 쌓고, 가로 넘침 없음)', async () => {
		const r = root(
			'<figure class="flow"><ol class="flow-steps"><li class="fs q"><div class="fs-q"><span class="fs-t">T 도달?</span></div><ul class="fbs">' +
				'<li class="fb"><span class="fb-l">예 →</span><div class="fs-box"><span class="fs-b"><span class="fs-t">50% 매도</span></span></div></li>' +
				'<li class="fb"><span class="fb-l">아니오 →</span><div class="fs-box"><span class="fs-b"><span class="fs-t">보유</span></span></div></li>' +
				'<li class="fb"><span class="fb-l">손절선 →</span><div class="fs-box"><span class="fs-b"><span class="fs-t">전량 매도</span></span></div></li>' +
				'</ul></li></ol></figure>'
		);
		r.style.width = '800px';
		document.body.appendChild(r);
		visualizeReport(r);
		const fig = r.querySelector('.dg-fig') as HTMLElement;
		const wide = fig.querySelector('svg.dg')!;
		expect(wide.querySelectorAll('.dg-lt')).toHaveLength(3); // 넓으면 선 위 라벨
		r.style.width = '320px';
		await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
		const narrow = fig.querySelector('svg.dg')!;
		expect(narrow).not.toBe(wide);
		expect(fig.querySelectorAll('svg.dg')).toHaveLength(1);
		expect(narrow.getBoundingClientRect().width).toBeLessThanOrEqual(320);
		expect(narrow.querySelectorAll('.dg-c')).toHaveLength(3); // 좁으면 상자 위 글자
		expect(fig.scrollWidth).toBeLessThanOrEqual(fig.clientWidth);
		r.remove();
	});

	it('`**결론**: …` 문단 → 요점 카드', () => {
		const r = root('<p><strong>결론</strong>: Hold 유지.</p><p><strong>결론</strong></p>');
		expect(visualizeReport(r)).toBe(1);
		expect(r.children[0].classList.contains('vz-key')).toBe(true);
		expect(r.children[1].classList.contains('vz-key')).toBe(false);
	});
});

describe('visualizeReport: 오탐 방지(원래 글자 그대로)', () => {
	const untouched = [
		['화살표 1개(값 변화)', '<p>목표가 $370 → $305로 낮춤.</p>'],
		['화살표가 굵은 글자 안', '<p><strong>A → B → C</strong> 순서</p>'],
		['마디가 너무 긺', `<p>${'가'.repeat(70)} → 나 → 다</p>`],
		[
			'문장 속 값 변화(괄호가 마디 사이에서 갈림)',
			'<p>매출 성장은 가속(+22% → +25%)하는데 영업이익은 정체. 이익률은 36% → 32%로 내려왔습니다.</p>'
		],
		[
			'가운데 마디에 문장 끝',
			'<p>매출 22% → 25%로 늘었습니다. 이익률은 36% → 32%로 내려왔습니다.</p>'
		],
		['굵은 글자 없는 번호 목록', '<ol><li>첫째</li><li>둘째</li></ol>'],
		['일부만 굵은 글자 목록', '<ul><li><strong>A</strong>: 1</li><li>B: 2</li></ul>'],
		[
			'하위 목록이 있는 카드 후보',
			'<ul><li><strong>A</strong>: 1<ul><li>x</li></ul></li><li><strong>B</strong>: 2</li></ul>'
		],
		[
			'체크리스트',
			'<ul><li><strong>A</strong> <input type="checkbox" disabled></li><li><strong>B</strong></li></ul>'
		],
		['항목 하나', '<ul><li><strong>A</strong>: 1</li></ul>'],
		['날짜 아닌 항목 섞임', '<ul><li>11/24: 하락</li><li>그 다음 반등</li></ul>'],
		[
			'같은 편 라벨 두 개',
			'<p><strong>장점</strong></p><ul><li>a</li></ul><p><strong>강점</strong></p><ul><li>b</li></ul>'
		],
		['① 문단 하나뿐', '<p><strong>① 하나</strong></p><ul><li>a</li></ul>'],
		[
			'표·코드·그림',
			'<div class="tbl-wrap"><table><tr><td>A → B → C</td></tr></table></div><pre><code>a → b → c</code></pre><figure class="flow"><p>x → y → z</p></figure>'
		]
	] as const;
	for (const [name, html] of untouched) {
		it(name, () => {
			const r = root(html);
			const before = r.innerHTML;
			expect(visualizeReport(r)).toBe(0);
			expect(r.innerHTML).toBe(before);
		});
	}
});

describe('visualizeReport: 안전', () => {
	it('본문의 이스케이프된 태그 글자는 글자로 남는다(새 요소가 생기지 않음)', () => {
		const r = root(
			'<ul><li><strong>&lt;img src=x onerror=alert(1)&gt;</strong>: &lt;script&gt;alert(1)&lt;/script&gt;</li><li><strong>B</strong>: x → &lt;svg onload=alert(1)&gt; → y</li></ul><p>a → &lt;iframe&gt; → b</p>'
		);
		visualizeReport(r);
		expect(r.querySelector('img,script,iframe,foreignObject,a,use,image')).toBeNull();
		// 그림은 흐름도 svg.dg뿐이고 글은 글자로
		for (const s of r.querySelectorAll('svg')) expect(s.classList.contains('dg')).toBe(true);
		expect(r.textContent).toContain('<img src=x onerror=alert(1)>');
		expect(svgText(r.querySelector('svg.dg')!)).toContain('<iframe>');
		expect(r.textContent).toContain('<svg onload=alert(1)>');
		// 새로 생긴 속성은 고정 이름만(이벤트 처리기·href·style 없음)
		const HTML_OK = ['class', 'data-vz', 'aria-hidden', 'data-vz-done'];
		const SVG_OK = new Set([
			...HTML_OK,
			'viewBox',
			'width',
			'height',
			'role',
			'aria-labelledby',
			'id',
			'markerWidth',
			'markerHeight',
			'refX',
			'refY',
			'orient',
			'markerUnits',
			'points',
			'd',
			'marker-end',
			'x',
			'y',
			'rx',
			'cx',
			'cy',
			'r',
			'text-anchor',
			'x1',
			'y1',
			'x2',
			'y2'
		]);
		for (const e of r.querySelectorAll('*'))
			for (const a of e.attributes)
				if (e.namespaceURI === 'http://www.w3.org/2000/svg') expect(SVG_OK.has(a.name)).toBe(true);
				else expect(HTML_OK).toContain(a.name);
	});

	it('같은 root에 두 번 돌아도 한 번만 바뀐다', () => {
		const r = root(
			'<h4>단계</h4><ol><li><strong>가</strong>: 1</li><li><strong>나</strong>: 2</li></ol>'
		);
		expect(visualizeReport(r)).toBe(1);
		const once = r.innerHTML;
		expect(visualizeReport(r)).toBe(0);
		expect(r.innerHTML).toBe(once);
	});

	it('링크·용어 풀이 등 인라인 요소는 옮겨질 뿐 그대로', () => {
		const r = root(
			'<p>시작 → <a href="https://example.com" target="_blank" rel="noopener noreferrer">링크</a> → <span class="gloss" tabindex="0" title="설명" data-gloss="용어">용어</span></p>'
		);
		expect(visualizeReport(r)).toBe(1);
		const a = r.querySelector('.vz-node a')!;
		expect(a.getAttribute('rel')).toBe('noopener noreferrer');
		expect(r.querySelector('.vz-node .gloss')!.getAttribute('title')).toBe('설명');
	});
});
