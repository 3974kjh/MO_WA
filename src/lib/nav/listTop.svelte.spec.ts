/**
 * B16(t571): 쪽 이동 뒤 목록 시작으로 — 창 스크롤(모바일 390×844)·안쪽 스크롤 상자 각각, 이미 보이면 그대로, reduced-motion 즉시.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { hiddenAbove, revealListTop, searchOf } from './listTop';

async function reduce(on: boolean) {
	await cdp().send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }]
	});
}

let host: HTMLDivElement;
beforeEach(() => {
	host = document.createElement('div');
	document.body.append(host);
	document.documentElement.style.scrollPaddingTop = '68px';
});
afterEach(async () => {
	host.remove();
	document.documentElement.style.scrollPaddingTop = '';
	window.scrollTo({ top: 0, behavior: 'instant' });
	await reduce(false);
});

function windowList() {
	host.innerHTML =
		'<div style="height:600px">머리·필터</div><div id="l" tabindex="-1" style="height:3000px">목록</div><div style="height:400px"></div>';
	return host.querySelector<HTMLElement>('#l')!;
}

describe('hiddenAbove', () => {
	it('가려진 만큼만, 1px 이하 오차는 0', () => {
		expect(hiddenAbove(-500, 0, 68)).toBe(568);
		expect(hiddenAbove(68, 0, 68)).toBe(0);
		expect(hiddenAbove(67.5, 0, 68)).toBe(0);
		expect(hiddenAbove(300, 0, 68)).toBe(0);
		expect(hiddenAbove(100, 120, 0)).toBe(20);
	});
	it('searchOf는 한글 쿼리도 이동 뒤 url.search와 같은 꼴', () => {
		expect(searchOf('/journal?q=삼성&page=2')).toBe(
			new URL('http://x/journal?q=삼성&page=2').search
		);
	});
});

describe('revealListTop — 창 스크롤(모바일 390×844)', () => {
	beforeEach(async () => {
		await page.viewport(390, 844);
	});
	it('reduced-motion: 목록 시작이 상단바(68px) 아래로 즉시, 포커스는 목록', async () => {
		await reduce(true);
		const l = windowList();
		window.scrollTo({ top: 2500, behavior: 'instant' });
		expect(revealListTop(l)).toBe(true);
		expect(window.scrollY).toBe(600 - 68);
		expect(Math.round(l.getBoundingClientRect().top)).toBe(68);
		expect(document.activeElement).toBe(l);
	});
	it('기본: smooth로 같은 자리에 도착', async () => {
		await reduce(false);
		const l = windowList();
		window.scrollTo({ top: 2500, behavior: 'instant' });
		expect(revealListTop(l)).toBe(true);
		expect(window.scrollY).toBe(2500); // 즉시 뛰지 않는다(smooth는 다음 프레임부터)
		await expect.poll(() => window.scrollY, { timeout: 3000 }).toBe(532);
	});
	it('목록 시작이 이미 보이면 움직이지 않는다(포커스만)', async () => {
		await reduce(true);
		const l = windowList();
		window.scrollTo({ top: 300, behavior: 'instant' });
		expect(revealListTop(l)).toBe(false);
		expect(window.scrollY).toBe(300);
		expect(document.activeElement).toBe(l);
	});
});

describe('revealListTop — 안쪽 스크롤 상자', () => {
	it('창이 아니라 넘치는 상자를 되돌린다(상자의 scroll-padding-top 반영)', async () => {
		await page.viewport(390, 844);
		await reduce(true);
		host.innerHTML =
			'<div style="height:200px"></div><div id="b" style="height:500px;overflow-y:auto;scroll-padding-top:12px"><div style="height:240px">머리</div><div id="l" tabindex="-1" style="height:2000px">목록</div></div>';
		const b = host.querySelector<HTMLElement>('#b')!;
		const l = host.querySelector<HTMLElement>('#l')!;
		window.scrollTo({ top: 0, behavior: 'instant' });
		b.scrollTop = 1500;
		expect(revealListTop(l)).toBe(true);
		expect(b.scrollTop).toBe(240 - 12);
		expect(window.scrollY).toBe(0);
		expect(document.activeElement).toBe(l);
		expect(revealListTop(l)).toBe(false);
	});
});
