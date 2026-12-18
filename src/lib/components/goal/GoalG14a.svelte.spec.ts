import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import GoalPage from './GoalPage.svelte';

afterEach(() => {
	document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('G14a: 기본값 · 프리셋 · 종목 검색 · 하단 공백 스크롤 수정', () => {
	it('useDefaults=true 미저장 진입 시 기본 추천 초안이 채워지고, 비우기 클릭 시 입력 필요로 돌아간다', async () => {
		await page.viewport(390, 844);
		render(GoalPage, {
			today: '2026-12-18',
			savedPlan: { status: 'none' },
			useDefaults: true,
			initialView: 'new',
			initialOpenAdvanced: true
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-advanced-inner"]')).not.toBeNull()
		);

		expect(document.querySelector('[data-testid="goal-default-badge"]')).not.toBeNull();
		await vi.waitFor(() => {
			const req = document.querySelector('[data-testid="goal-kpi-required"]')?.textContent ?? '';
			expect(req).toMatch(/연 \d/);
		});

		await page.getByTestId('goal-preset-50m-3y').click();
		const targetInput = document.querySelector<HTMLInputElement>('#gf-targetValue')!;
		expect(targetInput.value).toBe('50000000');

		await page.getByTestId('goal-clear-btn').click();
		await vi.waitFor(() => {
			const req = document.querySelector('[data-testid="goal-kpi-required"]')?.textContent ?? '';
			expect(req).toContain('—');
		});
	});

	it('비보유 종목을 검색·추가하거나 티커 코드로 직접 추가할 수 있고 지수 대체 안내가 표시된다', async () => {
		await page.viewport(390, 844);
		vi.spyOn(window, 'fetch').mockResolvedValue(
			new Response(
				JSON.stringify({
					items: [
						{
							id: 'ext:US:NVDA',
							name: 'NVIDIA Corp',
							ticker: 'NVDA',
							currency: 'USD',
							market: 'NASDAQ',
							source: 'yahoo'
						}
					],
					degraded: false
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			)
		);

		render(GoalPage, {
			today: '2026-12-18',
			savedPlan: { status: 'none' },
			useDefaults: true,
			initialView: 'new',
			initialOpenAdvanced: true
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="ticker-search-input"]')).not.toBeNull()
		);
		await page.getByTestId('ticker-search-input').fill('NVDA');
		await page.getByTestId('ticker-search-btn').click();

		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="ticker-result-NVDA"]')).not.toBeNull()
		);
		await page.getByTestId('ticker-result-NVDA').click();

		const select = document.querySelector<HTMLSelectElement>('#gf-holding')!;
		expect(select.value).toBe('ext:US:NVDA');
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="ticker-proxy-note"]')?.textContent).toContain(
				'지수 대체'
			)
		);
	});

	it('모바일 390/360px에서 <details>가 display:block이고 접힌 섹션·목록 하단에 과도한 빈 여백 스크롤이 없다', async () => {
		for (const width of [360, 390]) {
			await page.viewport(width, 844);
			const { unmount } = render(GoalPage, {
				initialView: 'new',
				initialOpenAdvanced: true,
				today: '2026-12-18',
				savedPlan: { status: 'none' },
				useDefaults: true
			});

			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width + 1);

			await vi.waitFor(() =>
				expect(document.querySelectorAll('details.group').length).toBeGreaterThanOrEqual(3)
			);
			const groups = [...document.querySelectorAll<HTMLDetailsElement>('details.group')];
			for (const g of groups) {
				expect(getComputedStyle(g).display).toBe('block');
				if (!g.open) {
					expect(g.getBoundingClientRect().height).toBeLessThan(80);
				}
			}

			// Form scrollHeight must match its rendered content (no trailing phantom blank space)
			const form = document.querySelector<HTMLElement>('[data-testid="goal-form"]')!;
			const lastChild = form.lastElementChild as HTMLElement;
			const formBottom = form.getBoundingClientRect().bottom;
			const lastBottom = lastChild.getBoundingClientRect().bottom;
			expect(formBottom - lastBottom).toBeLessThanOrEqual(24);

			// All G14a quickbar & search buttons >= 44x44
			for (const btn of form.querySelectorAll<HTMLButtonElement>(
				'[data-testid="goal-quickbar"] button, [data-testid="ticker-search"] button'
			)) {
				const r = btn.getBoundingClientRect();
				expect(r.width).toBeGreaterThanOrEqual(44);
				expect(r.height).toBeGreaterThanOrEqual(44);
			}
			unmount();
		}
	});
});
