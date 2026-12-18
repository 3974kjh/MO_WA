import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';
import { dedupeCandidates, parseManualTicker, sanitizeSearchQuery } from '$lib/goal/tickerSearch';

function mockSupabase(rows: { id: string; ticker: string; name: string; market: string }[]) {
	return {
		from: () => ({
			select: () => ({
				eq: () => ({
					is: () => ({
						or: () => ({
							limit: async () => ({ data: rows, error: null })
						})
					})
				})
			})
		})
	};
}

describe('G14a tickerSearch pure helpers', () => {
	it('parses manual KRX 6-digit codes and US tickers cleanly', () => {
		expect(parseManualTicker('005930')).toEqual({
			id: 'ext:KRX:005930',
			name: '005930',
			ticker: '005930',
			currency: 'KRW',
			market: 'KRX',
			source: 'manual'
		});
		expect(parseManualTicker('nvda')).toEqual({
			id: 'ext:US:NVDA',
			name: 'NVDA',
			ticker: 'NVDA',
			currency: 'USD',
			market: 'US',
			source: 'manual'
		});
		expect(parseManualTicker('삼성전자')).toBeNull();
		expect(sanitizeSearchQuery('  NVDA\u0000  ')).toBe('NVDA');
	});

	it('deduplicates keeping instrument > naver/yahoo > manual priority', () => {
		const res = dedupeCandidates([
			{
				id: 'ext:US:NVDA',
				name: 'NVDA',
				ticker: 'NVDA',
				currency: 'USD',
				market: 'US',
				source: 'manual'
			},
			{
				id: 'uuid-1',
				name: 'NVIDIA Corp',
				ticker: 'nvda',
				currency: 'USD',
				market: 'NASDAQ',
				source: 'instrument'
			}
		]);
		expect(res).toHaveLength(1);
		expect(res[0].id).toBe('uuid-1');
		expect(res[0].source).toBe('instrument');
	});
});

describe('GET /goal/instruments/search', () => {
	it('rejects unauthenticated requests', async () => {
		await expect(
			GET({
				url: new URL('http://localhost/goal/instruments/search?q=NVDA'),
				locals: { user: null, supabase: mockSupabase([]) },
				fetch: vi.fn()
			} as never)
		).rejects.toThrow();
	});

	it('returns empty list for blank query', async () => {
		const res = await GET({
			url: new URL('http://localhost/goal/instruments/search?q='),
			locals: { user: { id: 'u1' }, supabase: mockSupabase([]) },
			fetch: vi.fn()
		} as never);
		expect(await res.json()).toEqual({ items: [], degraded: false });
	});

	it('merges user instruments with Yahoo autocomplete results', async () => {
		const kitFetch = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					quotes: [
						{
							symbol: 'NVDA',
							shortname: 'NVIDIA Corporation',
							exchange: 'NMS',
							quoteType: 'EQUITY'
						},
						{ symbol: 'QQQ', shortname: 'Invesco QQQ Trust', exchange: 'NMS', quoteType: 'ETF' }
					]
				}),
				{ status: 200 }
			)
		);
		const res = await GET({
			url: new URL('http://localhost/goal/instruments/search?q=NVDA'),
			locals: {
				user: { id: 'u1' },
				supabase: mockSupabase([
					{ id: 'inst-1', ticker: 'NVDA', name: '엔비디아', market: 'NASDAQ' }
				])
			},
			fetch: kitFetch
		} as never);
		const data = await res.json();
		expect(data.degraded).toBe(false);
		expect(data.items[0]).toMatchObject({ id: 'inst-1', ticker: 'NVDA', source: 'instrument' });
		expect(data.items.some((x: { ticker: string }) => x.ticker === 'QQQ')).toBe(true);
	});

	it('gracefully falls back to manual ticker code when external autocomplete fails/times out', async () => {
		const kitFetch = vi.fn().mockRejectedValue(new Error('timeout'));
		const res = await GET({
			url: new URL('http://localhost/goal/instruments/search?q=005930'),
			locals: { user: { id: 'u1' }, supabase: mockSupabase([]) },
			fetch: kitFetch
		} as never);
		const data = await res.json();
		expect(data.degraded).toBe(true);
		expect(data.items).toEqual([
			{
				id: 'ext:KRX:005930',
				name: '005930',
				ticker: '005930',
				currency: 'KRW',
				market: 'KRX',
				source: 'manual'
			}
		]);
	});
});
