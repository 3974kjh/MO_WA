/** G5 계획 저장·적립 규칙 + G8 후속(L-2 출처 위치, L-3 고를 때 시계열 받기) */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync, tick } from 'svelte';
import GoalPage from './GoalPage.svelte';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import type { SavedPlan, SavedPlanState } from '$lib/goal/savedPlan';
import type { HoldingChoice } from '$lib/goal/view';
import { noisy, ready, synthSeries } from '$lib/goal/sim/testSeries';

const PID = '11111111-1111-4111-8111-111111111111';
const HOLD: HoldingChoice[] = [
	{ id: 'h1', name: '삼성전자', ticker: '005930', currency: 'KRW', valueKrw: 7_000_000 },
	{ id: 'h2', name: '엔비디아', ticker: 'NVDA', currency: 'USD', valueKrw: 3_000_000 }
];
const plan = (over: Partial<SavedPlan> = {}): SavedPlan => ({
	id: PID,
	version: 3,
	updatedAt: '2026-12-18T01:00:00+00:00',
	lockedUntil: null,
	title: '노후 계획',
	form: {
		...EMPTY_FORM,
		assetClass: 'domestic_stock',
		holdingId: 'h1',
		targetDate: '2036-12-31',
		targetValue: '500000000',
		start: '10000000',
		monthly: '1000000'
	},
	rules: { ...EMPTY_RULES, refPrice: '100', tiers: [{ drop: '10', extra: '50' }] },
	instruments: [
		{ holdingId: 'h1', name: '삼성전자', ticker: '005930', currency: 'KRW', aiExposed: false },
		{ holdingId: 'h2', name: '엔비디아', ticker: 'NVDA', currency: 'USD', aiExposed: true }
	],
	...over
});
const ready_ = (p: SavedPlan): SavedPlanState => ({ status: 'ready', plan: p });
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const actionRes = (type: 'success' | 'failure', status: number, data: unknown) =>
	new Response(JSON.stringify({ type, status, data }), {
		headers: { 'content-type': 'application/json' }
	});
const settle = async () => {
	for (let i = 0; i < 6; i++) {
		await new Promise((r) => setTimeout(r, 30));
		flushSync();
		await tick();
	}
};

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
	await page.viewport(390, 844);
	fetchSpy = vi.spyOn(window, 'fetch');
});
afterEach(() => {
	fetchSpy.mockRestore();
	document.body.innerHTML = '';
});

describe('계획 저장(G5 · §35)', () => {
	it('표가 없으면(마이그레이션 전) 저장 버튼은 비활성이고 준비 중 안내, 계산 화면은 그대로', () => {
		render(GoalPage, { initialView: 'new', holdings: HOLD });
		expect(
			q<HTMLButtonElement>('[data-testid="goal-save-btn"]').getAttribute('aria-disabled')
		).toBe('true');
		expect(q('[data-testid="goal-save-disabled-reason"]').textContent).toContain('준비 중');
		expect(document.querySelector('[data-testid="goal-kpi-required"]')).not.toBeNull();
	});
	it('저장된 계획으로 시작: 이름·입력·규칙이 그대로, 바뀐 칸이 없으면 저장 비활성', async () => {
		render(GoalPage, {
			initialView: 'edit',
			initialOpenAdvanced: true,
			holdings: HOLD,
			savedPlan: ready_(plan())
		});
		await vi.waitFor(() => expect(document.querySelector('#gr-refPrice')).not.toBeNull());
		expect(q<HTMLInputElement>('#gb-title').value).toBe('노후 계획');
		expect(q<HTMLInputElement>('#gf-monthly').value).toBe('1000000');
		expect(q<HTMLInputElement>('#gr-refPrice').value).toBe('100');
		expect(q('[data-testid="goal-save-disabled-reason"]').textContent).toContain(
			'바뀐 내용이 없어요'
		);
		expect(
			q<HTMLButtonElement>('[data-testid="goal-save-btn"]').getAttribute('aria-disabled')
		).toBe('true');
	});
	it('고치고 저장하면 읽은 버전으로 보내고, 성공하면 버전만 올린다(입력은 그대로)', async () => {
		fetchSpy.mockImplementation(async (input: unknown) => {
			if (String(input).includes('/goal/history/')) {
				return new Response(
					JSON.stringify({
						status: 'unavailable',
						planId: PID,
						checks: { items: [], total: 0, hasMore: false },
						revisions: { items: [], total: 0, hasMore: false },
						thesisItems: []
					}),
					{ status: 200 }
				);
			}
			return actionRes('success', 200, {
				ok: true,
				id: PID,
				version: 4,
				updatedAt: '2026-12-18T02:00:00Z'
			});
		});
		render(GoalPage, { initialView: 'edit', holdings: HOLD, savedPlan: ready_(plan()) });
		const t = q<HTMLInputElement>('#gb-title');
		t.value = '노후 계획 2';
		t.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		const btn = q<HTMLButtonElement>('[data-testid="goal-save-btn"]');
		expect(btn.getAttribute('aria-disabled')).toBe('false');
		btn.click();
		await vi.waitFor(() => expect(document.body.textContent).toContain('저장 완료 (v4)'), {
			timeout: 10_000
		});
		const saveCall = fetchSpy.mock.calls.find((c: unknown[]) =>
			String(c[0]).includes('savePlan')
		) as [string, RequestInit];
		const body = JSON.parse(String((saveCall[1].body as FormData).get('plan')));
		expect(body).toMatchObject({ id: PID, version: 3, draft: { title: '노후 계획 2' } });
		expect(
			body.draft.instruments.find((i: { holdingId: string }) => i.holdingId === 'h2').aiExposed
		).toBe(true);
		expect(t.value).toBe('노후 계획 2');
		expect(btn.getAttribute('aria-disabled')).toBe('true');
	});
	it('409: 최신 계획으로 다시 채우고 알린다(내 버전으로 덮어쓰지 않음)', async () => {
		fetchSpy.mockImplementation(async (input: unknown) => {
			if (String(input).includes('/goal/history/')) {
				return new Response(
					JSON.stringify({
						status: 'unavailable',
						planId: PID,
						checks: { items: [], total: 0, hasMore: false },
						revisions: { items: [], total: 0, hasMore: false },
						thesisItems: []
					}),
					{ status: 200 }
				);
			}
			return actionRes('failure', 409, {
				code: 'CONFLICT',
				message: '다른 곳에서 계획이 먼저 바뀌었어요.',
				savedPlan: ready_(plan({ version: 5, title: '다른 탭 계획' }))
			});
		});
		render(GoalPage, { initialView: 'edit', holdings: HOLD, savedPlan: ready_(plan()) });
		const t = q<HTMLInputElement>('#gb-title');
		t.value = '내 수정';
		t.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		q<HTMLButtonElement>('[data-testid="goal-save-btn"]').click();
		await vi.waitFor(() => expect(t.value).toBe('다른 탭 계획'), { timeout: 10_000 });
		await settle();
		expect(document.body.textContent).toContain('먼저 바뀌었어요');
		expect(
			q<HTMLButtonElement>('[data-testid="goal-save-btn"]').getAttribute('aria-disabled')
		).toBe('true');
	});
	it('필수 칸이 비면 저장할 수 없고 이유를 보여 준다', () => {
		render(GoalPage, { initialView: 'new', holdings: HOLD, savedPlan: { status: 'none' } });
		expect(
			q<HTMLButtonElement>('[data-testid="goal-save-btn"]').getAttribute('aria-disabled')
		).toBe('true');
		expect(q('[data-testid="goal-save-disabled-reason"]').textContent).toContain('목표 이름');
	});
});

describe('적립 규칙(G5)', () => {
	it('현재가가 기준가 10% 아래면 월 적립의 50% 추가, 비중·AI 노출은 평가금액으로', async () => {
		render(GoalPage, {
			initialView: 'edit',
			initialOpenAdvanced: true,
			holdings: HOLD,
			savedPlan: ready_(plan())
		});
		await vi.waitFor(() => expect(document.querySelector('#gr-price')).not.toBeNull());
		await vi.waitFor(() => expect(document.querySelector('#gr-price')).not.toBeNull());
		await settle();
		const p = q<HTMLInputElement>('#gr-price');
		p.value = '88';
		p.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		const d = q('[data-testid="goal-rule-decision"]').textContent ?? '';
		expect(d).toContain('이번 달 매수');
		expect(d).toContain('추가');
		expect(d).toContain('비중 70%');
		expect(d).toContain('AI 관련 30%');
	});
	it('AI 노출 상한에 닿으면 추가 매수를 멈추고 알린다', async () => {
		render(GoalPage, {
			initialView: 'edit',
			initialOpenAdvanced: true,
			holdings: HOLD,
			savedPlan: ready_(
				plan({
					form: { ...plan().form, holdingId: 'h2' },
					rules: {
						...EMPTY_RULES,
						refPrice: '100',
						tiers: [{ drop: '10', extra: '50' }],
						maxAi: '20'
					}
				})
			)
		});
		await vi.waitFor(() => expect(document.querySelector('#gr-price')).not.toBeNull());
		await settle();
		const p = q<HTMLInputElement>('#gr-price');
		p.value = '80';
		p.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		expect(q('[data-testid="goal-rule-decision"]').textContent).toContain('AI 노출 상한');
	});
	it('평가금액을 모르는 종목이 있으면 비중 모름 → 보수적으로 멈춤', async () => {
		render(GoalPage, {
			initialView: 'edit',
			initialOpenAdvanced: true,
			holdings: [HOLD[0], { ...HOLD[1], valueKrw: null }],
			savedPlan: ready_(
				plan({
					rules: {
						...EMPTY_RULES,
						refPrice: '100',
						tiers: [{ drop: '10', extra: '50' }],
						maxWeight: '50'
					}
				})
			)
		});
		await vi.waitFor(() => expect(document.querySelector('#gr-price')).not.toBeNull());
		await settle();
		const p = q<HTMLInputElement>('#gr-price');
		p.value = '80';
		p.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		const d = q('[data-testid="goal-rule-decision"]').textContent ?? '';
		expect(d).toContain('비중 모름');
		expect(d).toContain('비중을 알 수 없어요');
	});
});

describe('G8 후속', () => {
	it('L-2: 모든 시리즈가 보류이고 가정이 비어도 출처 기록은 경로 차트 밖에 보인다', async () => {
		const short = synthSeries({
			key: 'IDX:KOSPI',
			name: '코스피',
			n: 60,
			ret: noisy(2, 0.007, 0.06)
		});
		render(GoalPage, {
			initialView: 'edit',
			initialOpenAdvanced: true,
			holdings: HOLD,
			series: ready([short]),
			savedPlan: ready_(plan({ form: { ...plan().form, holdingId: '' } }))
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-history-source"]')).not.toBeNull()
		);
		const src = q('[data-testid="goal-history-source"]');
		expect(src).not.toBeNull();
		expect(src.closest('.card')).toBeNull();
	});
	it('L-3: 종목을 고르면 그 종목 시계열만 받는다(onRequest에 있을 때만, 한 번)', async () => {
		fetchSpy.mockResolvedValue(new Response('{}', { status: 404 }));
		render(GoalPage, {
			initialView: 'edit',
			holdings: HOLD,
			series: { status: 'ready', asOf: '2026-12-18', series: [], onRequest: ['KRX:005930'] },
			savedPlan: ready_(plan())
		});
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled(), { timeout: 10_000 });
		await settle();
		const urls = fetchSpy.mock.calls
			.map((c: unknown[]) => String(c[0]))
			.filter((u: string) => !u.includes('/goal/history/'));
		expect(urls).toEqual(['/goal/series/KRX%3A005930']);
	});
});
