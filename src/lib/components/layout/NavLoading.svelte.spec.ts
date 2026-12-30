import '../../../app.css';
import { describe, expect, it } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import NavLoading from './NavLoading.svelte';

const bar = () => document.querySelector<HTMLElement>('[role="progressbar"]')!;
const sweep = () => document.querySelector<HTMLElement>('.glide')!;

describe('NavLoading 렌더·접근성', () => {
	it('문구는 바 위(DOM·화면 모두). B9: 퍼센트 숫자는 없다', () => {
		render(NavLoading, { name: '종목', step: '보유 종목 불러오는 중' });
		const step = document.querySelector('.step')!;
		expect(step.textContent).toBe('보유 종목 불러오는 중');
		expect(document.body.textContent).not.toMatch(/\d+%/);
		expect(document.querySelector('.pct')).toBeNull();
		expect(step.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			bar().getBoundingClientRect().top
		);
		expect(step.compareDocumentPosition(bar()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('B9: 값 없는 progressbar(aria-valuenow 없음), valuetext·aria-live는 지금 문구', () => {
		render(NavLoading, { name: '종목', step: '시세 기준 시각 확인 중' });
		expect(bar().getAttribute('aria-label')).toBe('종목 화면 준비');
		expect(bar().hasAttribute('aria-valuenow')).toBe(false);
		expect(bar().hasAttribute('aria-valuemax')).toBe(false);
		expect(bar().getAttribute('aria-valuetext')).toBe('시세 기준 시각 확인 중');
		const live = document.querySelector('[aria-live]')!;
		expect(live.getAttribute('aria-live')).toBe('polite');
		expect(live.textContent).toBe('시세 기준 시각 확인 중');
	});

	it('B9: accent 띠가 transform만으로 막대 안을 끝없이 쓸고 간다(인라인 진행 값 없음)', () => {
		render(NavLoading, { name: '홈', step: 's' });
		const c = getComputedStyle(sweep());
		expect(c.animationName).toContain('nl-sweep');
		expect(c.animationIterationCount).toBe('infinite');
		expect(c.animationDuration).toBe('1.4s');
		expect(sweep().getAttribute('style')).toBeNull();
		expect(getComputedStyle(bar()).overflow).toBe('hidden');
	});

	it('B9: 완료(done)면 반복을 멈추고 막대가 가득 찬 뒤 카드가 흐려진다', () => {
		render(NavLoading, { name: '홈', step: '준비됐어요', done: true });
		const c = getComputedStyle(sweep());
		expect(c.animationName).toContain('nl-fill');
		expect(c.animationIterationCount).toBe('1');
		for (const a of document.getAnimations()) {
			try {
				a.finish();
			} catch {
				/* 무한 반복(스켈레톤) */
			}
		}
		expect(sweep().getBoundingClientRect().width).toBeCloseTo(
			bar().getBoundingClientRect().width,
			0
		);
		const w = getComputedStyle(document.querySelector('[data-testid="nav-loading"]')!);
		expect(w.animationName).toContain('nl-out');
	});

	it('prefers-reduced-motion: 띠 반복이 꺼지고 가운데에 멈춘다(스켈레톤 광택도 꺼짐)', async () => {
		render(NavLoading, { name: '홈', step: 's' });
		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		try {
			expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true);
			expect(getComputedStyle(sweep()).animationName).toBe('none');
			expect(getComputedStyle(document.querySelector('.sk span')!).animationName).toBe('none');
			const t = bar().getBoundingClientRect();
			const s = sweep().getBoundingClientRect();
			expect(Math.abs((s.left + s.right) / 2 - (t.left + t.right) / 2)).toBeLessThan(2);
			expect(
				parseFloat(
					getComputedStyle(document.querySelector('[data-testid="nav-loading"]')!).animationDuration
				)
			).toBeLessThan(0.001); // 나타남 애니메이션은 전역 규칙으로 즉시
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
		}
	});

	it('메뉴 이름(.name)은 13px·500·카드 안 muted — 디자이너 v1.8이 참조하는 클래스', () => {
		render(NavLoading, { name: '종목', step: 's' });
		const n = getComputedStyle(document.querySelector('.name')!);
		expect(n.fontSize).toBe('13px');
		expect(n.fontWeight).toBe('500');
		const probe = document.createElement('i');
		probe.style.color = 'var(--mw-card-sub)';
		document.body.append(probe);
		expect(n.color).toBe(getComputedStyle(probe).color);
		probe.remove();
	});

	it('색은 토큰만 쓴다(띠는 accent 하나, dark: 클래스 없음)', () => {
		render(NavLoading, { name: '홈', step: 's' });
		const accent = getComputedStyle(document.documentElement)
			.getPropertyValue('--color-accent')
			.trim();
		expect(accent).not.toBe('');
		const probe = document.createElement('i');
		probe.style.color = accent;
		document.body.append(probe);
		expect(getComputedStyle(sweep()).backgroundColor).toBe(getComputedStyle(probe).color);
		probe.remove();
		expect(document.querySelector('[class*="dark:"]')).toBeNull();
	});
});

describe('t514 NavLoading 쌓임 순서', () => {
	it('본문 sticky 층(탭 줄 6·목차 40·조건 칩 45)보다 위, 하단 탭(50)·시트(60)보다 아래', () => {
		render(NavLoading, { name: '종목', step: 's' });
		const z = Number(getComputedStyle(document.querySelector<HTMLElement>('.wrap')!).zIndex);
		expect(z).toBeGreaterThan(45);
		expect(z).toBeLessThan(50);
	});
});
