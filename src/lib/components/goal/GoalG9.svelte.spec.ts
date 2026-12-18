/** G9: 가중치 조정 레이어 + 기여도 막대(오름 빨강·내림 파랑, 360/390px, 44px 누름 칸) */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync, tick } from 'svelte';
import GoalPage from './GoalPage.svelte';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import type { SavedPlan, SavedPlanState } from '$lib/goal/savedPlan';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

const PID = '11111111-1111-4111-8111-111111111111';
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const plan = (over: Partial<SavedPlan> = {}): SavedPlan => ({
	id: PID,
	version: 3,
	updatedAt: '2026-12-18T01:00:00+00:00',
	lockedUntil: null,
	title: '가중치 계획',
	form: {
		...EMPTY_FORM,
		assetClass: 'domestic_stock',
		targetDate: '2036-12-31',
		targetValue: '500000000',
		start: '10000000',
		monthly: '1000000',
		expectedRatePct: '7',
		volatilityPct: '15'
	},
	rules: EMPTY_RULES,
	instruments: [],
	...over
});
const readyPlan = (p: SavedPlan): SavedPlanState => ({ status: 'ready', plan: p });

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
	await page.viewport(390, 844);
	fetchSpy = vi
		.spyOn(window, 'fetch')
		.mockResolvedValue(new Response(JSON.stringify({}), { status: 404 }));
});
afterEach(() => {
	fetchSpy.mockRestore();
	document.body.innerHTML = '';
});

describe('G9 가중치 조정 · 기여도 막대', () => {
	it('기본 상태: 모든 항목이 "미검증 · 기본 0", 데이터 없으면 "데이터 없음"이고 합계 0.00%p', async () => {
		render(GoalPage, {
			savedPlan: readyPlan(plan()),
			today: '2026-12-18',
			initialView: 'edit',
			initialOpenAdvanced: true
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-weights"]')).not.toBeNull()
		);
		expect(q('[data-testid="goal-weights"]').textContent).toContain('미검증 · 기본 0');
		expect(q('[data-testid="goal-weight-data-valuation"]').textContent).toBe('데이터 없음');
		expect(q('[data-testid="goal-contrib-total"]').textContent).toContain('0.00%p');
		expect(document.querySelector('[data-testid="goal-weights-reset"]')).toBeNull();
		// 검증 근거 보기 클릭 시에만 /data/weights/v1.json을 지연 요청한다
		expect(fetchSpy).not.toHaveBeenCalledWith('/data/weights/v1.json');
		q<HTMLButtonElement>('[data-testid="goal-weights-meta-btn"]').click();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/data/weights/v1.json'));
		expect(q('[data-testid="goal-weights-meta"]').textContent).toContain('Brier 개선 5% 이상');
	});

	it('사용자 조정 + 지표 입력: 양수는 빨강(up), 음수는 파랑(down), 합계 = 기여도 합, 초기화 복원', async () => {
		render(GoalPage, {
			initialView: 'edit',
			initialOpenAdvanced: true,
			savedPlan: readyPlan(plan()),
			today: '2026-12-18',
			factorInputs: {
				valuation: { signal: 0.5, display: 'PER 25' },
				fx: { signal: 1.0, display: '12개월 +15.0%' }
			}
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-val-conservative"]')).not.toBeNull()
		);
		// 밸류에이션 보수적(-1%p × 0.5 = -0.50%p, 파랑)
		q<HTMLButtonElement>('[data-testid="goal-val-conservative"]').click();
		flushSync();
		// 환율 +1.0%p(두 번 누름 → +1.00%p, 빨강)
		const incFx = q<HTMLButtonElement>('[data-testid="goal-weight-inc-fx"]');
		incFx.click();
		incFx.click();
		flushSync();
		await tick();

		expect(q('[data-testid="goal-weight-row-fx"]').textContent).toContain('사용자 조정');
		const valCell = q('[data-testid="goal-contrib-val-valuation"]');
		const fxCell = q('[data-testid="goal-contrib-val-fx"]');
		expect(valCell.textContent).toBe('−0.50%p');
		expect(fxCell.textContent).toBe('+1.00%p');
		expect(valCell.classList.contains('down')).toBe(true);
		expect(fxCell.classList.contains('up')).toBe(true);
		expect(getComputedStyle(fxCell).color).not.toBe(getComputedStyle(valCell).color);
		// 합계: -0.50 + 1.00 = +0.50%p
		expect(q('[data-testid="goal-contrib-total"]').textContent).toContain('+0.50%p');

		// 기본값으로 초기화
		q<HTMLButtonElement>('[data-testid="goal-weights-reset"]').click();
		flushSync();
		expect(q('[data-testid="goal-contrib-total"]').textContent).toContain('0.00%p');
		expect(document.querySelector('[data-testid="goal-weights-reset"]')).toBeNull();
	});

	for (const w of [360, 390])
		it(w + 'px: 가로 넘침 없음, 모든 조작 버튼 44×44px 이상', async () => {
			await page.viewport(w, 800);
			render(GoalPage, {
				initialView: 'edit',
				initialOpenAdvanced: true,
				savedPlan: readyPlan(
					plan({
						weights: { valuationMode: 'conservative', overrides: { fx: { retPp: 1 } } }
					})
				),
				today: '2026-12-18',
				factorInputs: { fx: { signal: 0.5, display: '12개월 +7.5%' } }
			});
			await vi.waitFor(() =>
				expect(document.querySelector('[data-testid="goal-weights"]')).not.toBeNull()
			);
			flushSync();
			await tick();
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(w);
			const btns = qa('[data-testid="goal-weights"] button');
			expect(btns.length).toBeGreaterThanOrEqual(18);
			for (const b of btns) {
				const r = b.getBoundingClientRect();
				expect(r.height).toBeGreaterThanOrEqual(44);
				expect(r.width).toBeGreaterThanOrEqual(44);
				expect(r.right).toBeLessThanOrEqual(w);
			}
		});
});
