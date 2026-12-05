/**
 * 리뷰 Nit-15: 평문 대체가 앞부분만 보일 때(truncated) 안내는 본문({@html}) 밖의 흐린 안내로 따로 그린다.
 * 본문 HTML은 그대로(p·br만) 넣고, 안내 문구는 HTML이 아니라 고정 글자다.
 */
import '../../../app.css';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { PLAIN_TRUNCATED_NOTE } from '$lib/markdown/plainNote';
import type { SanitizedHtml } from '$lib/markdown/types';
import ReportView from './ReportView.svelte';

const html = (s: string) => s as SanitizedHtml;
/** plainText.ts가 줄 수 있는 모양: 원문 줄 `> [!WARNING]`이 이스케이프된 채 마지막 문단 */
const A = html('<p>첫 문단</p>\n<p>&gt; [!WARNING]<br>&lt;img src=x onerror=alert(1)&gt;</p>');

describe('ReportView: 평문 일부 표시 안내(Nit-15)', () => {
	for (const [w, h] of [
		[390, 844],
		[1280, 900]
	] as const) {
		it(`${w}: 본문 밖·아래에 흐린 안내(구분선·작은 글씨·muted), 본문 HTML은 그대로`, async () => {
			await page.viewport(w, h);
			const r = render(ReportView, {
				report: { a: A, b: html(''), hasSplit: false, truncated: true }
			});
			const part = document.querySelector('.part-a') as HTMLElement;
			expect(part.innerHTML.trim()).toBe(A);
			expect(part.textContent).not.toContain(PLAIN_TRUNCATED_NOTE);
			expect(part.querySelector('img')).toBeNull();
			const note = document.querySelector('.report-body > .trunc-note') as HTMLElement;
			expect(note.textContent).toBe(PLAIN_TRUNCATED_NOTE);
			expect(note.getAttribute('role')).toBe('note');
			expect(note.closest('.body')).toBeNull();
			const ns = getComputedStyle(note);
			const last = part.querySelector('p:last-child') as HTMLElement;
			const ps = getComputedStyle(last);
			expect(ns.color).not.toBe(ps.color);
			const probe = document.createElement('span');
			probe.style.color = 'var(--color-muted)';
			document.body.append(probe);
			expect(ns.color).toBe(getComputedStyle(probe).color);
			probe.remove();
			expect(parseFloat(ns.fontSize)).toBeLessThan(parseFloat(ps.fontSize));
			expect(ns.borderTopStyle).toBe('solid');
			// 본문 아래, 같은 왼쪽선
			const nb = note.getBoundingClientRect();
			const lb = last.getBoundingClientRect();
			expect(nb.top).toBeGreaterThanOrEqual(lb.bottom);
			expect(Math.round(nb.left)).toBe(Math.round(lb.left));
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(w);
			r.unmount();
		});
	}
	it('truncated가 없으면 안내 없음', () => {
		const r = render(ReportView, { report: { a: A, b: html(''), hasSplit: false } });
		expect(document.querySelector('.trunc-note')).toBeNull();
		r.unmount();
	});
});

describe('ReportView: 상세 시각화(t478)', () => {
	const B = html(
		'<h2 id="h-a">테마 흐름</h2>\n<ol>\n<li><strong>가</strong>: 하나</li>\n<li><strong>나</strong>: 둘</li>\n</ol>'
	);
	it('visual이면 마운트 뒤 단계 흐름도(SVG)로 바꾸고 헤딩 id는 그대로', () => {
		const r = render(ReportView, { report: { a: B, b: html(''), hasSplit: false }, visual: true });
		const part = document.querySelector('.part-a') as HTMLElement;
		const svg = part.querySelector('.dg-fig[data-vz="flowchart"] > svg.dg')!;
		expect(svg).not.toBeNull();
		// 칸 폭으로 배치(가로 넘침 없음)
		expect(svg.getBoundingClientRect().width).toBeLessThanOrEqual(part.clientWidth + 0.5);
		expect(part.querySelector('h2#h-a')).not.toBeNull();
		r.unmount();
	});
	it('visual이 없으면(기본) 본문 HTML 그대로', () => {
		const r = render(ReportView, { report: { a: B, b: html(''), hasSplit: false } });
		const part = document.querySelector('.part-a') as HTMLElement;
		expect(part.innerHTML.trim()).toBe(B);
		r.unmount();
	});
	it('본문이 바뀌면 새 본문만 보이고 이전 변환이 남지 않는다', async () => {
		const r = render(ReportView, { report: { a: B, b: html(''), hasSplit: false }, visual: true });
		const next = html('<p>새 본문</p>');
		await r.rerender({ report: { a: next, b: html(''), hasSplit: false }, visual: true });
		const parts = document.querySelectorAll('.part-a');
		expect(parts).toHaveLength(1);
		expect(parts[0].textContent?.trim()).toBe('새 본문');
		expect(document.querySelector('.vz-steps, .dg-fig')).toBeNull();
		r.unmount();
	});
});
