import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chartUrl, fetchStockChart, resetStockChartCache } from './chartFetch';

const okRes = (body: unknown) =>
	new Response(JSON.stringify(body), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});

beforeEach(() => resetStockChartCache());

describe('fetchStockChart', () => {
	it('주소는 종목 코드·리포트 버전을 인코딩한다', () => {
		expect(chartUrl('GOOGL', '2026-12-04T10:09:00Z')).toBe(
			'/stocks/GOOGL/chart?v=2026-12-04T10%3A09%3A00Z'
		);
	});
	it('같은 종목·버전의 동시 요청은 하나로 합친다', async () => {
		const f = vi.fn(async () =>
			okRes({ generated_at: 'g', rows: [['2026-12-01', 1, 2, 0, 1, 3]], bench: null })
		);
		const [a, b] = await Promise.all([
			fetchStockChart('A', 'v1', f as never),
			fetchStockChart('A', 'v1', f as never)
		]);
		expect(f).toHaveBeenCalledTimes(1);
		expect(a).toBe(b);
		await fetchStockChart('A', 'v2', f as never);
		expect(f).toHaveBeenCalledTimes(2);
	});
	it('실패(비 2xx·모양 오류)는 기억하지 않아 다시 시도하면 새로 요청한다', async () => {
		const f = vi
			.fn()
			.mockResolvedValueOnce(new Response('x', { status: 503 }))
			.mockResolvedValueOnce(okRes({ nope: 1 }))
			.mockResolvedValueOnce(okRes({ generated_at: 'g', rows: [], bench: null }));
		await expect(fetchStockChart('A', 'v', f as never)).rejects.toThrow('503');
		await expect(fetchStockChart('A', 'v', f as never)).rejects.toThrow('shape');
		await expect(fetchStockChart('A', 'v', f as never)).resolves.toMatchObject({ rows: [] });
		expect(f).toHaveBeenCalledTimes(3);
	});
	it('요청 자체가 던져도(오프라인) 다음 호출이 다시 시도한다', async () => {
		const f = vi
			.fn()
			.mockRejectedValueOnce(new TypeError('offline'))
			.mockResolvedValueOnce(okRes({ generated_at: 'g', rows: [], bench: null }));
		await expect(fetchStockChart('A', 'v', f as never)).rejects.toThrow('offline');
		await expect(fetchStockChart('A', 'v', f as never)).resolves.toBeTruthy();
	});
});
