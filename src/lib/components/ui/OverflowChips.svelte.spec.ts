/**
 * §29 OverflowChips · TagRow — 실제 브라우저에서 폭을 재서: 보이는 칩 수·'+N' = 숨은 칩 수·고른 칩 승격·
 * 시트(<640)/팝오버(≥640) 선택·칩 글자가 줄바꿈되지 않음.
 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync } from 'svelte';
import { resetOpenSheets } from './sheetStack';
import Harness from '../../../../tests/ui/OverflowChipsHarness.svelte';

const root = () => document.querySelector<HTMLElement>('.oc')!;
const row = () => document.querySelector<HTMLElement>('.oc-row')!;
const chips = () => [...row().querySelectorAll<HTMLButtonElement>('button.chip')];
const shown = () => chips().filter((c) => !c.hasAttribute('data-off'));
const hiddenChips = () => chips().filter((c) => c.hasAttribute('data-off'));
const more = () => row().querySelector<HTMLButtonElement>('[data-oc-more]')!;
const moreShown = () => !more().hasAttribute('data-off');
const ready = () => root().hasAttribute('data-ready');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

beforeEach(async () => {
	await page.viewport(1280, 800);
});
afterEach(async () => {
	document.body.style.overflow = '';
	resetOpenSheets();
	await page.viewport(1280, 800);
});

describe('OverflowChips 줄', () => {
	it('넘치면 들어가는 칩만 보이고 더보기 +N 의 N 은 숨은 칩 수와 같다', async () => {
		render(Harness, { width: 360 });
		await expect.poll(ready).toBe(true);
		expect(shown().length).toBeGreaterThan(1);
		expect(hiddenChips().length).toBeGreaterThan(0);
		expect(moreShown()).toBe(true);
		const n = hiddenChips().length;
		expect(text(more())).toBe(`+${n}`);
		expect(more().getAttribute('aria-label')).toBe(`필터 더보기, ${n}개 더 있음`);
		expect(more().getAttribute('aria-haspopup')).toBe('dialog');
		expect(more().getAttribute('aria-expanded')).toBe('false');
		// 줄 안에 다 들어간다(옆으로 넘치지 않음)
		const r = row().getBoundingClientRect();
		for (const c of [...shown(), more()]) {
			expect(c.getBoundingClientRect().right).toBeLessThanOrEqual(r.right + 0.5);
		}
	});

	it('전부 들어가는 폭에서는 더보기 버튼이 없다', async () => {
		render(Harness, { width: 1200 });
		await expect.poll(ready).toBe(true);
		expect(hiddenChips().length).toBe(0);
		expect(moreShown()).toBe(false);
	});

	it('칩 글자는 줄바꿈하지 않는다(한 줄) — 320 폭에서도', async () => {
		render(Harness, { width: 280 });
		await expect.poll(ready).toBe(true);
		for (const c of shown()) {
			const lbl = c.querySelector('.lbl')!;
			expect(lbl.getClientRects().length).toBe(1);
			expect(c.getBoundingClientRect().height).toBeLessThanOrEqual(40.5);
		}
	});

	it('고른 칩이 숨게 되는 폭에서도 고른 칩이 줄에 보인다(더보기 바로 앞, aria-pressed)', async () => {
		render(Harness, { width: 300, initial: 'FOMC' });
		await expect.poll(ready).toBe(true);
		const sel = chips().find((c) => text(c) === 'FOMC')!;
		expect(sel.hasAttribute('data-off')).toBe(false);
		expect(sel.getAttribute('aria-pressed')).toBe('true');
		const order = shown().sort((a, b) => Number(a.style.order) - Number(b.style.order));
		expect(order[order.length - 1]).toBe(sel); // 맨 끝 = 더보기 바로 앞
		expect(text(more())).toBe(`+${hiddenChips().length}`);
	});
});

describe('더보기: 시트(<640) · 팝오버(≥640)', () => {
	it('≥640: 팝오버가 열리고 숨은 칩만 보인다. 고르면 적용 + 닫힘 + 포커스가 더보기로', async () => {
		render(Harness, { width: 360 });
		await expect.poll(ready).toBe(true);
		const hidden = hiddenChips().map(text);
		more().click();
		flushSync();
		await expect.poll(() => dialog()?.classList.contains('open')).toBe(true);
		const d = dialog()!;
		expect(d.getAttribute('aria-modal')).toBeNull(); // 팝오버(비모달)
		expect(more().getAttribute('aria-expanded')).toBe('true');
		// aria-controls 가 실제 패널을 가리킨다(§29-R1)
		expect(document.getElementById(more().getAttribute('aria-controls')!)).toBe(d);
		const inPop = [...d.querySelectorAll('button.chip')].map(text);
		expect(inPop).toEqual(hidden);
		(d.querySelector('button.chip') as HTMLButtonElement).click();
		flushSync();
		expect(document.querySelector('[data-testid="picked"]')!.textContent).toBe(hidden[0]);
		await expect.poll(() => !dialog()?.classList.contains('open')).toBe(true);
		await expect.poll(() => document.activeElement === more() || !moreShown()).toBe(true);
	});

	it('Esc 로 닫히고, 바깥을 누르면 닫힌다', async () => {
		render(Harness, { width: 360 });
		await expect.poll(ready).toBe(true);
		more().click();
		await expect.poll(() => dialog()?.classList.contains('open')).toBe(true);
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await expect.poll(() => !dialog()?.classList.contains('open')).toBe(true);
		more().click();
		await expect.poll(() => dialog()?.classList.contains('open')).toBe(true);
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.poll(() => !dialog()?.classList.contains('open')).toBe(true);
	});

	it('<640: 바닥 시트(모달)가 열리고 X 버튼이 없다. 초기화는 기본값이 아닐 때만', async () => {
		await page.viewport(414, 896);
		render(Harness, { width: 360, initial: '수급표' });
		await expect.poll(ready).toBe(true);
		more().click();
		await expect.poll(() => dialog()?.classList.contains('open')).toBe(true);
		const d = dialog()!;
		expect(d.getAttribute('aria-modal')).toBe('true');
		// aria-controls 가 시트 안 패널 내용을 가리킨다(§29-R1: 전에는 없는 id를 가리킴)
		const ctl = document.getElementById(more().getAttribute('aria-controls')!);
		expect(ctl).not.toBeNull();
		expect(d.contains(ctl)).toBe(true);
		expect(d.querySelector('h2')!.textContent).toBe('태그 필터');
		expect(getComputedStyle(d.querySelector('.close')!).display).toBe('none'); // §22: 손잡이가 닫기
		const reset = [...d.querySelectorAll('button')].find((b) => text(b) === '필터 초기화');
		expect(reset).toBeTruthy(); // value ≠ 기본값
		reset!.click();
		flushSync();
		expect(document.querySelector('[data-testid="value"]')!.textContent).toBe('');
	});

	it('기본값(전체)일 때는 초기화 버튼이 없다', async () => {
		await page.viewport(414, 896);
		render(Harness, { width: 360 });
		await expect.poll(ready).toBe(true);
		more().click();
		await expect.poll(() => dialog()?.classList.contains('open')).toBe(true);
		expect([...dialog()!.querySelectorAll('button')].some((b) => text(b) === '필터 초기화')).toBe(
			false
		);
	});
});

describe('TagRow', () => {
	const tags = ['daily_brief', '수급표', 'weekly_report', 'R-FMT-14', '증안펀드', '48주차'];

	it('한 줄(높이 26)에 들어가는 태그만 + 숨은 수만큼 +N, 누를 수 없는 표시', async () => {
		render(Harness, { width: 220, tags });
		const tr = () => document.querySelector<HTMLElement>('.tr')!;
		await expect.poll(() => tr().hasAttribute('data-ready')).toBe(true);
		expect(tr().getBoundingClientRect().height).toBe(26);
		const all = [...tr().querySelectorAll<HTMLElement>('.tag')];
		const off = all.filter((t) => t.hasAttribute('data-off'));
		const n = off.length;
		expect(n).toBeGreaterThan(0);
		const m = tr().querySelector<HTMLElement>('[data-oc-more]')!;
		expect(m.hasAttribute('data-off')).toBe(false);
		expect(text(m)).toBe(`+${n}`);
		expect(m.getAttribute('role')).toBe('img');
		expect(m.getAttribute('aria-label')).toBe(`외 ${n}개 태그: ${off.map(text).join(', ')}`);
		expect(m.tagName).toBe('SPAN'); // 버튼이 아님
		const r = tr().getBoundingClientRect();
		for (const t of [...all.filter((t) => !t.hasAttribute('data-off')), m]) {
			expect(t.getBoundingClientRect().right).toBeLessThanOrEqual(r.right + 0.5);
		}
	});

	it('다 들어가면 +N 이 없다', async () => {
		render(Harness, { width: 900, tags });
		const tr = () => document.querySelector<HTMLElement>('.tr')!;
		await expect.poll(() => tr().hasAttribute('data-ready')).toBe(true);
		expect(tr().querySelector('[data-oc-more]')!.hasAttribute('data-off')).toBe(true);
		expect(tr().querySelectorAll('.tag[data-off]').length).toBe(0);
	});

	it('한 태그가 줄보다 길어도 말줄임으로 한 줄', async () => {
		render(Harness, { width: 120, tags: ['아주아주아주아주아주아주아주아주긴태그이름입니다'] });
		const tr = () => document.querySelector<HTMLElement>('.tr')!;
		await expect.poll(() => tr().hasAttribute('data-ready')).toBe(true);
		const t = tr().querySelector<HTMLElement>('.tag')!;
		expect(t.hasAttribute('data-off')).toBe(false);
		expect(t.getBoundingClientRect().width).toBeLessThanOrEqual(120.5);
		expect(t.getBoundingClientRect().height).toBeLessThanOrEqual(26.5);
		expect(t.getAttribute('title')).toContain('아주아주');
	});
});
