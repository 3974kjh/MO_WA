import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import ScrollTop from './ScrollTop.svelte';

let main: HTMLElement;
const originals: Element[] = [];

const button = () => document.querySelector<HTMLButtonElement>('[data-testid="scroll-top"]')!;
const isVisible = () => {
	const b = button();
	const s = getComputedStyle(b);
	return s.display !== 'none' && s.visibility !== 'hidden' && b.classList.contains('show');
};
const frame = () =>
	new Promise<void>((resolve) =>
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
	);

async function scroll(y: number) {
	window.scrollTo({ top: y, behavior: 'instant' });
	window.dispatchEvent(new Event('scroll'));
	await frame();
	await tick();
}
async function motion(value: 'reduce' | 'no-preference') {
	await cdp().send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-reduced-motion', value }]
	});
}

beforeEach(async () => {
	await motion('no-preference');
	main = document.createElement('main');
	main.id = 'main';
	main.tabIndex = -1;
	main.style.height = '3000px';
	document.body.prepend(main);
});

afterEach(async () => {
	cleanup();
	vi.restoreAllMocks();
	main.remove();
	for (const e of originals.splice(0)) e.remove();
	window.scrollTo({ top: 0, behavior: 'instant' });
	await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

describe('ScrollTop', () => {
	it('맨 위에서는 숨고 400px 이상 내리면 보이며 다시 올라오면 숨는다', async () => {
		render(ScrollTop);
		await scroll(0);
		expect(isVisible()).toBe(false);
		expect(button().tabIndex).toBe(-1);

		await scroll(399);
		expect(isVisible()).toBe(false);

		await scroll(600);
		expect(isVisible()).toBe(true);
		expect(button().getAttribute('aria-label')).toBe('맨 위로');
		expect(button().tabIndex).toBe(0);
		await vi.waitFor(() => expect(button().getBoundingClientRect().width).toBeCloseTo(48, 0));
		expect(button().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

		await scroll(0);
		expect(isVisible()).toBe(false);
	});

	it('내부 스크롤 상자만 스크롤하면 보이지 않는다', async () => {
		render(ScrollTop);
		const inner = document.createElement('div');
		inner.style.cssText = 'height:100px;overflow:auto';
		inner.innerHTML = '<div style="height:2000px"></div>';
		main.append(inner);
		inner.scrollTop = 800;
		inner.dispatchEvent(new Event('scroll'));
		await frame();
		await tick();
		expect(isVisible()).toBe(false);
	});

	it('누르면 부드럽게 맨 위로 이동하고 본문으로 포커스를 옮긴다', async () => {
		render(ScrollTop);
		await scroll(800);
		const spy = vi.spyOn(window, 'scrollTo');
		button().focus({ preventScroll: true });
		button().click();
		expect(spy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
		expect(document.activeElement).toBe(main);
		await vi.waitFor(() => expect(window.scrollY).toBe(0), { timeout: 3000 });
		await vi.waitFor(() => expect(isVisible()).toBe(false));
	});

	it('동작 줄이기에서는 애니메이션 없이 즉시 맨 위로 이동한다', async () => {
		await motion('reduce');
		render(ScrollTop);
		await scroll(800);
		expect(isVisible()).toBe(true);
		expect(getComputedStyle(button()).transitionProperty).toBe('none');
		const spy = vi.spyOn(window, 'scrollTo');
		button().click();
		expect(spy).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
		expect(window.scrollY).toBe(0);
		expect(document.activeElement).toBe(main);
		await vi.waitFor(() => expect(isVisible()).toBe(false));
	});

	it('열린 시트·대화상자·지도에서는 숨고 닫힌 시트는 무시한다', async () => {
		render(ScrollTop);
		await scroll(800);
		const items = [
			() => {
				const e = document.createElement('div');
				e.setAttribute('role', 'dialog');
				e.setAttribute('aria-modal', 'true');
				return e;
			},
			() => {
				const e = document.createElement('dialog');
				e.setAttribute('open', '');
				return e;
			},
			() => {
				const e = document.createElement('div');
				e.setAttribute('data-scrolltop-hide', '');
				return e;
			}
		];
		for (const make of items) {
			const e = make();
			document.body.append(e);
			originals.push(e);
			expect(getComputedStyle(button()).display).toBe('none');
			e.remove();
			expect(isVisible()).toBe(true);
		}
		const closed = document.createElement('div');
		closed.setAttribute('role', 'dialog');
		closed.setAttribute('aria-modal', 'true');
		closed.setAttribute('inert', '');
		document.body.append(closed);
		originals.push(closed);
		expect(isVisible()).toBe(true);
	});

	it('blocked이면 숨는다', async () => {
		render(ScrollTop, { blocked: true });
		await scroll(800);
		expect(isVisible()).toBe(false);
	});
});
