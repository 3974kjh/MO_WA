/**
 * t508 흐름도: 값은 받은 그대로(계산·저장 없음), 넓은 칸은 가로·좁은 칸은 세로, 가로 넘침 없음.
 */
import '../../../app.css';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import CashFlow from './CashFlow.svelte';
import FlowSteps from './FlowSteps.svelte';

const cash = {
	income: 4_450_000,
	fixed: 1_428_000,
	variable: 1_110_000,
	saving: 1_500_000,
	left: 412_000
};

describe('CashFlow', () => {
	it('넓으면 수입 → 세 갈래 → 남는 돈이 한 줄(가로), 금액은 그대로', async () => {
		await page.viewport(1440, 900);
		const r = render(CashFlow, cash);
		(r.container as HTMLElement).style.width = '900px';
		const root = r.container.querySelector<HTMLElement>('[data-testid="cash-flow"]')!;
		expect(root.textContent).toContain('4,450,000');
		expect(root.textContent).toContain('412,000');
		const src = root.querySelector('.src')!.getBoundingClientRect();
		const end = root.querySelector('.end')!.getBoundingClientRect();
		expect(Math.abs(src.top - end.top)).toBeLessThan(2);
		expect(end.left).toBeGreaterThan(src.right);
		expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth + 1);
		r.unmount();
	});
	it('좁으면 세로, 남는 돈이 마이너스면 하락 색(파랑)과 −', async () => {
		await page.viewport(390, 844);
		const r = render(CashFlow, { ...cash, left: -12_000 });
		const root = r.container.querySelector<HTMLElement>('[data-testid="cash-flow"]')!;
		const src = root.querySelector('.src')!.getBoundingClientRect();
		const end = root.querySelector('.end')!.getBoundingClientRect();
		expect(end.top).toBeGreaterThan(src.bottom);
		const b = root.querySelector('.end b')!;
		expect(b.classList.contains('mw-down')).toBe(true);
		expect(b.textContent).toContain('\u221212,000');
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
		r.unmount();
	});
});

describe('FlowSteps', () => {
	const steps = [{ t: '모집공고', d: '자격·일정 확인' }, { t: '접수' }, { t: '발표' }];
	it('넓으면 가로 한 줄, vertical이면 세로', async () => {
		await page.viewport(1440, 900);
		const r = render(FlowSteps, { steps, label: '흐름' });
		(r.container as HTMLElement).style.width = '900px';
		const li = [...r.container.querySelectorAll('li')].map((e) => e.getBoundingClientRect());
		expect(li).toHaveLength(3);
		expect(Math.abs(li[0].top - li[2].top)).toBeLessThan(2);
		r.unmount();
		const v = render(FlowSteps, { steps, label: '흐름', vertical: true });
		const lv = [...v.container.querySelectorAll('li')].map((e) => e.getBoundingClientRect());
		expect(lv[2].top).toBeGreaterThan(lv[0].bottom);
		expect(v.container.querySelector('ol')!.getAttribute('aria-label')).toBe('흐름');
		v.unmount();
	});
});
