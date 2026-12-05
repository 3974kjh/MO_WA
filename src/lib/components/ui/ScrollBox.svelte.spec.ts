/**
 * t486 공통 내부 스크롤 상자: 행이 많으면 상자 안에서만 스크롤(최대 높이 · overscroll contain · 키보드 포커스 · 아래 페이드),
 * 행이 적으면 내용 높이 그대로(스크롤·포커스 없음).
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { createRawSnippet } from 'svelte';
import '$lib/styles/scroll.css';
import ScrollBox from './ScrollBox.svelte';

const rows = (n: number) =>
	createRawSnippet(() => ({
		render: () =>
			`<table><thead><tr><th>이름</th></tr></thead><tbody>${Array.from({ length: n }, (_, i) => `<tr><td style="height:40px">행 ${i + 1}</td></tr>`).join('')}</tbody></table>`
	}));

describe('ScrollBox', () => {
	it('행이 많으면 최대 높이에서 멈추고 안에서 스크롤 — region·tabindex·아래 페이드, 머리는 sticky', async () => {
		const { container } = render(ScrollBox, {
			label: '테스트 표',
			max: '200px',
			children: rows(30)
		});
		const box = container.querySelector<HTMLElement>('.mw-sbx')!;
		const sc = container.querySelector<HTMLElement>('.mw-sbx-in')!;
		await expect.poll(() => sc.getAttribute('tabindex')).toBe('0');
		expect(sc.getBoundingClientRect().height).toBeLessThanOrEqual(201);
		expect(sc.scrollHeight).toBeGreaterThan(sc.clientHeight);
		expect(sc.getAttribute('role')).toBe('region');
		expect(sc.getAttribute('aria-label')).toBe('테스트 표');
		expect(getComputedStyle(sc).overscrollBehaviorY).toBe('contain');
		expect(getComputedStyle(sc.querySelector('th')!).position).toBe('sticky');
		expect(box.hasAttribute('data-bot')).toBe(true);
		expect(box.hasAttribute('data-top')).toBe(false);
		sc.scrollTop = sc.scrollHeight;
		await expect.poll(() => box.hasAttribute('data-top')).toBe(true);
		expect(box.hasAttribute('data-bot')).toBe(false);
	});

	it('행이 적으면 내용 높이 그대로 — 스크롤·포커스·페이드 없음', async () => {
		const { container } = render(ScrollBox, { label: '짧은 표', max: '400px', children: rows(2) });
		const box = container.querySelector<HTMLElement>('.mw-sbx')!;
		const sc = container.querySelector<HTMLElement>('.mw-sbx-in')!;
		expect(sc.scrollHeight).toBeLessThanOrEqual(sc.clientHeight + 1);
		expect(sc.hasAttribute('tabindex')).toBe(false);
		expect(box.hasAttribute('data-bot')).toBe(false);
	});
});
