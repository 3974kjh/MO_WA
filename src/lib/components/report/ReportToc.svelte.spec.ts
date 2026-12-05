/**
 * t478 상세 본문 떠 있는 목차: 오른쪽 아래 고정, 누르면 이동, 스크롤 위치에 따라 현재 항목(aria-current) 표시.
 */
import '../../../app.css';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import type { TocItem } from '$lib/markdown/types';
import ReportToc from './ReportToc.svelte';

const items: TocItem[] = [
	{ id: 'h-a', text: 'A-1. 시장', level: 2, part: 'A' },
	{ id: 'h-a2', text: '수급 표', level: 3, part: 'A' },
	{ id: 'h-b', text: 'B-1. 상세', level: 2, part: 'B' },
	{ id: 'h-c', text: 'B-2. 테마', level: 2, part: 'B' }
];

let article: HTMLElement | null = null;
function mountArticle() {
	article = document.createElement('article');
	for (const t of items) {
		const h = document.createElement(t.level === 2 ? 'h2' : 'h3');
		h.id = t.id;
		h.textContent = t.text;
		h.style.scrollMarginTop = '84px';
		const p = document.createElement('div');
		p.style.height = '1200px';
		article.append(h, p);
	}
	document.body.prepend(article);
}
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const currentText = () =>
	document
		.querySelector('[data-testid="report-toc"] a[aria-current="location"]')
		?.textContent?.trim();

afterEach(() => {
	article?.remove();
	article = null;
	window.scrollTo(0, 0);
});

describe('ReportToc', () => {
	it('항목이 2개 미만이면 그리지 않는다', async () => {
		const r = render(ReportToc, { items: items.slice(0, 1) });
		await frame();
		expect(document.querySelector('[data-testid="report-toc"]')).toBeNull();
		r.unmount();
	});

	it('PC(≥1280): 오른쪽 아래 고정 펼친 목록, 스크롤하면 현재 항목이 바뀌고 누르면 이동', async () => {
		await page.viewport(1440, 900);
		mountArticle();
		const r = render(ReportToc, { items });
		await frame();
		const nav = document.querySelector('[data-testid="report-toc"]') as HTMLElement;
		expect(nav).not.toBeNull();
		const cs = getComputedStyle(nav);
		expect(cs.position).toBe('fixed');
		const box = nav.getBoundingClientRect();
		expect(Math.round(innerWidth - box.right)).toBe(24);
		expect(Math.round(innerHeight - box.bottom)).toBe(24);
		expect(currentText()).toBe('A-1. 시장');
		// 크게 건너뛰는 스크롤(헤딩이 화면에 걸치지 않고 지나감)도 현재 항목이 바뀐다
		window.scrollTo(0, document.getElementById('h-b')!.offsetTop + 600);
		await wait(120);
		await frame();
		expect(currentText()).toBe('B-1. 상세');
		// 누르면 해당 헤딩으로 이동하고 초점이 헤딩으로
		const links = [...nav.querySelectorAll<HTMLAnchorElement>('[data-testid="report-toc-item"]')];
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['#h-a', '#h-a2', '#h-b', '#h-c']);
		for (const a of links) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
		links[1].click();
		await frame();
		expect(currentText()).toBe('수급 표');
		// html scroll-padding-top(68px) + 헤딩 scroll-margin-top(84px) 자리에 멈춘다(고정 머리 아래)
		await expect
			.poll(() => Math.round(document.getElementById('h-a2')!.getBoundingClientRect().top), {
				timeout: 3000
			})
			.toBe(68 + 84);
		expect(document.activeElement?.id).toBe('h-a2');
		// 맨 아래면 마지막 항목(이동 잠금 중에 스크롤해도 잠금이 풀리면 다시 계산)
		window.scrollTo(0, document.documentElement.scrollHeight);
		await expect.poll(currentText, { timeout: 2000 }).toBe('B-2. 테마');
		r.unmount();
	});

	it('모바일: 하단 탭 위 접힌 버튼(현재 항목·n/N) → 펼침 → 고르면 닫힘, Esc는 버튼으로 초점', async () => {
		await page.viewport(390, 844);
		mountArticle();
		const r = render(ReportToc, { items });
		await frame();
		const btn = document.querySelector('[data-testid="report-toc-toggle"]') as HTMLButtonElement;
		expect(btn).not.toBeNull();
		expect(btn.getAttribute('aria-expanded')).toBe('false');
		expect(btn.textContent).toContain('1/4');
		expect(btn.textContent).toContain('A-1. 시장');
		const b = btn.getBoundingClientRect();
		expect(b.height).toBeGreaterThanOrEqual(44);
		expect(b.right).toBeLessThanOrEqual(innerWidth);
		// 하단 탭(52px + 여백) 위
		expect(innerHeight - b.bottom).toBeGreaterThanOrEqual(52);
		await userEvent.click(btn);
		await frame();
		const links = [
			...document.querySelectorAll<HTMLAnchorElement>('[data-testid="report-toc-item"]')
		];
		expect(links).toHaveLength(4);
		for (const a of links) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(document.activeElement).toBe(links[0]);
		await userEvent.keyboard('{Escape}');
		await frame();
		const again = document.querySelector('[data-testid="report-toc-toggle"]') as HTMLButtonElement;
		expect(again).not.toBeNull();
		expect(document.activeElement).toBe(again);
		await userEvent.click(again);
		await frame();
		document.querySelectorAll<HTMLAnchorElement>('[data-testid="report-toc-item"]')[2].click();
		await frame();
		expect(document.querySelector('[data-testid="report-toc-toggle"]')!.textContent).toContain(
			'B-1. 상세'
		);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
		r.unmount();
	});
});

describe('ReportToc: 목차가 바뀌면(이전·다음 리포트)', () => {
	it('새 헤딩을 관찰하고 첫 항목부터 다시 표시', async () => {
		await page.viewport(1440, 900);
		mountArticle();
		const r = render(ReportToc, { items });
		await frame();
		window.scrollTo(0, document.getElementById('h-c')!.offsetTop);
		await expect.poll(currentText, { timeout: 2000 }).toBe('B-2. 테마');
		window.scrollTo(0, 0);
		const next: TocItem[] = [
			{ id: 'h-a', text: '새 1장', level: 2, part: 'A' },
			{ id: 'h-b', text: '새 2장', level: 2, part: 'A' }
		];
		await r.rerender({ items: next });
		await frame();
		await expect.poll(currentText, { timeout: 2000 }).toBe('새 1장');
		r.unmount();
	});
});
