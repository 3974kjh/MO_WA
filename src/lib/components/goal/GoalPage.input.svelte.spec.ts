/** 목표 전략 G4: 입력 → 결과 연결, 보유 종목 채움 제안(누르기 전에는 안 바뀜), 회색 전략·경고·판정 보류, 390/1280 배치 */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import GoalPage from './GoalPage.svelte';
import { noisy, ready, synthSeries } from '$lib/goal/sim/testSeries';
import type { HoldingChoice } from '$lib/goal/view';

afterEach(() => {
	document.body.innerHTML = '';
});

const TODAY = '2026-12-18';
const qs = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const q = (id: string) => qs<HTMLInputElement>('#gf-' + id)!;

function type(id: string, v: string) {
	const el = q(id);
	el.value = v;
	el.dispatchEvent(new Event('input', { bubbles: true }));
}
function typeAll(o: Record<string, string>) {
	for (const [k, v] of Object.entries(o)) type(k, v);
}
const kpi = (k: string) =>
	qs('[data-testid="goal-kpi-' + k + '"] [data-testid="goal-kpi-value"]')!.textContent!.trim();
async function mountEmpty(props: Record<string, unknown> = {}) {
	render(GoalPage, { initialView: 'new', initialOpenAdvanced: true, ...props });
	await vi.waitFor(() => expect(document.querySelector('#gf-targetDate')).not.toBeNull(), {
		timeout: 5000
	});
	const clearBtn = document.querySelector<HTMLButtonElement>('[data-testid="goal-clear-btn"]');
	if (clearBtn) clearBtn.click();
	await vi.waitFor(() => expect(q('targetDate').value).toBe(''));
}

const CORE = {
	targetDate: '2036-12-18',
	targetValue: '200000000',
	start: '10000000',
	monthly: '1000000'
};
const ASSUME = {
	expectedRatePct: '7',
	volatilityPct: '15',
	lossLimitPct: '50',
	fxChangePct: '0'
};

const { fxChangePct: _fx, ...DOM_ASSUME } = ASSUME;
void _fx;

const holdings: HoldingChoice[] = [
	{ id: 'h1', name: '삼성전자', ticker: '005930', currency: 'KRW', valueKrw: 3_000_000 },
	{ id: 'h2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', valueKrw: 5_000_000 },
	{ id: 'h3', name: '가격 없음', ticker: null, currency: 'USD', valueKrw: null }
];

describe('GoalPage 입력 → 결과 (G4)', () => {
	it('핵심 칸을 넣으면 필요 연수익률이 보이고, 확률 칸은 계속 준비 중이다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll(CORE);
		await vi.waitFor(() => expect(kpi('required')).toMatch(/^연 \d/));
		expect(kpi('probability')).toBe('과거 데이터 준비 중');
		expect(qs('[data-testid="goal-horizon"]')!.textContent).toContain('10년');
		// 판정은 과거 데이터가 없어서 보류
		expect(qs('[data-testid="goal-verdict"]')!.getAttribute('data-kind')).toBe('pending');
		// 가정이 없으면 경로 차트·전략 비교는 입력 안내
		expect(qs('[data-testid="goal-fan"]')).toBeNull();
		expect(qs('[data-testid="goal-strategy-table"]')).toBeNull();
	});

	it('가정을 넣으면 경로 차트와 전략 3행, 최악의 경우 숫자가 나온다', async () => {
		await page.viewport(1280, 800);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, ...ASSUME });
		await vi.waitFor(() => expect(qs('[data-testid="goal-fan"] svg')).not.toBeNull());
		expect(qs('[data-testid="goal-fan"]')!.textContent).toContain('가정 기준');
		expect(qs('[data-testid="goal-fan"] svg')!.getAttribute('aria-label')).toContain('목표 2억 원');
		expect(document.querySelectorAll('[data-testid^="goal-strategy-"][data-state]')).toHaveLength(
			3
		);
		expect(kpi('worst')).toMatch(/원$/);
		expect(qs('[data-testid="goal-kpi-worst"]')!.textContent).toContain('가정 기준');
	});

	it('손실 한도를 넘는 전략은 회색(제외)이고 이유를 적는다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({
			...CORE,
			expectedRatePct: '7',
			volatilityPct: '35',
			lossLimitPct: '30',
			fxChangePct: '0'
		});
		await vi.waitFor(() => expect(qs('[data-testid="goal-strategy-dca"]')).not.toBeNull());
		const row = qs('[data-testid="goal-strategy-dca"]')!;
		expect(row.getAttribute('data-state')).toBe('excluded');
		expect(row.classList.contains('gray')).toBe(true);
		expect(qs('[data-testid="goal-strategy-dca-reason"]')!.textContent).toContain('손실 한도');
	});

	it('수수료·세금을 모두 넣으면 손에 남는 돈 표가 나온다(국내주식)', async () => {
		await page.viewport(1280, 800);
		await mountEmpty({ today: TODAY });
		// 자산 종류를 국내로
		const domestic = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
			(b) => b.textContent?.trim() === '국내주식·ETF'
		)!;
		domestic.click();
		await vi.waitFor(() => expect(qs('#gf-txTaxPct')).not.toBeNull());
		typeAll({
			...CORE,
			...DOM_ASSUME,
			buyFeePct: '0.015',
			sellFeePct: '0.015',
			txTaxPct: '0.18'
		});
		await vi.waitFor(() => expect(qs('[data-testid="goal-waterfall"]')).not.toBeNull());
		const t = qs('[data-testid="goal-waterfall"]')!.textContent!;
		expect(t).toContain('증권거래세');
		expect(qs('[data-testid="goal-kpi-required"]')!.textContent).toContain('세전');
		expect(qs('[data-testid="goal-costs-need"]')).toBeNull();
	});

	it('비용 칸이 모자라면 어떤 칸이 필요한지 알려 주고, 비용 전 값이라고 밝힌다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, buyFeePct: '0.25' });
		await vi.waitFor(() => expect(qs('[data-testid="goal-costs-need"]')).not.toBeNull());
		expect(qs('[data-testid="goal-costs-need"]')!.textContent).toContain('매도 수수료율');
		expect(qs('[data-testid="goal-kpi-required"]')!.textContent).toContain('넣기 전');
	});

	it('보유 종목 채움 제안: 누르기 전에는 시작 금액이 비어 있고, 누르면 평가금액이 들어간다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY, holdings });
		expect(q('start').value).toBe('');
		const buttons = () => [
			...document.querySelectorAll<HTMLButtonElement>('[data-testid="goal-fill"] button')
		];
		expect(buttons()).toHaveLength(1);
		expect(buttons()[0].textContent).toContain('800만 원으로 채우기'); // N-1: '원로'가 아니라 '원으로'
		expect(buttons()[0].textContent).not.toContain('원로');
		expect(document.querySelector('[data-testid="goal-fill"]')!.textContent).toContain(
			'1개 종목은 합계에서 뺐어요'
		);
		expect(q('start').value).toBe('');
		buttons()[0].click();
		await vi.waitFor(() => expect(q('start').value).toBe('8000000'));
		// 종목을 고르면 그 종목만 채우는 버튼이 하나 더 생긴다
		const sel = qs<HTMLSelectElement>('#gf-holding')!;
		sel.value = 'h2';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(buttons()).toHaveLength(2));
		expect(buttons()[1].textContent).toContain('알파벳');
		expect(buttons()[1].textContent).toContain('원으로 채우기');
		buttons()[1].click();
		await vi.waitFor(() => expect(q('start').value).toBe('5000000'));
	});

	it('달러 보유 종목을 고르면 환율 칸이 열리고, 가격 없는 달러 종목이면 환율 경고', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY, holdings });
		const sel = qs<HTMLSelectElement>('#gf-holding')!;
		sel.value = 'h3';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		typeAll(CORE);
		await vi.waitFor(() =>
			expect(qs('[data-testid="goal-warnings"]')!.textContent).toContain('환율')
		);
		expect(q('fxChangePct')).not.toBeNull();
	});

	it('잘못된 값은 그 칸에 안내가 뜨고 aria-invalid가 켜진다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, expectedRatePct: 'abc' });
		await vi.waitFor(() => expect(q('expectedRatePct').getAttribute('aria-invalid')).toBe('true'));
		expect(qs('#gf-expectedRatePct-e')!.textContent).toContain('숫자');
	});

	it('달러 자산 환율 연 변화가 비면 숫자 대신 입력 안내, 버튼으로 0%를 직접 고르면 계산한다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		const { fxChangePct: _omit, ...NOFX } = ASSUME;
		void _omit;
		typeAll({ ...CORE, ...NOFX });
		await vi.waitFor(() => expect(qs('[data-testid="goal-fx-pick"]')).not.toBeNull());
		// 비어 있는 동안에는 가정 기반 경로·전략을 만들지 않는다
		expect(qs('[data-testid="goal-fan"] svg')).toBeNull();
		expect(qs('[data-testid="goal-strategy-table"]')).toBeNull();
		await vi.waitFor(() =>
			expect(qs('[data-testid="goal-costs-need"]')?.textContent).toContain('환율 연 변화')
		);
		expect(q('fxChangePct').value).toBe('');
		const btn = qs<HTMLButtonElement>('[data-testid="goal-fx-pick"] button')!;
		expect(btn.textContent).toContain('0%');
		btn.click();
		await vi.waitFor(() => expect(q('fxChangePct').value).toBe('0'));
		await vi.waitFor(() => expect(qs('[data-testid="goal-fan"] svg')).not.toBeNull());
		expect(qs('[data-testid="goal-fx-pick"]')).toBeNull();
	});

	it('국내 자산은 환율 칸·버튼이 없고, 배당이 있으면 15.4% 안내가 나온다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		const seg = [...document.querySelectorAll<HTMLElement>('[role="radio"], button')].find((b) =>
			b.textContent?.includes('국내주식')
		)!;
		seg.click();
		await vi.waitFor(() => expect(qs('#gf-txTaxPct')).not.toBeNull());
		expect(qs('#gf-fxChangePct')).toBeNull();
		expect(qs('[data-testid="goal-fx-pick"]')).toBeNull();
		type('dividendYieldPct', '2');
		await vi.waitFor(() => expect(document.body.textContent).toContain('15.4%'));
		expect(qs('#gf-dividendOrigin')).toBeNull();
	});

	it('해외 배당: 나라를 고르기 전엔 비용 반영 안 함, 그 밖의 나라는 세율 칸이 열린다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({
			...CORE,
			...ASSUME,
			buyFeePct: '0.25',
			sellFeePct: '0.25',
			fxSpreadPct: '1',
			fxPrefPct: '50',
			sellExchangePct: '0.003',
			dividendYieldPct: '2'
		});
		await vi.waitFor(() => expect(qs('#gf-dividendOrigin')).not.toBeNull());
		await vi.waitFor(() =>
			expect(qs('[data-testid="goal-costs-need"]')?.textContent).toContain('배당 나라')
		);
		expect(qs('[data-testid="goal-waterfall"]')).toBeNull();
		const sel = qs<HTMLSelectElement>('#gf-dividendOrigin')!;
		sel.value = 'other';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(qs('#gf-otherDividendRatePct')).not.toBeNull());
		await vi.waitFor(() =>
			expect(qs('[data-testid="goal-costs-need"]')?.textContent).toContain('배당 원천징수 세율')
		);
		type('otherDividendRatePct', '25');
		await vi.waitFor(() => expect(qs('[data-testid="goal-costs-need"]')).toBeNull());
		await vi.waitFor(() => expect(qs('[data-testid="goal-waterfall"]')).not.toBeNull());
		sel.value = 'us';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(qs('#gf-otherDividendRatePct')).toBeNull());
		expect(qs('[data-testid="goal-waterfall"]')).not.toBeNull();
	});

	it('비상금 기준 개월 수: 잘못된 값은 그 칸에 안내, 비우면 3개월 기준', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, cash: '4000000', monthlyExpense: '2000000' });
		await vi.waitFor(() =>
			expect(qs('[data-testid="goal-warnings"]')!.textContent).toContain('기준 3개월')
		);
		expect(document.body.textContent).not.toContain('임시');
		for (const bad of ['0', '-1', 'NaN', 'Infinity']) {
			type('emergencyMinMonths', bad);
			await vi.waitFor(() =>
				expect(q('emergencyMinMonths').getAttribute('aria-invalid')).toBe('true')
			);
			expect(qs('#gf-emergencyMinMonths-e')!.textContent).toContain('개월 수');
			// 경고는 사라지지 않고 기본 3개월로 판단
			expect(qs('[data-testid="goal-warnings"]')!.textContent).toContain('기준 3개월');
		}
		type('emergencyMinMonths', '1');
		await vi.waitFor(() => expect(q('emergencyMinMonths').getAttribute('aria-invalid')).toBeNull());
		await vi.waitFor(() =>
			expect(qs('[data-testid="goal-warnings"]')?.textContent ?? '').not.toContain('비상금')
		);
	});

	it('금액이 너무 크면 그 칸에 안내하고 계산하지 않는다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, start: '99999999999999' });
		await vi.waitFor(() => expect(q('start').getAttribute('aria-invalid')).toBe('true'));
		expect(qs('#gf-start-e')!.textContent).toContain('너무 큰');
		expect(kpi('required')).not.toMatch(/^연 \d/);
	});

	it('목표일이 오늘 이전이면 숫자 대신 이유', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, targetDate: '2026-12-01' });
		await vi.waitFor(() =>
			expect(document.body.textContent).toContain('목표일은 오늘보다 뒤여야 해요.')
		);
		expect(kpi('required')).toBe('—');
		expect(document.body.textContent).toContain('목표일은 오늘보다 뒤여야 해요.');
	});

	it('과거 데이터가 준비되면(G8) 확률 범위·판정·과거 기준 경로·출처가 켜진다', async () => {
		await page.viewport(1280, 900);
		await mountEmpty({
			today: TODAY,
			series: ready([
				synthSeries({ key: 'IDX:SP500TR', name: 'S&P 500 TR', n: 466, ret: noisy(2, 0.007, 0.05) }),
				synthSeries({ key: 'FX:USDKRW', name: '원/달러', n: 466, ret: noisy(3, 0.001, 0.02) })
			])
		});
		typeAll({ ...CORE, targetDate: '2031-12-18', targetValue: '100000000' });
		await vi.waitFor(() => expect(kpi('probability')).toMatch(/^(약 \d+%|\d+~\d+%)$/), {
			timeout: 12000
		});
		expect(qs('[data-testid="goal-verdict"]')!.getAttribute('data-kind')).not.toBe('pending');
		expect(qs('[data-testid="goal-history-source"]')!.textContent).toContain('S&P 500 TR');
		expect(qs('[data-testid="goal-history-source"]')!.textContent).toContain(
			'원/달러 환율로 원화 환산'
		);
		expect(qs('[data-testid="goal-fan"]')!.textContent).toContain('과거 데이터 기준');
	});

	it('과거 데이터가 판단 보류면 확률을 숨기고 이유를 보인다', async () => {
		await page.viewport(390, 844);
		await mountEmpty({
			today: TODAY,
			series: ready([
				synthSeries({ key: 'IDX:SP500TR', name: 'S&P 500 TR', n: 90, ret: noisy(2, 0.007, 0.06) })
			])
		});
		typeAll(CORE);
		await vi.waitFor(() => expect(kpi('probability')).toBe('판단 보류'));
		expect(qs('[data-testid="goal-verdict"]')!.getAttribute('data-kind')).toBe('hold');
	});

	it('모바일 390: 가로로 넘치는 칸이 없다 / 모든 입력 높이 ≥ 40', async () => {
		await page.viewport(390, 844);
		await mountEmpty({ today: TODAY });
		typeAll({ ...CORE, ...ASSUME, buyFeePct: '0.015' });
		await vi.waitFor(() => expect(qs('[data-testid="goal-fan"] svg')).not.toBeNull());
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
		for (const el of document.querySelectorAll<HTMLElement>(
			'[data-testid="goal-form"] input.input'
		)) {
			if (el.offsetParent === null) continue;
			expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(390);
			expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
		}
	});
});
