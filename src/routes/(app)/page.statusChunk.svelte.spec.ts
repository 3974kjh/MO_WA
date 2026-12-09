/** B2 리뷰 Nit-1: 현황판 청크가 끝내 안 오면 빈 자리(60px)를 남기지 않고 접는다. 다른 카드는 그대로. */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

// 현황판 청크만 실패시킨다(다른 지연 청크는 그대로). 로더 본문의 import 경로로 가린다.
vi.mock('$lib/lazyImport', async (orig) => {
	const real = await orig<typeof import('$lib/lazyImport')>();
	return {
		...real,
		lazyImport: <T>(loader: () => Promise<T>) =>
			String(loader).includes('DataStatus')
				? { load: () => Promise.reject(new Error('Failed to fetch dynamically imported module')) }
				: real.lazyImport(loader)
	};
});

import Page from './+page.svelte';

const data = {
	user: { id: 'u1', email: null },
	valuation: null,
	valuationError: null,
	positions: [],
	positionsError: null,
	kospi: null,
	tickers: { kospi: null, kosdaq: null, usdkrw: null, ust10y: null },
	tickersError: null,
	queueHead: { total: 0, pending: null },
	queueBlock: {
		queue: { items: [], total: 0, pendingCount: 0 },
		queueError: null,
		queueNote: null
	},
	briefingsBlock: { recentBriefings: [], briefingsError: null },
	seriesBlock: { kospiSeries: [], kospiSeriesError: null }
};

describe('홈 현황판 청크 실패', () => {
	it('자리가 사라지고(빈칸 없음) 대시보드는 그대로', async () => {
		const { container } = render(Page, { data: data as never });
		await vi.waitFor(() =>
			expect(container.querySelector('[data-testid="home-status-slot"]')).toBeNull()
		);
		expect(container.querySelector('[data-testid="home-dashboard"]')).not.toBeNull();
	});
});
