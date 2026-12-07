/**
 * t478 상세 본문 떠 있는 목차: 누르면 이동, 스크롤 위치에 따라 현재 항목(aria-current) 표시.
 * t509: 오른쪽 위(상단바 아래 12px). 본문(article) 오른쪽에 자리가 있으면 레일(펼친 목록), 없으면 작은 버튼.
 * t510: [data-mw-sticky="on"] 떠 있는 조건 영역과 가로로 겹치면 그 아래 + 12px로 내려간다.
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

	it('PC(≥1280): 오른쪽 위 고정 펼친 목록, 스크롤하면 현재 항목이 바뀌고 누르면 이동', async () => {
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
		// 상단바(60) 아래 12px
		expect(Math.round(box.top)).toBe(72);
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

	it('모바일: 오른쪽 위 작은 접힌 버튼(진행·n/N) → 아래로 펼침 → 고르면 닫힘, Esc는 버튼으로 초점', async () => {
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
		expect(Math.round(innerWidth - b.right)).toBe(12);
		// 모바일 상단바(52) 아래 12px, 작은 버튼(현재 항목 글은 숨김)
		const nb = document.querySelector('[data-testid="report-toc"]')!.getBoundingClientRect();
		expect(Math.round(nb.top)).toBe(64);
		expect(b.width).toBeLessThanOrEqual(140);
		await userEvent.click(btn);
		await frame();
		const links = [
			...document.querySelectorAll<HTMLAnchorElement>('[data-testid="report-toc-item"]')
		];
		expect(links).toHaveLength(4);
		for (const a of links) expect(a.offsetHeight).toBeGreaterThanOrEqual(44);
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

describe('ReportToc: 고정 너비(t481)', () => {
	const long: TocItem[] = [
		{ id: 'h-a', text: '짧음', level: 2, part: 'A' },
		{
			id: 'h-b',
			text: '4-2. 새 실거래 (11/30 브리핑 이후 직방에서 처음 확인한 신고분, 국토부 원본 미대조)',
			level: 3,
			part: 'A'
		},
		{ id: 'h-c', text: '끝', level: 2, part: 'B' }
	];
	const navW = () =>
		Math.round(document.querySelector('[data-testid="report-toc"]')!.getBoundingClientRect().width);

	it('PC: 짧은 목차와 긴 목차의 펼친 목록 너비가 같고(256px), 긴 항목은 한 줄 말줄임 + title', async () => {
		await page.viewport(1440, 900);
		mountArticle();
		const r = render(ReportToc, { items });
		await frame();
		const short = navW();
		expect(short).toBe(256);
		await r.rerender({ items: long });
		await frame();
		expect(navW()).toBe(short);
		const a = document.querySelectorAll<HTMLAnchorElement>('[data-testid="report-toc-item"]')[1];
		expect(a.getAttribute('title')).toBe(long[1].text);
		const tt = a.querySelector('.tt') as HTMLElement;
		expect(getComputedStyle(tt).textOverflow).toBe('ellipsis');
		expect(tt.scrollWidth).toBeGreaterThan(tt.clientWidth);
		expect(Math.round(a.getBoundingClientRect().height)).toBeLessThanOrEqual(48);
		// 현재 항목(굵게)이 바뀌어도 너비 그대로
		a.click();
		await frame();
		expect(navW()).toBe(short);
		r.unmount();
	});

	it('모바일: 접힌 버튼 너비는 현재 항목 글 길이와 무관, 펼친 목록은 256 고정', async () => {
		await page.viewport(390, 844);
		mountArticle();
		const r = render(ReportToc, { items: long });
		await frame();
		const w0 = navW();
		expect(w0).toBeLessThan(256);
		const btn = document.querySelector('[data-testid="report-toc-toggle"]') as HTMLButtonElement;
		expect(btn.getAttribute('title')).toBe('짧음');
		await userEvent.click(btn);
		await frame();
		expect(navW()).toBe(256);
		document.querySelectorAll<HTMLAnchorElement>('[data-testid="report-toc-item"]')[1].click();
		await frame();
		const again = document.querySelector('[data-testid="report-toc-toggle"]') as HTMLButtonElement;
		expect(again.getAttribute('title')).toBe(long[1].text);
		expect(navW()).toBe(w0);
		r.unmount();
	});

	it('256+24보다 좁은 화면(270): 화면 폭 - 24px로 줄고 넘치지 않는다', async () => {
		await page.viewport(270, 700);
		mountArticle();
		const r = render(ReportToc, { items: long });
		await frame();
		await userEvent.click(document.querySelector('[data-testid="report-toc-toggle"]')!);
		await frame();
		expect(navW()).toBe(246);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(270);
		r.unmount();
	});
});

describe('ReportToc: 오른쪽 위 자리(t509·t510)', () => {
	const navBox = () =>
		document.querySelector('[data-testid="report-toc"]')!.getBoundingClientRect();

	it('본문(article) 오른쪽에 자리가 있으면 레일: 본문 오른쪽 32px, 자리가 없으면 작은 버튼', async () => {
		await page.viewport(1440, 900);
		mountArticle();
		article!.style.width = '700px';
		const r = render(ReportToc, { target: article!, props: { items } });
		await frame();
		const ar = article!.getBoundingClientRect();
		expect(document.querySelector('[data-testid="report-toc-item"]')).not.toBeNull();
		expect(Math.round(navBox().left)).toBe(Math.round(ar.right + 32));
		// 본문이 넓어져 자리가 없으면 접힌 버튼(오른쪽 위)
		article!.style.width = '1300px';
		await wait(80);
		await frame();
		expect(document.querySelector('[data-testid="report-toc-toggle"]')).not.toBeNull();
		expect(Math.round(innerWidth - navBox().right)).toBe(24);
		r.unmount();
	});

	it('떠 있는 조건 영역과 가로로 겹치면 그 아래로, 사라지면 다시 상단바 아래로', async () => {
		await page.viewport(1440, 900);
		mountArticle();
		const chip = document.createElement('div');
		chip.setAttribute('data-mw-sticky', 'off');
		Object.assign(chip.style, {
			position: 'fixed',
			top: '68px',
			right: '0px',
			width: '600px',
			height: '40px'
		});
		document.body.append(chip);
		const r = render(ReportToc, { items });
		await frame();
		expect(Math.round(navBox().top)).toBe(72);
		chip.setAttribute('data-mw-sticky', 'on');
		await expect.poll(() => Math.round(navBox().top), { timeout: 2000 }).toBe(68 + 40 + 12);
		// 가로로 안 겹치면(왼쪽으로 비켜 있으면) 내려가지 않는다
		chip.style.right = '';
		chip.style.left = '0px';
		window.dispatchEvent(new Event('scroll'));
		await expect.poll(() => Math.round(navBox().top), { timeout: 2000 }).toBe(72);
		chip.remove();
		r.unmount();
	});
});
