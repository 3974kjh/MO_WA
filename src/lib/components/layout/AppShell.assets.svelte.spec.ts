/** B16(t576) 새 대메뉴 '자산': PC 사이드바는 포트폴리오 바로 옆, 모바일(390×844)은 하단 탭 4 + 더보기(시트 첫 그룹)로 들어간다. */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { resetOpenSheets } from '$lib/components/ui/sheetStack';
import AppShell from './AppShell.svelte';

afterEach(() => {
	resetOpenSheets();
	document.body.style.overflow = '';
	vi.unstubAllGlobals();
});
const labels = (sel: string) =>
	[...document.querySelectorAll(sel)].map((a) => a.textContent?.replace(/\s+/g, ' ').trim());
const mount = (current: 'assets' | 'portfolio') => {
	vi.stubGlobal('requestIdleCallback', () => 0);
	return render(AppShell, { current, pendingCount: 0, children: (() => {}) as never });
};

describe('자산 대메뉴 내비(B16)', () => {
	it('PC 사이드바: 홈·브리핑·포트폴리오·자산·매매일지 순서, 자산이 현재 메뉴', async () => {
		await page.viewport(1280, 800);
		mount('assets');
		const side = labels('aside .nav > a');
		expect(side.slice(0, 5)).toEqual(['홈', '브리핑', '포트폴리오', '자산', '매매일지']);
		const a = [...document.querySelectorAll<HTMLAnchorElement>('aside .nav > a')].find((x) =>
			x.textContent?.includes('자산')
		)!;
		expect(a.getAttribute('href')).toBe('/assets');
		expect(a.getAttribute('aria-current')).toBe('page');
	});

	it('모바일 390×844: 하단 탭은 4개(자산 없음) + 더보기, 자산 화면이면 더보기가 현재, 시트 첫 그룹에 자산', async () => {
		await page.viewport(390, 844);
		mount('assets');
		const tabs = document.querySelector('nav.tabbar')!;
		expect(labels('nav.tabbar > a')).toEqual(['홈', '브리핑', '포트폴리오', '매매일지']);
		expect(tabs.querySelectorAll('a, button')).toHaveLength(5);
		const more = document.querySelector<HTMLButtonElement>('button.more-btn')!;
		expect(more.getAttribute('aria-current')).toBe('page');
		more.click();
		await expect.poll(() => document.querySelector('.more-nav')).not.toBeNull();
		const groups = labels('.more-nav .nav-label');
		expect(groups[0]).toBe('자산');
		const first = document.querySelector<HTMLAnchorElement>('.more-nav a')!;
		expect(first.textContent).toContain('자산');
		expect(first.getAttribute('href')).toBe('/assets');
		expect(first.getAttribute('aria-current')).toBe('page');
	});

	it('포트폴리오 화면이면 더보기는 현재가 아니다', async () => {
		await page.viewport(390, 844);
		mount('portfolio');
		expect(document.querySelector('button.more-btn')!.getAttribute('aria-current')).toBeNull();
	});
});
