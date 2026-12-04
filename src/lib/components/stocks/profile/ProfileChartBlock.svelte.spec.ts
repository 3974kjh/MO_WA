/**
 * ProfileChartBlock: 차트 배열을 /chart에서 받아 그린다 — 불러오는 중 · 성공 · 자료 부족 · 실패(+다시 시도).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { resetStockChartCache } from '$lib/stocks/chartFetch';
import { sampleKrProfile } from '$lib/fixtures/stockProfile';
import Probe from './ProbeChart.test.svelte';
import ProfileChartBlock from './ProfileChartBlock.svelte';

const q = (sel: string) => document.querySelector(sel);
const body = (n: number) => {
	const p = sampleKrProfile('2026-11-30', n);
	return { generated_at: 'g1', rows: p.ohlcv.rows, bench: p.bench[0] ?? null };
};
const res = (b: unknown, status = 200) =>
	new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const load = () => Promise.resolve({ default: Probe });

beforeEach(() => resetStockChartCache());
afterEach(() => resetStockChartCache());

const base = { ticker: '035420', version: 'g1', load, height: 120, minRows: 5 };

describe('ProfileChartBlock', () => {
	it('불러오는 동안 높이 고정 빈 자리, 끝나면 rows를 차트에 넘긴다(bench는 withBench일 때만)', async () => {
		let release!: (r: Response) => void;
		const f = vi.fn(() => new Promise<Response>((r) => (release = r)));
		render(ProfileChartBlock, { ...base, fetchFn: f as never, chartProps: { name: 'N' } });
		const slot = q('[data-testid="chart-loading"]') as HTMLElement;
		expect(slot.getAttribute('aria-busy')).toBe('true');
		expect(slot.style.minHeight).toBe('120px');
		release(res(body(30)));
		await vi.waitFor(() => expect(q('[data-testid="probe"]')).not.toBeNull());
		const el = q('[data-testid="probe"]')!;
		expect(el.getAttribute('data-rows')).toBe('30');
		expect(el.getAttribute('data-name')).toBe('N');
		expect(el.getAttribute('data-bench')).toBe('none');
		expect(f).toHaveBeenCalledTimes(1);
	});
	it('withBench: 지수 하나를 차트에 넘긴다', async () => {
		render(ProfileChartBlock, {
			...base,
			withBench: true,
			fetchFn: (async () => res(body(30))) as never
		});
		await vi.waitFor(() => expect(q('[data-testid="probe"]')).not.toBeNull());
		expect(q('[data-testid="probe"]')!.getAttribute('data-bench')).toBe('KOSPI');
	});
	it('봉이 minRows보다 적으면 자료 부족 안내(실패 아님)', async () => {
		render(ProfileChartBlock, { ...base, fetchFn: (async () => res(body(3))) as never });
		await vi.waitFor(() => expect(q('[data-testid="chart-short"]')).not.toBeNull());
		expect(q('[data-testid="chart-fail"]')).toBeNull();
	});
	it('실패하면 같은 칸 안에 안내 + 다시 시도, 다시 시도하면 새로 요청해 그린다', async () => {
		const f = vi
			.fn()
			.mockResolvedValueOnce(res({ error: 'x' }, 503))
			.mockResolvedValueOnce(res(body(30)));
		render(ProfileChartBlock, { ...base, fetchFn: f as never });
		await vi.waitFor(() => expect(q('[data-testid="chart-fail"]')).not.toBeNull());
		expect((q('[data-testid="chart-fail"]') as HTMLElement).style.minHeight).toBe('120px');
		(q('[data-testid="chart-fail"] button') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(q('[data-testid="probe"]')).not.toBeNull());
		expect(f).toHaveBeenCalledTimes(2);
	});
	it('차트 청크 로드 실패도 실패 안내', async () => {
		render(ProfileChartBlock, {
			...base,
			load: () => Promise.reject(new Error('chunk')),
			fetchFn: (async () => res(body(30))) as never
		});
		await vi.waitFor(() => expect(q('[data-testid="chart-fail"]')).not.toBeNull());
	});
	it('종목(또는 리포트 버전)이 바뀌면 이전 응답을 버리고 새로 받는다', async () => {
		const f = vi.fn(async (url: string) => res(body(url.includes('/AAA/') ? 20 : 40)));
		const r = render(ProfileChartBlock, {
			...base,
			ticker: 'AAA',
			fetchFn: f as never
		});
		await vi.waitFor(() =>
			expect(q('[data-testid="probe"]')?.getAttribute('data-rows')).toBe('20')
		);
		await r.rerender({ ...base, ticker: 'BBB', fetchFn: f as never });
		await vi.waitFor(() =>
			expect(q('[data-testid="probe"]')?.getAttribute('data-rows')).toBe('40')
		);
		expect(f).toHaveBeenCalledTimes(2);
		expect(String(f.mock.calls[1][0])).toContain('/stocks/BBB/chart');
	});
});
