import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import GlidePathCard from './GlidePathCard.svelte';
import {
	EMPTY_PROTECTION_CONFIG,
	resolveProtection,
	type ProtectionConfig
} from '$lib/goal/glidePath';

describe('G12 GlidePathCard', () => {
	it('empty form shows 입력 필요 with no numbers', async () => {
		const { container } = render(GlidePathCard, {
			ready: false,
			config: EMPTY_PROTECTION_CONFIG,
			summary: { active: false, schedule: [], missing: [], earlyTriggerShare: null },
			probabilityText: '—',
			worstText: '—',
			onchange: () => {}
		});
		const text = container.textContent ?? '';
		expect(text).toContain('입력 필요');
		expect(text).not.toMatch(/\d\s*%|\d\s*원|\d+~\d+/);
	});

	it('toggles linear and step modes, shows missing notice for blank inputs, and renders 100%-sum schedule', async () => {
		let current: ProtectionConfig = EMPTY_PROTECTION_CONFIG;
		const { rerender, container } = render(GlidePathCard, {
			ready: true,
			config: current,
			summary: { active: false, schedule: [], missing: [], earlyTriggerShare: null },
			probabilityText: '68%',
			worstText: '−28%',
			onchange: (next: ProtectionConfig) => {
				current = next;
			}
		});

		await page.getByTestId('glide-mode-linear').click();
		expect(current.glide.mode).toBe('linear');

		const blankPlan = resolveProtection({
			config: current,
			months: 60,
			targetNominal: 200_000_000
		});
		await rerender({
			ready: true,
			config: current,
			summary: {
				active: blankPlan.active !== null,
				schedule: blankPlan.schedule,
				missing: blankPlan.missing,
				earlyTriggerShare: null
			},
			probabilityText: '68%',
			worstText: '−28%',
			onchange: (next: ProtectionConfig) => {
				current = next;
			}
		});
		expect(container.querySelector('[data-testid="glide-missing"]')).not.toBeNull();

		const filled: ProtectionConfig = {
			glide: { mode: 'step', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3, steps: 4 },
			earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
		};
		const plan = resolveProtection({ config: filled, months: 60, targetNominal: 200_000_000 });
		await rerender({
			ready: true,
			config: filled,
			summary: {
				active: plan.active !== null,
				schedule: plan.schedule,
				missing: plan.missing,
				earlyTriggerShare: 0.425
			},
			probabilityText: '74%',
			worstText: '−18%',
			onchange: (next: ProtectionConfig) => {
				current = next;
			}
		});

		const sched = container.querySelector('[data-testid="glide-schedule"]');
		expect(sched).not.toBeNull();
		expect(sched?.textContent).toContain('주식 80% · 안전 20%');
		expect(sched?.textContent).toContain('주식 30% · 안전 70%');
		expect(container.querySelector('[data-testid="early-trigger-share"]')?.textContent).toContain(
			'42.5%'
		);
		expect(container.querySelector('[data-testid="glide-impact"]')?.textContent).toContain(
			'적용 후 최악 (하위 5%)'
		);
	});

	it('has no horizontal overflow and >=44x44px tap targets on 360px and 390px viewports', async () => {
		const filled: ProtectionConfig = {
			glide: { mode: 'linear', startStockPct: 80, endStockPct: 30, safeAnnualRatePct: 3 },
			earlyProfit: { enabled: true, triggerPct: 100, shiftPct: 50 }
		};
		const plan = resolveProtection({ config: filled, months: 60, targetNominal: 200_000_000 });
		for (const width of [360, 390]) {
			await page.viewport(width, 800);
			const { container, unmount } = render(GlidePathCard, {
				ready: true,
				config: filled,
				summary: {
					active: true,
					schedule: plan.schedule,
					missing: [],
					earlyTriggerShare: 0.35
				},
				probabilityText: '72%',
				worstText: '−19%',
				onchange: () => {}
			});
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width + 1);
			for (const btn of container.querySelectorAll('button')) {
				const rect = btn.getBoundingClientRect();
				expect(rect.width).toBeGreaterThanOrEqual(44);
				expect(rect.height).toBeGreaterThanOrEqual(44);
			}
			unmount();
		}
	});
});
