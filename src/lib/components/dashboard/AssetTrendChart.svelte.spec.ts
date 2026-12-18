import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import AssetTrendChart from './AssetTrendChart.svelte';

const days = (n: number, start = 100_000_000, step = 1_000_000) =>
	Array.from({ length: n }, (_, i) => {
		const d = new Date(Date.UTC(2026, 11, 6) - (n - 1 - i) * 86400000);
		return { as_of: d.toISOString().slice(0, 10), total: start + i * step };
	});

describe('AssetTrendChart', () => {
	it('큰 숫자 + 기간 변화(상승 빨강), 선, 숨김 표', async () => {
		const { container } = render(AssetTrendChart, { points: days(30) });
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelector('svg path')).not.toBeNull();
		expect(root.querySelector('.big')?.textContent).toContain('1억');
		expect(root.querySelector('.chg .amt')?.classList.contains('mw-up')).toBe(true);
		expect(root.querySelectorAll('.sr-only table tbody tr').length).toBe(30);
	});
	it('하락이면 파랑', async () => {
		const { container } = render(AssetTrendChart, { points: days(10, 100_000_000, -500_000) });
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelector('.chg .amt')).not.toBeNull();
		expect(root.querySelector('.chg .amt')?.classList.contains('mw-down')).toBe(true);
	});
	it('기간을 바꾸면 그 기간 기록만', async () => {
		const { container } = render(AssetTrendChart, { points: days(200) });
		const root = container as HTMLElement;
		const btn = (t: string) =>
			[...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)!;
		(btn('1달') as HTMLButtonElement).click();
		await expect
			.poll(() => root.querySelectorAll('.sr-only table tbody tr').length)
			.toBeLessThanOrEqual(31);
		(btn('전체') as HTMLButtonElement).click();
		await expect.poll(() => root.querySelectorAll('.sr-only table tbody tr').length).toBe(200);
	});
	it('키보드로 날짜별 값 읽기: 날짜·금액·직전 대비', async () => {
		const { container } = render(AssetTrendChart, { points: days(5) });
		const root = container as HTMLElement;
		const plot = root.querySelector('.plot') as HTMLElement;
		plot.focus();
		plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		await expect.poll(() => root.querySelector('.tt')).not.toBeNull();
		const tip = root.querySelector('.tt')!.textContent ?? '';
		expect(tip).toContain('2026.12.05');
		expect(tip).toContain('기록 대비');
		expect(root.querySelector('.tt .amt')?.classList.contains('mw-up')).toBe(true);
	});
	it('하루치 기록은 선 대신 안내', async () => {
		const { container } = render(AssetTrendChart, { points: days(1) });
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelector('.empty')?.textContent ?? '').toContain('하루치');
		expect(root.querySelector('svg')).toBeNull();
	});
});
