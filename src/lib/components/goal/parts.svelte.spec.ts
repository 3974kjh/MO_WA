/** G4 조각 컴포넌트: 경로 차트, 전략 비교표(회색 행), 판정 막대, 폭포표 */
import '../../../app.css';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { computeNet, TAX_RULES_2026 } from '$lib/goal/cost';
import type { FanModel, StrategyRow } from '$lib/goal/view';
import CostWaterfall from './CostWaterfall.svelte';
import FanChart from './FanChart.svelte';
import StrategyTable from './StrategyTable.svelte';
import VerdictGauge from './VerdictGauge.svelte';

afterEach(() => {
	document.body.innerHTML = '';
});
const qs = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;

const model: FanModel = {
	basis: 'assumed',
	months: 120,
	target: 200_000_000,
	points: [0, 30, 60, 90, 120].map((m, i) => ({
		month: m,
		p10: 10_000_000 + i * 20_000_000,
		p50: 10_000_000 + i * 45_000_000,
		p90: 10_000_000 + i * 80_000_000
	})),
	principal: [0, 30, 60, 90, 120].map((m) => 10_000_000 + m * 1_000_000)
};

describe('FanChart', () => {
	it('가정 표시, 요약 aria-label(목표·중간·하위·상위), 값 표 5행, 390에서 넘치지 않음', async () => {
		await page.viewport(390, 844);
		render(FanChart, { model });
		await new Promise((r) => setTimeout(r, 50));
		expect(qs('[data-testid="goal-fan"]').textContent).toContain('가정 기준');
		const svg = qs<SVGElement>('[data-testid="goal-fan"] svg');
		const label = svg.getAttribute('aria-label')!;
		expect(label).toContain('중간 3억 7,000만 원'.replace('3억 7,000만 원', '1억 9,000만 원'));
		expect(label).toContain('목표 2억 원');
		expect(document.querySelectorAll('[data-testid="goal-fan"] tbody tr')).toHaveLength(5);
		expect(svg.getBoundingClientRect().right).toBeLessThanOrEqual(390);
		expect(svg.querySelectorAll('path').length).toBe(3);
	});
});

const row = (o: Partial<StrategyRow>): StrategyRow => ({
	key: 'dca',
	label: '적립식',
	state: 'ok',
	principal: 130_000_000,
	medianFinal: 210_000_000,
	worstFinal: 120_000_000,
	netFinal: 195_000_000,
	gapToTarget: 0.05,
	breachShare: 0.01,
	reason: null,
	...o
});

describe('StrategyTable', () => {
	it('제외 전략은 회색 행 + 이유, 목표 위는 빨강·아래는 파랑 클래스', async () => {
		await page.viewport(1280, 800);
		render(StrategyTable, {
			rows: [
				row({}),
				row({ key: 'lump', label: '거치식', state: 'ok', gapToTarget: -0.4 }),
				row({
					key: 'coresat',
					label: '코어·위성',
					state: 'excluded',
					reason: '손실 한도(30%)를 넘는 경로가 40%예요(기준 5%)'
				})
			],
			costsIncluded: true
		});
		expect(qs('[data-testid="goal-strategy-coresat"]').classList.contains('gray')).toBe(true);
		expect(qs('[data-testid="goal-strategy-dca"]').classList.contains('gray')).toBe(false);
		expect(qs('[data-testid="goal-strategy-coresat-reason"]').textContent).toContain('손실 한도');
		expect(qs('[data-testid="goal-strategy-dca"] .gap').classList.contains('up')).toBe(true);
		expect(qs('[data-testid="goal-strategy-lump"] .gap').classList.contains('down')).toBe(true);
		expect(qs('[data-testid="goal-strategy-dca"] .gap').textContent!.trim()).toBe('+5%');
	});
	it('입력이 모자란 전략은 숫자 칸 대신 이유 한 줄', async () => {
		await page.viewport(390, 844);
		render(StrategyTable, {
			rows: [
				row({
					key: 'coresat',
					state: 'needs_input',
					medianFinal: null,
					worstFinal: null,
					principal: null,
					netFinal: null,
					gapToTarget: null,
					reason: '종목 할인폭을 넣으면 계산돼요'
				})
			],
			costsIncluded: false
		});
		expect(qs('[data-testid="goal-strategy-coresat"]').textContent).toContain(
			'종목 할인폭을 넣으면 계산돼요'
		);
		expect(
			qs('[data-testid="goal-strategy-table"]').getBoundingClientRect().right
		).toBeLessThanOrEqual(390);
	});
});

const v = (o: object) =>
	({
		kind: 'pending',
		basis: 'none',
		provisional: false,
		costsIncluded: true,
		reasons: [],
		thresholds: null,
		...o
	}) as never;

describe('VerdictGauge', () => {
	it('pending: 어느 칸도 켜지지 않고 안내만', async () => {
		render(VerdictGauge, { verdict: v({}) });
		expect(document.querySelectorAll('.seg.on')).toHaveLength(0);
		expect(qs('[data-testid="goal-verdict"]').textContent).toContain(
			'과거 데이터가 들어오면 판정해요'
		);
	});
	it('분포 기준 판정: 해당 칸만 켜지고, 비용 전이면 그렇다고 밝힌다', async () => {
		render(VerdictGauge, {
			verdict: v({
				kind: 'challenging',
				basis: 'distribution',
				costsIncluded: false,
				thresholds: { realisticMax: 0.05, challengingMax: 0.1 }
			})
		});
		const on = document.querySelectorAll('.seg.on');
		expect(on).toHaveLength(1);
		expect(on[0].textContent).toBe('도전적');
		expect(qs('[data-testid="goal-verdict"]').textContent).toContain('수수료·세금 전');
	});
	it('hold: 이유를 사람 말로', async () => {
		render(VerdictGauge, { verdict: v({ kind: 'hold', reasons: ['FEW_INDEPENDENT_WINDOWS'] }) });
		expect(document.querySelectorAll('.seg.on')).toHaveLength(0);
		expect(qs('[data-testid="goal-verdict"]').textContent).toContain(
			'판단 보류 · 겹치지 않는 과거 구간이 모자라요'
		);
	});
});

describe('CostWaterfall', () => {
	it('세전 → 비용·세금(파랑 음수) → 세후 순서, 0인 비용 줄은 숨김', async () => {
		const r = computeNet({
			start: 10_000_000,
			monthly: 0,
			months: 12,
			grossAnnualRate: 0.3,
			dividendYield: 0,
			assetClass: 'overseas_stock',
			sellYears: 1,
			otherRealizedByYear: [],
			otherFinancialIncomeAnnual: 0,
			costs: {
				buyFeeRate: 0,
				sellFeeRate: 0,
				fxSpreadRate: 0,
				fxPreferentialRate: 0,
				sellExchangeFeeRate: 0,
				domesticTxTaxRate: null
			},
			rules: TAX_RULES_2026
		});
		if (r.status !== 'ok') throw new Error('x');
		render(CostWaterfall, { result: r });
		const rows = [...document.querySelectorAll('[data-testid="goal-waterfall"] tr')].map(
			(t) => t.querySelector('th')!.textContent
		);
		expect(rows[0]).toMatch(/세전/);
		expect(rows.at(-1)).toMatch(/세후/);
		expect(rows.some((t) => t?.includes('양도'))).toBe(true);
		expect(rows.some((t) => t?.includes('수수료'))).toBe(false);
		const cgt = [...document.querySelectorAll('[data-testid="goal-waterfall"] tr')].find((t) =>
			t.textContent!.includes('양도')
		)!;
		expect(cgt.querySelector('td')!.classList.contains('down')).toBe(true);
		expect(cgt.querySelector('td')!.textContent).toContain('\u22121');
		expect(document.body.textContent).toContain('기준: 2026년 세법(사용자 확인)');
	});
	it('L-D1: 통산으로 세금이 줄면 양도세 줄이 + 금액(빨강)으로 보인다', async () => {
		const r = computeNet({
			start: 10_000_000,
			monthly: 0,
			months: 12,
			grossAnnualRate: -0.2,
			dividendYield: 0,
			assetClass: 'overseas_stock',
			sellYears: 1,
			otherRealizedByYear: [10_000_000],
			otherFinancialIncomeAnnual: 0,
			costs: {
				buyFeeRate: 0,
				sellFeeRate: 0,
				fxSpreadRate: 0,
				fxPreferentialRate: 0,
				sellExchangeFeeRate: 0,
				domesticTxTaxRate: null
			},
			rules: TAX_RULES_2026
		});
		if (r.status !== 'ok') throw new Error('x');
		render(CostWaterfall, { result: r });
		const cgt = [...document.querySelectorAll('[data-testid="goal-waterfall"] tr')].find((t) =>
			t.textContent!.includes('통산 효과 포함')
		)!;
		const td = cgt.querySelector('td')!;
		expect(td.classList.contains('up')).toBe(true);
		expect(td.classList.contains('down')).toBe(false);
		expect(td.textContent!.trim()).toBe('+44만 원');
		expect(td.getAttribute('title')).toBe('440,000원');
	});
});
