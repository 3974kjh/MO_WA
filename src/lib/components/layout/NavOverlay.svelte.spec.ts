import '../../../app.css';
import { describe, expect, it } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import NavOverlay from './NavOverlay.svelte';

const bars = () => [...document.querySelectorAll<HTMLElement>('.bar')];
const bar = () => document.querySelector<HTMLElement>('[role="progressbar"]')!;

describe('NavOverlay', () => {
	it('아이콘 + 막대 4개. 퍼센트 숫자·단계 수 표시가 없다', () => {
		render(NavOverlay, { name: '종목', step: '종목 정보 불러오는 중' });
		expect(document.querySelector('svg.ic')).not.toBeNull();
		expect(bars()).toHaveLength(4);
		expect(document.body.textContent).not.toMatch(/\d+%|\d\/4/);
	});

	it('마지막 막대만 accent, 나머지는 회색(accent 아님)', () => {
		render(NavOverlay, { name: '종목', step: 's' });
		const probe = document.createElement('i');
		probe.style.color = 'var(--color-accent)';
		document.body.append(probe);
		const accent = getComputedStyle(probe).color;
		probe.remove();
		const bg = bars().map((b) => getComputedStyle(b).backgroundColor);
		expect(bg[3]).toBe(accent);
		for (const c of bg.slice(0, 3)) expect(c).not.toBe(accent);
	});

	it('B9: 값 없는 progressbar(aria-valuenow 없음), valuetext·aria-live는 지금 문구', () => {
		render(NavOverlay, { name: '홈', step: '오늘의 요약을 불러오는 중' });
		expect(bar().getAttribute('aria-label')).toBe('홈 화면 준비');
		expect(bar().hasAttribute('aria-valuenow')).toBe(false);
		expect(bar().hasAttribute('aria-valuemax')).toBe(false);
		expect(bar().getAttribute('aria-valuetext')).toBe('오늘의 요약을 불러오는 중');
		expect(document.querySelector('[aria-live]')!.textContent).toBe('오늘의 요약을 불러오는 중');
	});

	it('B9: 네 막대 모두 같은 물결 애니메이션을 무한 반복하고, 140ms씩 늦게 출발한다', () => {
		render(NavOverlay, { name: '홈', step: 's' });
		const cs = bars().map((b) => getComputedStyle(b));
		for (const c of cs) {
			expect(c.animationName).toContain('ov-wave');
			expect(c.animationIterationCount).toBe('infinite');
			expect(c.animationDuration).toBe('1.2s');
		}
		expect(cs.map((c) => c.animationDelay)).toEqual(['0s', '0.14s', '0.28s', '0.42s']);
	});

	// B9 리뷰 Nit-2: 물결이 레이아웃 속성(height 등)을 애니메이션해도 통과하던 구멍. 실제로 적용된 keyframes 규칙을 읽어
	// 모든 키프레임이 transform·opacity만 바꾸는지 고정한다(합성 스레드에서만 도는 속성 = 느린 기기에서도 끊기지 않음).
	it('B9 Nit-2: 막대 물결 keyframes는 transform과 opacity만 애니메이션한다', () => {
		render(NavOverlay, { name: '홈', step: 's' });
		const name = getComputedStyle(bars()[0]!).animationName;
		expect(name).toContain('ov-wave');
		const rule = [...document.styleSheets]
			.flatMap((sheet) => [...sheet.cssRules])
			.find((r): r is CSSKeyframesRule => r instanceof CSSKeyframesRule && r.name === name);
		expect(rule, `keyframes ${name}`).toBeDefined();
		const props = new Set<string>();
		for (const kf of rule!.cssRules as unknown as CSSKeyframeRule[])
			for (const p of kf.style) props.add(p);
		// 부분집합 단정: 일부 키프레임이 transform만 바꿔도 통과(정확히 둘 다 쓸 필요 없음), 다른 속성이 하나라도 있으면 실패
		expect(props.size).toBeGreaterThan(0);
		expect([...props].filter((p) => p !== 'opacity' && p !== 'transform')).toEqual([]);
		expect(rule!.cssRules.length).toBeGreaterThanOrEqual(2);
	});

	it('B9: 완료(done)여도 물결은 멈추지 않고(튀지 않게) 막대 묶음이 한 번 부푼다', () => {
		render(NavOverlay, { name: '홈', step: '준비됐어요', done: true });
		expect(getComputedStyle(document.querySelector('.bars')!).animationName).toContain('ov-pop');
		expect(getComputedStyle(document.querySelector('.ic')!).animationName).toContain('ov-hop');
		for (const b of bars()) expect(getComputedStyle(b).animationName).toContain('ov-wave');
	});

	it('B9: leaving이면 감싼 층이 페이드아웃', () => {
		render(NavOverlay, { name: '홈', step: 's', done: true, leaving: true });
		const wrap = document.querySelector<HTMLElement>('[data-testid="nav-overlay"]')!;
		expect(getComputedStyle(wrap).animationName).toContain('ov-out');
	});

	it('보이는 본문 영역 가운데에 고정(스크롤과 무관) · 포인터 이벤트를 받지 않는다', () => {
		render(NavOverlay, { name: '홈', step: 's' });
		const wrap = document.querySelector<HTMLElement>('[data-testid="nav-overlay"]')!;
		const w = getComputedStyle(wrap);
		expect(w.position).toBe('fixed');
		expect(w.pointerEvents).toBe('none');
		for (const x of document.getAnimations()) {
			try {
				x.finish();
			} catch {
				/* 무한 반복 */
			}
		}
		const a = wrap.getBoundingClientRect();
		const b = document.querySelector('.ov')!.getBoundingClientRect();
		expect(Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2)).toBeLessThan(1.5);
		expect(Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2)).toBeLessThan(1.5);
	});

	it('prefers-reduced-motion: 반복·튀는 움직임 없이 막대가 정지해 있고, 사라질 때는 짧은 페이드', async () => {
		render(NavOverlay, { name: '홈', step: 's', done: true, leaving: true });
		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		try {
			for (const b of bars()) {
				expect(getComputedStyle(b).animationName).toBe('none');
				expect(new DOMMatrix(getComputedStyle(b).transform).d).toBeCloseTo(0.6, 2);
			}
			expect(getComputedStyle(document.querySelector('.bars')!).animationName).toBe('none');
			expect(getComputedStyle(document.querySelector('.ic')!).animationName).toBe('none');
			const wrap = document.querySelector<HTMLElement>('[data-testid="nav-overlay"]')!;
			expect(getComputedStyle(wrap).animationName).toContain('ov-out-rm');
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
		}
	});

	it('색은 토큰만 쓴다(하드코딩 색·dark: 클래스 없음)', () => {
		render(NavOverlay, { name: '홈', step: 's' });
		expect(document.querySelector('[class*="dark:"]')).toBeNull();
	});
});

describe('t514 NavOverlay 쌓임 순서', () => {
	it('본문 sticky 층(탭 줄 6·목차 40·조건 칩 45)보다 위, 하단 탭(50)·시트(60)보다 아래', () => {
		render(NavOverlay, { name: '종목', step: 's' });
		const z = Number(getComputedStyle(document.querySelector<HTMLElement>('.wrap')!).zIndex);
		expect(z).toBeGreaterThan(45);
		expect(z).toBeLessThan(50);
	});
});
