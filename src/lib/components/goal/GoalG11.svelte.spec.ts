/** G11 스트레스 테스트(2000·2008·2022) 화면 테스트: 빈 폼 숫자 없음, 대체: 지수, 배당 미포함, 데이터 부족, 미회복, 360/390px */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync, tick } from 'svelte';
import GoalPage from './GoalPage.svelte';
import StressTest from './StressTest.svelte';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import { assessHold, type YearMonth } from '$lib/goal/returnSeries';
import type { SavedPlan, SavedPlanState } from '$lib/goal/savedPlan';
import type { GoalSeries } from '$lib/goal/sim/plan';
import { ready } from '$lib/goal/sim/testSeries';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

function mkSeries(o: {
	key: string;
	name: string;
	currency: 'KRW' | 'USD';
	basis: 'total_return' | 'price';
	dividends: boolean;
	first: string;
	last: string;
	overrides: Record<string, number | null>;
}): GoalSeries {
	const count =
		Number(o.last.slice(0, 4)) * 12 +
		Number(o.last.slice(5, 7)) -
		(Number(o.first.slice(0, 4)) * 12 + Number(o.first.slice(5, 7))) +
		1;
	const map = new Map<number, number | null>();
	for (const [ym, val] of Object.entries(o.overrides)) {
		const idx =
			Number(ym.slice(0, 4)) * 12 +
			Number(ym.slice(5, 7)) -
			(Number(o.first.slice(0, 4)) * 12 + Number(o.first.slice(5, 7)));
		if (idx >= 0 && idx < count) map.set(idx, val);
	}
	const levels: (number | null)[] = [];
	let cur = 100;
	for (let i = 0; i < count; i++) {
		if (map.has(i)) {
			const v = map.get(i)!;
			levels.push(v);
			if (v !== null) cur = v;
		} else {
			levels.push(cur);
		}
	}
	return {
		series_key: o.key,
		name: o.name,
		asset_class: o.key.startsWith('IDX:') ? 'index' : o.key.startsWith('FX:') ? 'fx' : 'stock',
		currency: o.currency,
		basis: o.basis,
		dividends_included: o.dividends,
		first_month: o.first,
		last_month: o.last,
		levels,
		fetchedAt: '2026-12-18T00:00:00Z',
		primary: 'fdr',
		crossCheck: 'stooq',
		krxRegularClose: o.currency === 'KRW',
		sha8: 'abcd1234',
		hold: assessHold(
			{
				first_month: o.first,
				last_month: o.last,
				levels,
				quality: { flagged_months: [] as { month: YearMonth; diff_pp: number }[] }
			},
			'2026-12-18'
		)
	};
}

const fx = mkSeries({
	key: 'FX:USDKRW',
	name: '달러/원',
	currency: 'KRW',
	basis: 'price',
	dividends: false,
	first: '1990-01',
	last: '2026-11',
	overrides: {}
});

const sp = mkSeries({
	key: 'IDX:SP500TR',
	name: 'S&P 500 TR',
	currency: 'USD',
	basis: 'total_return',
	dividends: true,
	first: '1988-01',
	last: '2026-11',
	overrides: {
		'2000-08': 120,
		'2000-09': 110,
		'2002-09': 66,
		'2006-10': 120,
		'2007-10': 150,
		'2007-11': 140,
		'2009-02': 75,
		'2012-03': 150,
		'2021-12': 200,
		'2022-01': 190,
		'2022-09': 150,
		'2023-12': 205
	}
});

const googl = mkSeries({
	key: 'US:GOOGL',
	name: '알파벳',
	currency: 'USD',
	basis: 'price',
	dividends: false,
	first: '2004-08',
	last: '2026-11',
	overrides: {
		'2007-10': 140,
		'2007-11': 130,
		'2009-02': 70,
		'2011-01': 145,
		'2021-12': 200,
		'2022-01': 185,
		'2022-09': 140,
		'2024-03': 205
	}
});

const kospiGappy = mkSeries({
	key: 'IDX:KOSPI',
	name: '코스피',
	currency: 'KRW',
	basis: 'price',
	dividends: false,
	first: '1995-05',
	last: '2026-11',
	overrides: {
		'1999-12': 120,
		'2000-01': 110,
		'2001-09': 60,
		'2005-07': 125,
		'2007-10': 150,
		'2008-06': null,
		'2009-02': 75,
		'2021-06': 200,
		'2021-07': 190,
		'2022-09': 130
	}
});

beforeEach(async () => {
	await page.viewport(390, 844);
});
afterEach(() => {
	document.body.innerHTML = '';
});

describe('G11 스트레스 테스트 UI', () => {
	it('빈 폼에서는 숫자 없이 "입력 필요"만 보인다', async () => {
		render(GoalPage, { initialView: 'new', initialOpenAdvanced: true });
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-stress-empty"]')).not.toBeNull()
		);
		const txt = q('[data-testid="goal-stress-empty"]').textContent ?? '';
		expect(txt).toContain('입력 필요');
		expect(txt).not.toMatch(/\d\s*%|\d\s*원/);
	});

	it('시계열이 없으면 "데이터 준비 중"만 보인다', () => {
		render(StressTest, {
			series: { status: 'unavailable' },
			assetClass: 'overseas_stock',
			start: 10_000_000,
			monthly: 0,
			lossLimit: 0.3,
			ready: true
		});
		expect(q('[data-testid="goal-stress-state"]').textContent).toBe('데이터 준비 중');
	});

	it('짧은 이력 종목: 2000년만 "대체: 지수", 한도 초과/이내 표시, 하락은 파랑(--color-down)', () => {
		render(StressTest, {
			series: ready([googl, sp, fx]),
			holdingKey: 'US:GOOGL',
			assetClass: 'overseas_stock',
			start: 10_000_000,
			monthly: 0,
			lossLimit: 0.35,
			ready: true
		});
		expect(q('[data-testid="goal-stress-tags-dotcom"]').textContent).toContain('대체: 지수');
		expect(q('[data-testid="goal-stress-tags-dotcom"]').textContent).toContain('FRED 환율 반영');
		expect(q('[data-testid="goal-stress-tags-gfc"]').textContent).not.toContain('대체: 지수');
		expect(q('[data-testid="goal-stress-limit-dotcom"]').textContent).toContain('한도 초과');
		expect(q('[data-testid="goal-stress-limit-y2022"]').textContent).toContain('한도 이내');
		expect(q('[data-testid="goal-stress-low-dotcom"] small.down')).not.toBeNull();
	});

	it('국내 지수: "배당 미포함", 빠진 달 구간은 "데이터 부족", 미회복 구간은 "미회복"', () => {
		render(StressTest, {
			series: ready([kospiGappy]),
			holdingKey: null,
			assetClass: 'domestic_stock',
			start: 10_000_000,
			monthly: 0,
			lossLimit: 0.3,
			ready: true
		});
		expect(q('[data-testid="goal-stress-tags-dotcom"]').textContent).toContain('배당 미포함');
		expect(q('[data-testid="goal-stress-insuf-gfc"]').textContent).toBe('데이터 부족');
		expect(q('[data-testid="goal-stress-rec-y2022"]').textContent).toContain('미회복');
	});

	for (const w of [360, 390])
		it(w + 'px: 가로 넘침 없음', async () => {
			await page.viewport(w, 800);
			const savedPlan: SavedPlanState = {
				status: 'ready',
				plan: {
					id: '11111111-1111-4111-8111-111111111111',
					version: 1,
					updatedAt: '2026-12-18T00:00:00Z',
					lockedUntil: null,
					title: '계획',
					form: {
						...EMPTY_FORM,
						assetClass: 'overseas_stock',
						targetDate: '2036-12-31',
						targetValue: '500000000',
						start: '10000000',
						monthly: '1000000',
						lossLimitPct: '30'
					},
					rules: EMPTY_RULES,
					instruments: []
				} satisfies SavedPlan
			};
			render(GoalPage, {
				initialView: 'edit',
				initialOpenAdvanced: true,
				savedPlan,
				series: ready([sp, fx]),
				today: '2026-12-18'
			});
			await vi.waitFor(() =>
				expect(document.querySelector('[data-testid="goal-stress-dotcom"]')).not.toBeNull()
			);
			flushSync();
			await tick();
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(w);
		});
});
