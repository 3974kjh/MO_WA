/**
 * 묶음5b /stocks/[ticker] 종목 리포트 상태(B-6): 정상 · 오래됨 · 없음(테이블 적용 전 포함) · 읽기 실패.
 * 텍스트는 자동 이스케이프 — 태그 문자열이 요소가 되지 않는지도 본다.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { kstToday } from '$lib/stocks/view';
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

const ok = (stale = false, payload = sampleKrProfile(kstToday(), 80)) => ({
	status: 'ok' as const,
	stale,
	profile: { as_of: kstToday(), generated_at: '2026-11-30T10:05:00Z', payload }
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
