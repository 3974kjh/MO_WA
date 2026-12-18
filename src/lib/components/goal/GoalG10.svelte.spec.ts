/** G10: 분기 잠금(배너·사유·구분), 논지 점검, 급락 비교 — 360/390px, 44px 누름 칸 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync, tick } from 'svelte';
import GoalPage from './GoalPage.svelte';
import ThesisCheck from './ThesisCheck.svelte';
import DropCompare from './DropCompare.svelte';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import type { SavedPlan, SavedPlanState } from '$lib/goal/savedPlan';
import type { HoldingChoice } from '$lib/goal/view';
import { ready, synthSeries } from '$lib/goal/sim/testSeries';

const PID = '11111111-1111-4111-8111-111111111111';
const HOLD: HoldingChoice[] = [
	{ id: 'h1', name: '알파벳', ticker: 'GOOGL', currency: 'USD', valueKrw: 7_000_000 }
];
const plan = (over: Partial<SavedPlan> = {}): SavedPlan => ({
	id: PID,
	version: 3,
	updatedAt: '2026-12-18T01:00:00+00:00',
	lockedUntil: null,
	title: '적립 계획',
	form: {
		...EMPTY_FORM,
		assetClass: 'overseas_stock',
		holdingId: 'h1',
		targetDate: '2036-12-31',
		targetValue: '500000000',
		start: '10000000',
		monthly: '1000000'
	},
	rules: { ...EMPTY_RULES, refPrice: '270', tiers: [{ drop: '10', extra: '50' }] },
	instruments: [
		{ holdingId: 'h1', name: '알파벳', ticker: 'GOOGL', currency: 'USD', aiExposed: false }
	],
	...over
});
const ready_ = (p: SavedPlan): SavedPlanState => ({ status: 'ready', plan: p });
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const actionRes = (type: 'success' | 'failure', status: number, data: unknown) =>
	new Response(JSON.stringify({ type, status, data }), {
		headers: { 'content-type': 'application/json' }
	});
const typeIn = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
	el.value = v;
	el.dispatchEvent(new Event('input', { bubbles: true }));
	flushSync();
};
const settle = async () => {
	for (let i = 0; i < 4; i++) {
		await new Promise((r) => setTimeout(r, 30));
		flushSync();
		await tick();
	}
};
const save = () => q<HTMLButtonElement>('[data-testid="goal-save-btn"]');

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
	await page.viewport(390, 844);
	fetchSpy = vi.spyOn(window, 'fetch');
});
afterEach(() => {
	fetchSpy.mockRestore();
	document.body.innerHTML = '';
});

describe('분기 잠금(G10 · §35)', () => {
	it('잠금 중: 전략 변경(월 적립 늘리기)은 저장 비활성·잠금 안내·사유 칸 없음', () => {
		render(GoalPage, {
			initialView: 'edit',
			holdings: HOLD,
			savedPlan: ready_(plan({ lockedUntil: '2027-01-01' })),
			today: '2026-12-18'
		});
		typeIn(q<HTMLInputElement>('#gb-monthly'), '150');
		expect(q('[data-testid="goal-save-disabled-reason"]').textContent).toContain('2027-01-01');
		expect(document.querySelector('[data-testid="goal-change-reason"]')).toBeNull();
		expect(save().getAttribute('aria-disabled')).toBe('true');
	});
	it('잠금 중 위험 줄이기(월 적립 줄이기): 사유를 적어야 저장, 사유가 본문에 실리고 잠금은 그대로', async () => {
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
				updatedAt: '2026-12-18T02:00:00Z',
				lockedUntil: '2027-01-01',
				changeKind: 'conservative'
			});
		});
		render(GoalPage, {
			initialView: 'edit',
			holdings: HOLD,
			savedPlan: ready_(plan({ lockedUntil: '2027-01-01' })),
			today: '2026-12-18'
		});
		typeIn(q<HTMLInputElement>('#gb-monthly'), '50');
		expect(save().getAttribute('aria-disabled')).toBe('true');
		typeIn(q<HTMLInputElement>('[data-testid="goal-change-reason"]'), '   ');
		expect(save().getAttribute('aria-disabled')).toBe('true');
		typeIn(q<HTMLInputElement>('[data-testid="goal-change-reason"]'), '지출 증가');
		expect(save().getAttribute('aria-disabled')).toBe('false');
		save().click();
		await vi.waitFor(() => expect(document.body.textContent).toContain('저장 완료 (v4)'), {
			timeout: 10_000
		});
		const saveCall = fetchSpy.mock.calls.find((c: unknown[]) =>
			String(c[0]).includes('savePlan')
		) as [string, RequestInit];
		const body = JSON.parse(String((saveCall[1].body as FormData).get('plan')));
		expect(body).toMatchObject({ id: PID, version: 3, reason: '지출 증가' });
		expect(document.querySelector('[data-testid="goal-change-reason"]')).toBeNull();
	});
	it('잠금 아님 + 전략 변경: 사유 입력 후 저장 성공 및 인라인 피드백 표시', async () => {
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
				updatedAt: '2026-12-18T02:00:00Z',
				lockedUntil: '2027-01-01',
				changeKind: 'strategy_change'
			});
		});
		render(GoalPage, {
			initialView: 'edit',
			holdings: HOLD,
			savedPlan: ready_(plan()),
			today: '2026-12-18'
		});
		typeIn(q<HTMLInputElement>('#gb-monthly'), '150');
		typeIn(q<HTMLInputElement>('[data-testid="goal-change-reason"]'), '연봉 인상');
		save().click();
		await vi.waitFor(() => expect(document.body.textContent).toContain('저장 완료 (v4)'), {
			timeout: 10_000
		});
	});
	it('잠금 중 이름만 바꾸면 기록 수정: 사유 없이 저장 가능, 423이 오면 서버 메시지를 보여 준다', async () => {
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
			return actionRes('failure', 423, {
				code: 'LOCKED',
				message: '전략은 2027-01-01(KST)부터 바꿀 수 있어요.',
				lockedUntil: '2027-01-01'
			});
		});
		render(GoalPage, {
			initialView: 'edit',
			holdings: HOLD,
			savedPlan: ready_(plan({ lockedUntil: '2027-01-01' })),
			today: '2026-12-18'
		});
		typeIn(q<HTMLInputElement>('#gb-title'), '새 이름');
		expect(document.querySelector('[data-testid="goal-change-reason"]')).toBeNull();
		expect(save().getAttribute('aria-disabled')).toBe('false');
		save().click();
		await vi.waitFor(
			() => expect(document.body.textContent).toContain('2027-01-01(KST)부터 바꿀 수'),
			{ timeout: 10_000 }
		);
	});
});

describe('논지 점검(G10)', () => {
	const st = { status: 'ready' as const, planId: PID, items: [] };
	const pick = (k: string, v: string) => {
		q<HTMLInputElement>('[data-testid="goal-thesis-' + k + '-' + v + '"]').click();
		flushSync();
	};
	it('모두 예 → 적립 유지, 아니요 하나 → 추가 적립 일시 중지 권고 + 노트 필수', () => {
		render(ThesisCheck, { thesis: st });
		const btn = q<HTMLButtonElement>('[data-testid="goal-thesis-save"]');
		expect(btn.disabled).toBe(true);
		pick('core', 'yes');
		pick('finance', 'yes');
		pick('premise', 'yes');
		expect(q('[data-testid="goal-thesis-outcome"]').textContent).toContain('적립 유지');
		expect(btn.disabled).toBe(false);
		pick('finance', 'no');
		expect(q('[data-testid="goal-thesis-outcome"]').textContent).toContain(
			'추가 적립 일시 중지 권고'
		);
		expect(btn.disabled).toBe(true);
		typeIn(q<HTMLTextAreaElement>('[data-testid="goal-thesis-note"]'), '부채 급증');
		expect(btn.disabled).toBe(false);
	});
	it('기록: ref(uuid)와 함께 보내고, 성공하면 지난 점검에 바로 보인다', async () => {
		fetchSpy.mockResolvedValue(
			actionRes('success', 200, {
				ok: true,
				item: { id: 9, asOf: '2026-12-18', outcome: 'keep', answers: {}, note: null, byBot: false }
			})
		);
		render(ThesisCheck, {
			thesis: {
				...st,
				items: [
					{
						id: 1,
						asOf: '2026-09-30',
						outcome: 'pause_extra',
						answers: {},
						note: '이전 메모',
						byBot: true
					}
				]
			}
		});
		pick('core', 'yes');
		pick('finance', 'yes');
		pick('premise', 'yes');
		q<HTMLButtonElement>('[data-testid="goal-thesis-save"]').click();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1), { timeout: 10_000 });
		await vi.waitFor(() => expect(document.body.textContent).toContain('점검을 기록했어요'), {
			timeout: 10_000
		});
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(String(url)).toContain('?/thesisCheck');
		const body = JSON.parse(String((init.body as FormData).get('thesis')));
		expect(body).toMatchObject({
			planId: PID,
			answers: { core: 'yes', finance: 'yes', premise: 'yes' }
		});
		expect(body.ref).toMatch(/^[0-9a-f-]{36}$/);
		const hist = q('[data-testid="goal-thesis-history"]').textContent ?? '';
		expect(hist.indexOf('2026-12-18')).toBeLessThan(hist.indexOf('2026-09-30'));
		expect(hist).toContain('봇 기록');
		expect(hist).toContain('이전 메모');
	});
	it('준비 전·계획 없음은 안내만(입력 없음)', () => {
		render(ThesisCheck, { thesis: { status: 'unavailable' } });
		expect(q('[data-testid="goal-thesis-state"]').textContent).toContain('준비 중');
		expect(document.querySelector('[data-testid="goal-thesis-save"]')).toBeNull();
	});
});

describe('급락 비교(G10)', () => {
	const R = [-0.1, -0.1, -0.15, 0.2, 0.2, 0.2];
	const s = synthSeries({
		key: 'US:GOOGL',
		name: '알파벳',
		n: R.length,
		ret: (i) => R[i],
		last: '2026-06'
	});
	it('시계열이 없으면 데이터 준비 중(숫자 없음)', () => {
		render(DropCompare, { series: { status: 'unavailable' } });
		expect(q('[data-testid="goal-drop-state"]').textContent).toContain('데이터 준비 중');
		expect(document.querySelector('[data-testid="goal-drop-table"]')).toBeNull();
	});
	it('15% 미만 하락뿐이면 급락 없음 안내', () => {
		const flat = synthSeries({ key: 'US:X', n: 6, ret: () => 0.01, last: '2026-06' });
		render(DropCompare, { series: ready([flat]) });
		expect(q('[data-testid="goal-drop-state"]').textContent).toContain('15% 이상 급락이 없어요');
	});
	it('실제 수준값으로 두 길 비교: 오르면 빨강(up), 내리면 파랑(down), 매도·재매수 달 표시', async () => {
		render(DropCompare, { series: ready([s]) });
		await settle();
		const hold = q('[data-testid="goal-drop-hold"]');
		const sell = q('[data-testid="goal-drop-sell"]');
		expect(hold.textContent).toContain('+19.0%');
		expect(sell.textContent).toContain('-31.1%');
		expect(hold.querySelector('td.up')).not.toBeNull();
		expect(sell.querySelector('td.down')).not.toBeNull();
		const up = getComputedStyle(hold.querySelector('td.up')!).color;
		const down = getComputedStyle(sell.querySelector('td.down')!).color;
		expect(up).not.toBe(down);
		expect(q('[data-testid="goal-drop-note"]').textContent).toContain(
			'2026-03 매도, 2026-06 예전 고점 회복 때 재매수'
		);
		// 기준을 30%로 올려도 같은 바닥(−31.2%)이라 매도는 그대로, 40%는 선택지에 없다
		const btns = qa('[data-testid="goal-drop-trigger"] button');
		expect(btns.map((b) => b.textContent?.trim())).toEqual(['−15%', '−20%', '−30%']);
		expect(btns[1].getAttribute('aria-pressed')).toBe('true');
		// 15%로 낮추면 81(−19%)인 2026-02에 더 일찍 판다 — 매도 달이 바뀌고 표도 다시 계산
		btns[0].click();
		flushSync();
		expect(q('[data-testid="goal-drop-note"]').textContent).toContain('2026-02 매도');
	});
});

describe('모바일 360/390px', () => {
	for (const w of [360, 390])
		it(w + 'px: 가로로 넘치지 않고 새 누름 칸은 44px 이상', async () => {
			await page.viewport(w, 800);
			const R = [-0.1, -0.1, -0.15, 0.2, 0.2, 0.2];
			render(GoalPage, {
				initialView: 'edit',
				initialOpenAdvanced: true,
				holdings: HOLD,
				savedPlan: ready_(plan({ lockedUntil: '2027-01-01' })),
				today: '2026-12-18',
				series: ready([synthSeries({ key: 'US:GOOGL', n: 6, ret: (i) => R[i], last: '2026-06' })]),
				thesis: { status: 'ready', planId: PID, items: [] }
			});
			await vi.waitFor(() =>
				expect(document.querySelector('[data-testid="goal-thesis-save"]')).not.toBeNull()
			);
			typeIn(q<HTMLInputElement>('#gb-monthly'), '50');
			await settle();
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(w);
			const targets = [
				...qa('[data-testid="goal-change-reason"]'),
				...qa('.opt'),
				q('[data-testid="goal-thesis-save"]'),
				...qa('[data-testid="goal-drop"] .chip')
			];
			expect(targets.length).toBeGreaterThanOrEqual(8);
			for (const t of targets) {
				const r = t.getBoundingClientRect();
				expect(r.height, t.className + ' ' + (t.dataset.testid ?? '')).toBeGreaterThanOrEqual(44);
				expect(r.width).toBeGreaterThanOrEqual(44);
				expect(r.right).toBeLessThanOrEqual(w);
			}
		});
});
