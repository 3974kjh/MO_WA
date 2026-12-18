import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import TaxAccountCompare from './TaxAccountCompare.svelte';

describe('G13 TaxAccountCompare', () => {
	it('empty form shows 입력 필요 with no numbers', async () => {
		const { container } = render(TaxAccountCompare, {
			ready: false,
			start: null,
			monthly: null,
			months: null,
			assetClass: 'overseas_stock',
			waterfall: null,
			fanMedianEnd: null,
			riskyAssetRatio: 1
		});
		const text = container.textContent ?? '';
		expect(text).toContain('입력 필요');
		expect(text).not.toMatch(/\d\s*%|\d\s*원|\d+~\d+/);
	});

	it('requires explicit confirmation for ISA/pension variables and shows savings & IRP 70% warning once confirmed', async () => {
		const { container } = render(TaxAccountCompare, {
			ready: true,
			start: 0,
			monthly: 500_000,
			months: 60,
			assetClass: 'overseas_stock',
			waterfall: null,
			fanMedianEnd: 50_000_000,
			riskyAssetRatio: 1
		});

		// Initially ISA/pension show 확인 필요 (no fabricated numbers)
		expect(container.querySelector('[data-testid="tax-need-isa"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="tax-need-pension_savings"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="tax-need-irp"]')).not.toBeNull();
		// IRP 70% risky-asset warning is shown immediately
		expect(container.querySelector('[data-testid="tax-warn-irp"]')?.textContent).toContain('70%');

		// User confirms ISA 일반형 + 16.5% credit + 5.5% receipt rate
		await page.getByTestId('isa-type-general').click();
		await page.getByTestId('pension-credit-165').click();
		await page.getByTestId('pension-receipt-55').click();

		expect(container.querySelector('[data-testid="tax-need-isa"]')).toBeNull();
		expect(container.querySelector('[data-testid="tax-delta-isa"]')?.textContent).toContain('+');
		expect(
			container.querySelector('[data-testid="tax-delta-pension_savings"]')?.textContent
		).toContain('+');
		expect(container.querySelector('[data-testid="tax-delta-irp"]')?.textContent).toContain('+');
	});

	it('has no horizontal overflow and >=44x44px tap targets on 360px and 390px viewports', async () => {
		for (const width of [360, 390]) {
			await page.viewport(width, 800);
			const { container, unmount } = render(TaxAccountCompare, {
				ready: true,
				start: 0,
				monthly: 2_500_000,
				months: 60,
				assetClass: 'overseas_stock',
				waterfall: null,
				fanMedianEnd: 200_000_000,
				riskyAssetRatio: 1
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
