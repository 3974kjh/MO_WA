/**
 * 재사용 ? 설명 오버레이: 카드 위 겹침(z-index·위치), 열기/닫기(X·바깥·Esc), 포커스·aria, 하나만 열림, 동작 줄이기.
 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync, tick } from 'svelte';
import Harness from '../../../../tests/ui/ExplainOverlayHarness.svelte';

const qs = () => [...document.querySelectorAll<HTMLButtonElement>('.explain-q')];
const panels = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const xBtn = () => document.querySelector<HTMLButtonElement>('.explain-x')!;
const outside = () => document.querySelector<HTMLElement>('[data-testid="outside"]')!;

async function openFirst() {
	qs()[0].click();
	flushSync();
	await tick();
}

/** 닫힘 애니메이션이 끝날 때까지(최대 1초) */
async function gone(n = 0) {
	for (let i = 0; i < 50 && panels().length > n; i++) await new Promise((r) => setTimeout(r, 20));
	return panels().length === n;
}

function key(k: string) {
	document.activeElement!.dispatchEvent(
		new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
	);
	flushSync();
}

beforeEach(async () => {
	await page.viewport(390, 844);
});
afterEach(() => {
	document.body.innerHTML = '';
});

describe('ExplainOverlay', () => {
	it('닫힌 상태: ? 버튼은 읽기 이름·aria-expanded=false를 갖고, 없는 id를 가리키는 aria-controls와 설명은 없다', () => {
		render(Harness);
		const [a, b] = qs();
		expect(a.getAttribute('aria-label')).toBe('첫 카드 설명 보기');
		expect(b.getAttribute('aria-label')).toBe('둘째 설명 설명 보기');
		expect(a.getAttribute('aria-expanded')).toBe('false');
		// 리뷰 Info: 닫힌 상태의 aria-controls는 문서에 없는 id를 가리키므로 두지 않는다
		expect(a.hasAttribute('aria-controls')).toBe(false);
		expect(b.hasAttribute('aria-controls')).toBe(false);
		expect(panels()).toHaveLength(0);
	});

	it('열린 카드의 z-index는 sticky 상단바(20)보다 낮고 다음 카드(auto)보다 높다(리뷰 L-1)', async () => {
		render(Harness);
		await openFirst();
		const host = qs()[0].closest<HTMLElement>('.explain-host')!;
		const z = Number(getComputedStyle(host).zIndex);
		expect(z).toBeGreaterThan(0);
		expect(z).toBeLessThan(20);
		expect(
			qs()[1].closest<HTMLElement>('.explain-host')!.style.zIndex ||
				getComputedStyle(qs()[1].closest<HTMLElement>('.explain-host')!).zIndex
		).toBe('auto');
	});

	it('열면: 비모달 대화상자가 카드 위에 겹치고(같은 위치, z-index) 닫기 버튼으로 포커스', async () => {
		render(Harness);
		await openFirst();
		const [p] = panels();
		expect(p.getAttribute('aria-modal')).toBe('false');
		expect(p.id).toBe(qs()[0].getAttribute('aria-controls'));
		const labelled = document.getElementById(p.getAttribute('aria-labelledby')!);
		expect(labelled?.textContent).toBe('첫 설명');
		expect(qs()[0].getAttribute('aria-expanded')).toBe('true');
		expect(document.activeElement).toBe(xBtn());

		await new Promise((r) => setTimeout(r, 350)); // 떠오름 애니메이션이 끝난 뒤 위치를 잰다
		const card = document
			.querySelector<HTMLElement>('[data-testid="card-a"]')!
			.getBoundingClientRect();
		const r = p.getBoundingClientRect();
		expect(Math.abs(r.top - card.top)).toBeLessThan(1);
		expect(Math.abs(r.left - card.left)).toBeLessThan(1);
		expect(Math.abs(r.width - card.width)).toBeLessThan(1);
		expect(getComputedStyle(p).position).toBe('absolute');
		// 설명이 카드보다 길면 아래 카드를 덮는다: 그 자리 맨 위 요소가 설명
		const below = document
			.querySelector<HTMLElement>('[data-testid="card-b"]')!
			.getBoundingClientRect();
		expect(r.bottom).toBeGreaterThan(below.top + 10);
		const top = document.elementFromPoint(below.left + 40, below.top + 10);
		expect(p.contains(top)).toBe(true);
	});

	it('X로 닫으면 ? 버튼으로 포커스가 돌아오고 설명이 사라진다', async () => {
		render(Harness);
		await openFirst();
		xBtn().click();
		flushSync();
		expect(document.activeElement).toBe(qs()[0]);
		expect(qs()[0].getAttribute('aria-expanded')).toBe('false');
		expect(await gone()).toBe(true);
	});

	it('Esc로 닫힌다(포커스 복귀)', async () => {
		render(Harness);
		await openFirst();
		key('Escape');
		expect(document.activeElement).toBe(qs()[0]);
		expect(await gone()).toBe(true);
	});

	it('바깥을 누르면 닫히고, 설명 안을 누르면 그대로다', async () => {
		render(Harness);
		await openFirst();
		const p = panels()[0];
		p.querySelector('p')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		flushSync();
		expect(qs()[0].getAttribute('aria-expanded')).toBe('true');
		outside().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		flushSync();
		expect(qs()[0].getAttribute('aria-expanded')).toBe('false');
		expect(await gone()).toBe(true);
	});

	it('? 버튼을 다시 누르면 닫히고, 다른 설명을 열면 먼저 연 설명은 닫힌다', async () => {
		render(Harness);
		await openFirst();
		qs()[0].click();
		flushSync();
		expect(await gone()).toBe(true);

		await openFirst();
		qs()[1].click();
		flushSync();
		await tick();
		expect(qs()[0].getAttribute('aria-expanded')).toBe('false');
		expect(qs()[1].getAttribute('aria-expanded')).toBe('true');
		expect(await gone(1)).toBe(true);
		expect(panels()[0].textContent).toContain('둘째 본문');
	});

	it('열릴 때 애니메이션이 있고(동작 줄이기 아님), 감싼 칸이 다음 칸보다 위로 올라온다', async () => {
		render(Harness);
		await openFirst();
		const p = panels()[0];
		expect(getComputedStyle(p).animationName).toMatch(/explain-in$/);
		const host = p.parentElement!;
		expect(getComputedStyle(host).zIndex).toBe('10'); // sticky 상단바(20)보다 아래(리뷰 L-1)
		xBtn().click();
		flushSync();
		expect(getComputedStyle(panels()[0]).animationName).toMatch(/explain-out$/);
		expect(await gone()).toBe(true);
		expect(getComputedStyle(host).zIndex).toBe('auto');
	});
});
