/**
 * t487 컨텍스트 칩: 지켜보는 탭·필터 줄이 위로 사라지면 보이고, 누르면 선택 창(PPMB-48 PickerSheet)이 열린다.
 * 창 안에서 고르는 것은 임시 값이고, 적용(체크)을 눌러야 원래 동작(onpick)을 부른다. 취소·Esc는 그대로 닫는다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import ContextChip from './ContextChipView.svelte';
import type { ChipGroup } from './contextChip';

let bar: HTMLDivElement;
let spacer: HTMLDivElement;
afterEach(() => {
	bar?.remove();
	spacer?.remove();
	window.scrollTo(0, 0);
});

function setup(onpick = vi.fn(), note?: string) {
	bar = document.createElement('div');
	bar.style.height = '40px';
	bar.style.marginTop = '120px'; // 상단바(60) 아래에 있는 줄
	bar.textContent = '탭 줄';
	spacer = document.createElement('div');
	spacer.style.height = '3000px';
	document.body.prepend(spacer);
	document.body.prepend(bar);
	const groups: ChipGroup[] = [
		{
			label: '탭',
			options: [
				{ id: 'a', label: '오늘 브리핑', active: true, onpick: vi.fn() },
				{ id: 'b', label: '시세 동향', active: false, onpick }
			]
		},
		{ label: '주기', options: [{ id: 'w', label: '주간', active: true }] }
	];
	const r = render(ContextChip, { watch: bar, groups, label: '부동산 보기', note });
	return { ...r, onpick };
}

describe('ContextChip', () => {
	it('줄이 보이면 숨김, 위로 사라지면 보임 — 요약은 지금 탭 · 필터', async () => {
		const { container } = setup();
		const cc = container.querySelector<HTMLElement>('[data-testid="context-chip"]')!;
		await new Promise((r) => setTimeout(r, 50));
		expect(cc.hasAttribute('data-show')).toBe(false);
		expect(cc.hasAttribute('inert')).toBe(true);
		window.scrollTo(0, 600);
		await expect.poll(() => cc.getAttribute('data-show')).toBe('true');
		expect(cc.querySelector('.sum')!.textContent).toBe('오늘 브리핑 · 주간');
		window.scrollTo(0, 0);
		await expect.poll(() => cc.hasAttribute('data-show')).toBe(false);
	});

	it('PPMB-50 note(창 밖에서 고른 날짜·기간)는 요약 맨 앞', async () => {
		const { container } = setup(vi.fn(), '2026.11.20–11.26');
		const cc = container.querySelector<HTMLElement>('[data-testid="context-chip"]')!;
		window.scrollTo(0, 600);
		await expect.poll(() => cc.getAttribute('data-show')).toBe('true');
		expect(cc.querySelector('.sum')!.textContent).toBe('2026.11.20–11.26 · 오늘 브리핑 · 주간');
	});

	it('누르면 선택 창 → 고르기만 하면 그대로, 취소는 원래 값 유지, 적용해야 onpick. Esc는 닫고 칩으로 포커스', async () => {
		const { onpick } = setup();
		const cc = document.querySelector<HTMLElement>('[data-testid="context-chip"]')!;
		window.scrollTo(0, 600);
		await expect.poll(() => cc.getAttribute('data-show')).toBe('true');
		const btn = cc.querySelector<HTMLButtonElement>('button.chip')!;
		const panel = () => document.querySelector<HTMLElement>('[data-testid="context-chip-panel"]')!;
		const radios = () => [...panel().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
		btn.click();
		await expect.poll(() => btn.getAttribute('aria-expanded')).toBe('true');
		expect(radios().map((o) => o.textContent?.trim())).toEqual([
			'오늘 브리핑',
			'시세 동향',
			'주간'
		]);
		expect(radios()[0].getAttribute('aria-checked')).toBe('true');
		// 임시로 고르고 취소 → onpick 없음, 다시 열면 원래 값
		radios()[1].click();
		await expect.poll(() => radios()[1].getAttribute('aria-checked')).toBe('true');
		expect(onpick).not.toHaveBeenCalled();
		panel()
			.closest('[role="dialog"]')!
			.querySelector<HTMLButtonElement>('[aria-label="취소"]')!
			.click();
		await expect.poll(() => btn.getAttribute('aria-expanded')).toBe('false');
		expect(onpick).not.toHaveBeenCalled();
		btn.click();
		await expect.poll(() => btn.getAttribute('aria-expanded')).toBe('true');
		await expect.poll(() => radios()[0].getAttribute('aria-checked')).toBe('true');
		// 고르고 적용 → onpick 한 번
		radios()[1].click();
		panel()
			.closest('[role="dialog"]')!
			.querySelector<HTMLButtonElement>('[aria-label="적용"]')!
			.click();
		await expect.poll(() => onpick.mock.calls.length).toBe(1);
		await expect.poll(() => btn.getAttribute('aria-expanded')).toBe('false');
		// Esc = 취소, 포커스는 칩으로
		btn.focus();
		btn.click();
		await expect.poll(() => btn.getAttribute('aria-expanded')).toBe('true');
		await userEvent.keyboard('{Escape}');
		await expect.poll(() => btn.getAttribute('aria-expanded')).toBe('false');
		await expect.poll(() => document.activeElement).toBe(btn);
		expect(onpick).toHaveBeenCalledTimes(1);
	});
});
