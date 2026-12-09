/**
 * B3 리뷰 L-4: 정확한 금액 팝오버가 아래 자리에서 [data-popover-avoid] 컨트롤(시세 추이 기간 버튼)을 덮으면 위로 올라간다.
 * 덮지 않으면 예전처럼 아래.
 */
import '../../../app.css';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ExactPopover from './ExactPopover.svelte';
import { exactPopover } from './exactValue.svelte';

afterEach(() => {
	exactPopover.hide();
	document.querySelectorAll('[data-t]').forEach((n) => n.remove());
});

function setup(withAvoid: boolean, top = 300) {
	const anchor = document.createElement('span');
	anchor.dataset.t = '1';
	anchor.textContent = '5억 9,600만';
	anchor.style.cssText = `position:absolute;left:100px;top:${top}px`;
	document.body.appendChild(anchor);
	const seg = document.createElement('div');
	seg.dataset.t = '1';
	if (withAvoid) seg.setAttribute('data-popover-avoid', '');
	seg.style.cssText = `position:absolute;left:60px;top:${top + 40}px;width:200px;height:32px`;
	document.body.appendChild(seg);
	return { anchor, seg };
}
const overlap = (a: DOMRect, b: DOMRect) =>
	a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

describe('ExactPopover 피하기', () => {
	it('아래 자리가 피할 컨트롤을 덮으면 위로', async () => {
		render(ExactPopover);
		const { anchor, seg } = setup(true);
		exactPopover.show(anchor, '실거래 중앙값', '596,000,000원');
		await expect
			.poll(() => document.getElementById('exact-popover')?.style.top || '')
			.not.toBe('0px');
		await new Promise((r) => setTimeout(r, 50));
		const pop = document.getElementById('exact-popover')!.getBoundingClientRect();
		expect(overlap(pop, seg.getBoundingClientRect())).toBe(false);
		expect(pop.bottom).toBeLessThanOrEqual(anchor.getBoundingClientRect().top);
	});

	it('표시가 없으면 예전처럼 아래(다른 화면 동작 그대로)', async () => {
		render(ExactPopover);
		const { anchor } = setup(false);
		exactPopover.show(anchor, '실거래 중앙값', '596,000,000원');
		await new Promise((r) => setTimeout(r, 80));
		const pop = document.getElementById('exact-popover')!.getBoundingClientRect();
		expect(pop.top).toBeGreaterThanOrEqual(anchor.getBoundingClientRect().bottom);
	});

	it('위에 자리가 없으면 피할 컨트롤 바로 아래로(여전히 겹치지 않음)', async () => {
		render(ExactPopover);
		const { anchor, seg } = setup(true, 20);
		exactPopover.show(anchor, '실거래 중앙값', '596,000,000원');
		await new Promise((r) => setTimeout(r, 80));
		const pop = document.getElementById('exact-popover')!.getBoundingClientRect();
		expect(overlap(pop, seg.getBoundingClientRect())).toBe(false);
		expect(pop.top).toBeGreaterThanOrEqual(seg.getBoundingClientRect().bottom);
	});
});
