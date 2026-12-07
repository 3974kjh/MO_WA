import '../../../app.css';
import { describe, expect, it } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import NavOverlay from './NavOverlay.svelte';

const bars = () => [...document.querySelectorAll<HTMLElement>('.bar')];
const bar = () => document.querySelector<HTMLElement>('[role="progressbar"]')!;

describe('NavOverlay', () => {
	it('아이콘 + 막대 4개, 채워진 단계 수만큼만 켜진다. 퍼센트 숫자는 없다', () => {
		render(NavOverlay, { name: '종목', step: '종목 정보 불러오는 중', bars: 2 });
		expect(document.querySelector('svg.ic')).not.toBeNull();
		expect(bars()).toHaveLength(4);
		expect(bars().map((b) => b.dataset.on)).toEqual(['1', '1', '0', '0']);
		expect(document.body.textContent).not.toMatch(/\d+%/);
	});

	it('마지막 막대만 accent, 나머지는 회색(accent 아님)', () => {
		render(NavOverlay, { name: '종목', step: 's', bars: 4 });
		const probe = document.createElement('i');
		probe.style.color = 'var(--color-accent)';
		document.body.append(probe);
		const accent = getComputedStyle(probe).color;
		probe.remove();
		const bg = bars().map((b) => getComputedStyle(b).backgroundColor);
		expect(bg[3]).toBe(accent);
		for (const c of bg.slice(0, 3)) expect(c).not.toBe(accent);
	});

	it('role=progressbar 0~4, valuetext는 단계 수, 문구는 aria-live', () => {
		render(NavOverlay, { name: '홈', step: '오늘의 요약을 불러오는 중', bars: 3 });
		expect(bar().getAttribute('aria-valuemin')).toBe('0');
		expect(bar().getAttribute('aria-valuemax')).toBe('4');
		expect(bar().getAttribute('aria-valuenow')).toBe('3');
		expect(bar().getAttribute('aria-valuetext')).toBe('홈 화면 준비 3/4단계');
		expect(document.querySelector('[aria-live]')!.textContent).toBe('오늘의 요약을 불러오는 중');
	});

	it('켜진 막대는 튀는(overshoot) 스프링 애니메이션, 꺼진 막대는 낮은 자리표시', () => {
		render(NavOverlay, { name: '홈', step: 's', bars: 1 });
		const [on, off] = bars();
		expect(getComputedStyle(on).animationName).toContain('ov-bar');
		expect(getComputedStyle(on).animationTimingFunction).toContain('1.8');
		expect(getComputedStyle(off).animationName).toBe('none');
		expect(new DOMMatrix(getComputedStyle(off).transform).d).toBeLessThan(0.3);
	});

	it('완료(done): 막대 묶음이 pop 애니메이션', () => {
		render(NavOverlay, { name: '홈', step: '준비됐어요', bars: 4, done: true });
		expect(getComputedStyle(document.querySelector('.bars')!).animationName).toContain('ov-pop');
	});

	it('보이는 본문 영역 가운데에 고정(스크롤과 무관) · 포인터 이벤트를 받지 않는다', () => {
		render(NavOverlay, { name: '홈', step: 's', bars: 1 });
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

	it('prefers-reduced-motion: 튀는 움직임·나타남 없이 막대가 정적으로 채워진다', async () => {
		render(NavOverlay, { name: '홈', step: 's', bars: 2, done: true });
		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		try {
			const [on, , off] = bars();
			expect(getComputedStyle(on).animationName).toBe('none');
			expect(getComputedStyle(document.querySelector('.bars')!).animationName).toBe('none');
			expect(getComputedStyle(document.querySelector('.ic')!).animationName).toBe('none');
			expect(new DOMMatrix(getComputedStyle(on).transform).d).toBe(1);
			expect(new DOMMatrix(getComputedStyle(off).transform).d).toBeLessThan(0.3);
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
		}
	});

	it('색은 토큰만 쓴다(하드코딩 색·dark: 클래스 없음)', () => {
		render(NavOverlay, { name: '홈', step: 's', bars: 1 });
		expect(document.querySelector('[class*="dark:"]')).toBeNull();
	});
});

describe('t514 NavOverlay 쌓임 순서', () => {
	it('본문 sticky 층(탭 줄 6·목차 40·조건 칩 45)보다 위, 하단 탭(50)·시트(60)보다 아래', () => {
		render(NavOverlay, { name: '종목', step: 's', bars: 1 });
		const z = Number(getComputedStyle(document.querySelector<HTMLElement>('.wrap')!).zIndex);
		expect(z).toBeGreaterThan(45);
		expect(z).toBeLessThan(50);
	});
});
