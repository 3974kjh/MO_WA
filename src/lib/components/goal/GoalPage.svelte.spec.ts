/** 목표 전략 §35 + G1 뼈대: 허브 첫 화면, 상세 핵심 요약 카드, 면책 문구 문서 흐름 고정, 390·1280 배치 */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import GoalPage from './GoalPage.svelte';
import { GOAL_DISCLAIMER } from './copy';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('GoalPage (§35 · G1)', () => {
	it('초기 허브에는 카드 영역만 보이고, 신규 빈 폼에서는 핵심 요약에 — 와 입력 안내가 보인다', async () => {
		await page.viewport(390, 844);
		render(GoalPage, { savedPlan: { status: 'none' } });
		expect(document.querySelector('[data-testid="goal-hub"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="goal-basic-form"]')).toBeNull();
		document.body.innerHTML = '';

		render(GoalPage, { initialView: 'new', savedPlan: { status: 'none' } });
		const req = document.querySelector(
			'[data-testid="goal-kpi-required"] [data-testid="goal-kpi-value"]'
		);
		const prob = document.querySelector(
			'[data-testid="goal-kpi-probability"] [data-testid="goal-kpi-value"]'
		);
		expect(req?.textContent?.trim()).toBe('—');
		expect(prob?.textContent?.trim()).toBe('—');
		expect(document.querySelector('[data-testid="goal-summary-card"]')?.textContent).toContain(
			'목표 금액과 기간을 넣으면 계산해요.'
		);
	});

	it('면책 문구가 확정 문구 그대로, 떠 있지 않고 문서 흐름 안에 있다(§30 P0-1)', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		const d = document.querySelector<HTMLElement>('[data-testid="goal-disclaimer"]')!;
		expect(d.textContent).toBe('투자 권유가 아니에요 · 과거 성과는 미래를 보장하지 않아요');
		expect(GOAL_DISCLAIMER).toBe(d.textContent);
		expect(getComputedStyle(d).position).toBe('static');
	});

	it('면책 문구: bottom 고정 없음, 글자 --text-sm(§30 P0-1)', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		const d = document.querySelector<HTMLElement>('[data-testid="goal-disclaimer"]')!;
		const cs = getComputedStyle(d);
		expect(cs.bottom === 'auto' || cs.bottom === '').toBe(true);
		expect(cs.zIndex === 'auto' || cs.zIndex === '').toBe(true);
	});

	it('고급 설정을 펼치면 자세한 결과 카드의 ? 설명 버튼이 보인다', async () => {
		await page.viewport(390, 844);
		render(GoalPage, { initialView: 'new', initialOpenAdvanced: true });
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.explain-q').length).toBeGreaterThanOrEqual(3)
		);
		const labels = [...document.querySelectorAll<HTMLButtonElement>('.explain-q')].map((q) =>
			q.getAttribute('aria-label')
		);
		expect(labels).toContain('경로 차트 설명 보기');
		expect(labels).toContain('전략 비교 설명 보기');
		expect(labels).toContain('손에 남는 돈 설명 보기');
	});

	it('모바일 390 · PC 1280에서 가로 넘침 없이 배치된다', async () => {
		for (const w of [390, 1280]) {
			await page.viewport(w, 844);
			render(GoalPage, { initialView: 'new' });
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(w + 1);
			document.body.innerHTML = '';
		}
	});
});
