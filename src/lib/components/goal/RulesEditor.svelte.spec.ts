/** G5 N-1·N-2: 규칙 칸 오류는 aria-describedby로 칸과 이어지고, 좁은 폭(360·390)에서 구간 행이 넘치지 않으며 '빼기'는 터치 크기 */
import '../../../app.css';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { EMPTY_RULES } from '$lib/goal/rules';
import RulesEditor from './RulesEditor.svelte';

afterEach(() => {
	document.body.innerHTML = '';
});
const qs = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const tick = () => new Promise((r) => setTimeout(r, 50));
const holdings = [
	{ id: 'p1', name: '알파벳', ticker: 'GOOGL', currency: 'USD' as const, valueKrw: null }
];

describe('RulesEditor', () => {
	it('칸 오류와 구간 오류는 aria-describedby로 이어진다(오류 없으면 속성 없음)', async () => {
		render(RulesEditor, {
			rules: {
				...EMPTY_RULES,
				refPrice: '270',
				maxWeight: 'abc',
				tiers: [
					{ drop: '10', extra: '50' },
					{ drop: '20', extra: '' }
				]
			},
			aiIds: [],
			holdings,
			holdingId: 'p1',
			monthly: 1_000_000
		});
		await tick();
		const w = qs<HTMLInputElement>('#gr-maxWeight');
		expect(w.getAttribute('aria-invalid')).toBe('true');
		const wid = w.getAttribute('aria-describedby')!;
		expect(document.getElementById(wid)?.textContent?.length).toBeGreaterThan(0);
		expect(qs('#gr-refPrice').hasAttribute('aria-describedby')).toBe(false);
		expect(qs('#gr-drop-0').hasAttribute('aria-describedby')).toBe(false);
		for (const id of ['#gr-drop-1', '#gr-extra-1']) {
			const d = qs(id).getAttribute('aria-describedby')!;
			expect(document.getElementById(d)?.textContent).toContain('2구간');
		}
	});
	for (const width of [360, 390])
		it(width + 'px: 구간 행이 넘치지 않고 빼기는 44px 이상', async () => {
			await page.viewport(width, 800);
			render(RulesEditor, {
				rules: {
					...EMPTY_RULES,
					refPrice: '270',
					tiers: [
						{ drop: '10', extra: '50' },
						{ drop: '20', extra: '100' }
					]
				},
				aiIds: [],
				holdings,
				holdingId: 'p1',
				monthly: 1_000_000
			});
			await tick();
			const rows = document.querySelectorAll<HTMLElement>('[data-testid="goal-rule-tier"]');
			expect(rows.length).toBe(2);
			for (const row of rows) expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
			const btn = qs<HTMLButtonElement>('[aria-label="1구간 빼기"]');
			const r = btn.getBoundingClientRect();
			expect(r.width).toBeGreaterThanOrEqual(44);
			expect(r.height).toBeGreaterThanOrEqual(44);
		});
});
