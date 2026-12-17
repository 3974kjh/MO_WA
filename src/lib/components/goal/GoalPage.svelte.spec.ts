/** 목표 전략 G1 뼈대: KPI 3칸은 '데이터 준비 중'(숫자 없음), 카드마다 ? 설명, 면책 문구 고정, 390·1280 배치 */
import '../../../app.css';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync, tick } from 'svelte';
import GoalPage from './GoalPage.svelte';
import { GOAL_DISCLAIMER } from './copy';

afterEach(() => {
	document.body.innerHTML = '';
});

const kpis = () =>
	[...document.querySelectorAll<HTMLElement>('[data-testid^="goal-kpi-"]')].filter(
		(n) => n.dataset.testid !== 'goal-kpi-value'
	);

describe('GoalPage (G1)', () => {
	it('KPI 3칸(필요 연수익률·달성 확률·하위 5% 경로): 빈 폼에서는 숫자 없이 이유만 보인다', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		const ks = kpis();
		expect(ks.map((k) => k.dataset.testid)).toEqual([
			'goal-kpi-required',
			'goal-kpi-probability',
			'goal-kpi-worst'
		]);
		const vals = ks.map((k) =>
			k.querySelector('[data-testid="goal-kpi-value"]')?.textContent?.trim()
		);
		expect(vals).toEqual(['입력 필요', '과거 데이터 준비 중', '입력 필요']);
		// 환율 0% 선택 버튼은 사용자가 직접 고르는 선택지라 숫자 검사에서 뺀다(별도 테스트)
		const pageEl = document
			.querySelector('[data-testid="goal-page"]')!
			.cloneNode(true) as HTMLElement;
		pageEl.querySelector('[data-testid="goal-fx-pick"]')?.remove();
		// KPI 이름 '하위 5% 경로'의 5%는 분위 이름이지 근거 없는 수치가 아니다
		const main = (pageEl.textContent ?? '').replaceAll('하위 5% 경로', '하위 경로');
		// 근거 없는 숫자(%, 원, 예시 범위)를 넣지 않는다
		expect(main).not.toMatch(/\d\s*%|\d\s*원|\d+~\d+/);
	});

	it('면책 문구가 확정 문구 그대로, 화면 아래에 붙어 있다(sticky)', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		const d = document.querySelector<HTMLElement>('[data-testid="goal-disclaimer"]')!;
		expect(d.textContent).toBe('투자 권유가 아니에요 · 과거 성과는 미래를 보장하지 않아요');
		expect(GOAL_DISCLAIMER).toBe(d.textContent);
		expect(getComputedStyle(d).position).toBe('sticky');
	});

	it('모바일: 면책 문구 아래 간격 = 하단 탭 높이 52 + 윗선 1 + 안전영역(최소 8) + 8 (탭 윗선과 8px)', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		const d = document.querySelector<HTMLElement>('[data-testid="goal-disclaimer"]')!;
		const inset =
			parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--inset-b')) || 8;
		expect(parseFloat(getComputedStyle(d).bottom)).toBeCloseTo(52 + 1 + inset + 8, 0);
	});

	it('카드마다 ? 설명(6개), 달성 확률 설명은 확률이 보장이 아님을 말한다', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		const qs = [...document.querySelectorAll<HTMLButtonElement>('.explain-q')];
		expect(qs.map((q) => q.getAttribute('aria-label'))).toEqual([
			'필요 연수익률 설명 보기',
			'달성 확률 설명 보기',
			'하위 5% 경로 설명 보기',
			'경로 차트 설명 보기',
			'전략 비교 설명 보기',
			'손에 남는 돈 설명 보기'
		]);
		qs[1].click();
		flushSync();
		await tick();
		const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
		expect(dlg.textContent).toContain('달성 확률이 뭐예요?');
		expect(dlg.textContent).toContain('보장이 아니에요');
	});

	it('모바일 390: KPI 한 줄씩 / PC 1280: KPI 세 칸 한 줄', async () => {
		await page.viewport(390, 844);
		render(GoalPage);
		let tops = kpis().map((k) => Math.round(k.getBoundingClientRect().top));
		expect(new Set(tops).size).toBe(3);
		for (const k of kpis()) expect(k.getBoundingClientRect().right).toBeLessThanOrEqual(390);
		document.body.innerHTML = '';

		await page.viewport(1280, 800);
		render(GoalPage);
		tops = kpis().map((k) => Math.round(k.getBoundingClientRect().top));
		expect(new Set(tops).size).toBe(1);
	});
});
