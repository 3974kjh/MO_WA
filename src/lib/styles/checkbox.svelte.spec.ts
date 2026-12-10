/** B16(t574): 모든 체크박스 한 규칙 — 미체크 테두리·체크 채움·표시 색, 포커스, 중간 상태, reduced-motion. 두 테마 스크린샷은 evidence로. */
import '../../app.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cdp, page } from 'vitest/browser';

let host: HTMLDivElement | null = null;
afterEach(() => {
	host?.remove();
	host = null;
	document.documentElement.removeAttribute('data-theme');
});
const rgb = (hex: string) => {
	const n = parseInt(hex.slice(1), 16);
	return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};
function mount(theme: 'light' | 'dark') {
	document.documentElement.setAttribute('data-theme', theme);
	host = document.createElement('div');
	host.style.cssText =
		'padding:16px;background:var(--color-surface);color:var(--color-text);width:360px';
	host.innerHTML = `
		<label><input type="checkbox" id="off" /> 미체크</label>
		<label><input type="checkbox" id="on" checked /> 체크</label>
		<label><input type="checkbox" id="mid" /> 중간</label>
		<label><input class="checkbox" type="checkbox" id="sk" checked /> .checkbox 체크</label>
		<label><input type="checkbox" id="dis" disabled checked /> 비활성</label>
		<label><input type="checkbox" id="foc" /> 포커스</label>`;
	document.body.append(host);
	(host.querySelector('#mid') as HTMLInputElement).indeterminate = true;
	return (id: string) => host!.querySelector<HTMLInputElement>(`#${id}`)!;
}
const TOK = {
	light: { surface: '#FFFFFF', line: '#858EA0', accent: '#0B6E67', on: '#FFFFFF' },
	dark: { surface: '#161A23', line: '#6A7488', accent: '#4FC4B8', on: '#04201D' }
} as const;

describe('체크박스(B16)', () => {
	for (const theme of ['light', 'dark'] as const) {
		it(`${theme}: 미체크 = 면 + line-strong, 체크·중간 = accent + on-accent 표시`, async () => {
			const t = TOK[theme];
			const el = mount(theme);
			const cs = (id: string, pseudo?: string) => getComputedStyle(el(id), pseudo);
			expect(cs('off').appearance).toBe('none');
			expect(cs('off').backgroundColor).toBe(rgb(t.surface));
			expect(cs('off').borderTopColor).toBe(rgb(t.line));
			for (const id of ['on', 'mid', 'sk']) {
				expect(cs(id).backgroundColor, id).toBe(rgb(t.accent));
				expect(cs(id).borderTopColor, id).toBe(rgb(t.accent));
				expect(cs(id, '::before').backgroundColor, id).toBe(rgb(t.on));
			}
			expect(cs('off', '::before').transform).toBe('matrix(0, 0, 0, 0, 0, 0)');
			expect(cs('dis').opacity).toBe('0.45');
			const label = el('off').closest('label')!;
			expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
			el('foc').focus({ focusVisible: true } as FocusOptions);
			await page.screenshot({
				path: `/workspace/mowa-b16/evidence/checkbox-${theme}.png`,
				element: host!
			});
		});
	}
	it('라벨을 눌러도 바뀌고, reduced-motion이면 전환 없음', async () => {
		const el = mount('light');
		el('off').closest('label')!.click();
		expect(el('off').checked).toBe(true);
		expect(getComputedStyle(el('off')).transitionDuration).not.toBe('0s');
		await cdp().send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		expect(parseFloat(getComputedStyle(el('off')).transitionDuration)).toBeLessThan(0.001);
		await cdp().send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
		});
	});
});
