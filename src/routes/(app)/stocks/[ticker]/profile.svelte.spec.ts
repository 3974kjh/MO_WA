/**
 * 묶음5b /stocks/[ticker] 종목 리포트 상태(B-6): 정상 · 오래됨 · 없음(테이블 적용 전 포함) · 읽기 실패.
 * 텍스트는 자동 이스케이프 — 태그 문자열이 요소가 되지 않는지도 본다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { kstToday } from '$lib/stocks/view';
import { toPageProfile, type StockProfilePayload } from '$lib/stocks/profile';
import { resetStockChartCache } from '$lib/stocks/chartFetch';
import Page from './+page.svelte';
import { sampleKrProfile, sampleSgovProfile } from '$lib/fixtures/stockProfile';

const INST = {
	id: 'i1',
	ticker: '108490',
	name: '로보티즈',
	market: 'KRX',
	asset_type: 'stock',
	is_watchlist: false
};
const point = (as_of: string, close = 200000) => ({
	instrument_id: 'i1',
	as_of,
	close,
	change_pct: 1,
	currency: 'KRW',
	foreign_net_buy: null,
	inst_net_buy: null
});
const full = (o: Record<string, unknown> = {}) =>
	({
		title: '로보티즈',
		portfolioOnly: false,
		instrument: INST,
		positions: [
			{
				id: 'p1',
				instrument_id: 'i1',
				status: 'planned',
				currency: 'KRW',
				qty: null,
				avg_price: null,
				breakeven: null,
				trigger_price: 210000,
				trigger_direction: 'below',
				watch_only: false,
				memo: null,
				base_at: null
			}
		],
		positionsError: null,
		series: [point(kstToday())],
		seriesError: null,
		reports: [
			{
				id: 'r1',
				slug: 'plan-108490',
				title: '로보티즈 매수 계획서',
				subtype: 'buy_plan',
				status: 'draft',
				report_date: '2026-11-20',
				tickers: ['108490']
			}
		],
		memo: null,
		reportsError: null,
		targets: [],
		targetsError: null,
		mentions: [],
		journal: { items: [], total: 0 },
		mentionsError: null,
		journalError: null,
		holdingValue: null,
		totalKrw: null,
		valuationError: null,
		...o
	}) as never;
const q = (sel: string) => document.querySelector(sel);
const text = () => document.body.textContent ?? '';

/** 서버 load와 같은 모양: 시세·지수 배열은 빼고 봉 수만(toPageProfile). */
const ok = (stale = false, full: StockProfilePayload = sampleKrProfile(kstToday(), 80)) => {
	const { payload, chartRows } = toPageProfile(full);
	return {
		status: 'ok' as const,
		stale,
		profile: { as_of: kstToday(), generated_at: '2026-11-30T10:05:00Z', payload, chartRows }
	};
};
const chartResponse = (n = 80) => {
	const p = sampleKrProfile(kstToday(), n);
	return new Response(
		JSON.stringify({
			generated_at: '2026-11-30T10:05:00Z',
			rows: p.ohlcv.rows,
			bench: p.bench[0] ?? null
		}),
		{ status: 200, headers: { 'content-type': 'application/json' } }
	);
};
afterEach(() => {
	vi.unstubAllGlobals();
	resetStockChartCache();
});

describe('묶음5b 종목 리포트 상태', () => {
	it('정상: 리포트 카드(일정·근거·출처)와 리포트 시각, 오래됨 배너 없음', async () => {
		render(Page, { data: full({ profile: ok(false) }) });
		expect(q('[data-testid="profile-stamp"]')).not.toBeNull();
		expect(q('#c-schedule')).not.toBeNull();
		expect(q('#c-plan')).not.toBeNull();
		expect(q('#c-fin')).not.toBeNull();
		expect(q('[data-testid="profile-stale"]')).toBeNull();
		expect(text()).toContain('출처');
		expect(text()).not.toContain('준비 중');
	});
	it('오래됨: 중립 배너 하나, 버튼 없음', () => {
		render(Page, { data: full({ profile: ok(true) }) });
		const b = q('[data-testid="profile-stale"]');
		expect(b).not.toBeNull();
		expect(b!.querySelector('button')).toBeNull();
		expect(document.querySelectorAll('[data-testid="profile-stale"]').length).toBe(1);
	});
	it('없음(테이블 적용 전 포함): 리포트 전용 카드 숨김, 기존 카드 유지', () => {
		render(Page, { data: full({ profile: { status: 'none' } }) });
		expect(q('#c-schedule')).toBeNull();
		expect(q('#c-plan')).toBeNull();
		expect(q('#c-relret')).toBeNull();
		expect(q('#c-price')).not.toBeNull();
		expect(q('#c-hold')).not.toBeNull();
		expect(text()).not.toContain('준비 중');
	});
	it('profile 필드가 아예 없어도 깨지지 않음', () => {
		render(Page, { data: full() });
		expect(q('#c-price')).not.toBeNull();
		expect(q('[data-testid="profile-error"]')).toBeNull();
	});
	it('읽기 실패: 안내 문구 + 다시 시도하기', () => {
		render(Page, { data: full({ profile: { status: 'error' } }) });
		const e = q('[data-testid="profile-error"]');
		expect(e?.textContent).toContain('리포트를 불러오지 못했어요');
		expect(e?.querySelector('button')?.textContent).toContain('다시 시도하기');
	});
	it('SGOV(ETF): 실적 대신 상품 정보', () => {
		render(Page, {
			data: full({
				instrument: {
					...INST,
					ticker: 'SGOV',
					name: 'SGOV',
					market: 'NYSEARCA',
					asset_type: 'etf'
				},
				profile: ok(false, sampleSgovProfile())
			})
		});
		expect(q('#c-fin')?.textContent).toContain('상품 정보');
	});
	it('메모의 태그 문자열은 글자로만 보임(자동 이스케이프)', () => {
		const p = sampleKrProfile(kstToday(), 80);
		p.memo = '<img src=x onerror=alert(1)> 메모';
		render(Page, { data: full({ profile: ok(false, p) }) });
		expect(q('.pmemo')?.textContent).toContain('<img');
		expect(q('.pmemo img')).toBeNull();
	});
	it('R-4: 리포트 수급 단위(주)를 부제·합계에 표시, 개발자 문구 없음', () => {
		render(Page, { data: full({ profile: ok(false) }) });
		const card = q('#c-flow')!;
		expect(card.textContent).toContain('단위 주');
		expect(q('[data-testid="flow-sum-f"]')?.textContent).toMatch(/주\s*$/);
		expect(text()).not.toContain('기록된 값 그대로');
	});
	it('R-4: 단위가 없으면 단위 정보 없음', () => {
		const p = sampleKrProfile(kstToday(), 80);
		delete p.flow_unit;
		render(Page, { data: full({ profile: ok(false, p) }) });
		expect(q('#c-flow')?.textContent).toContain('단위 정보 없음');
		expect(q('[data-testid="flow-sum-f"]')?.textContent).not.toContain('주');
	});
});

describe('차트 배열은 page data가 아니라 /chart에서 받는다', () => {
	it('data에는 ohlcv·bench가 없고, 시세·상대수익률 두 차트가 한 번의 요청을 같이 쓴다', async () => {
		const state = ok(false);
		expect('ohlcv' in state.profile.payload).toBe(false);
		expect('bench' in state.profile.payload).toBe(false);
		expect(state.profile.chartRows).toBe(80);
		const f = vi.fn<(url: string) => Promise<Response>>(async () => chartResponse(80));
		vi.stubGlobal('fetch', f);
		render(Page, { data: full({ profile: state }) });
		expect(q('#c-price [data-testid="chart-loading"]') ?? q('#c-price svg')).not.toBeNull();
		await vi.waitFor(() => expect(q('#c-price svg')).not.toBeNull());
		await vi.waitFor(() => expect(q('#c-relret svg')).not.toBeNull());
		expect(f).toHaveBeenCalledTimes(1);
		expect(String(f.mock.calls[0][0])).toBe('/stocks/108490/chart?v=2026-11-30T10%3A05%3A00Z');
	});
	it('봉이 5개 미만이면 시세 차트 자리 대신 기존 시세 카드, 2개 미만이면 상대수익률 카드 숨김', () => {
		const f = vi.fn(async () => chartResponse(80));
		vi.stubGlobal('fetch', f);
		render(Page, { data: full({ profile: ok(false, sampleKrProfile(kstToday(), 1)) }) });
		expect(q('#c-price [data-testid="chart-loading"]')).toBeNull();
		expect(q('#c-relret')).toBeNull();
		expect(f).not.toHaveBeenCalled();
	});
	it('차트 요청이 실패해도 페이지의 다른 카드는 그대로, 차트 칸에만 실패 안내', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{}', { status: 503 }))
		);
		render(Page, { data: full({ profile: ok(false) }) });
		await vi.waitFor(() => expect(q('#c-price [data-testid="chart-fail"]')).not.toBeNull());
		expect(q('#c-relret [data-testid="chart-fail"]')).not.toBeNull();
		expect(q('#c-schedule')).not.toBeNull();
		expect(q('[data-testid="profile-stamp"]')).not.toBeNull();
	});
});
