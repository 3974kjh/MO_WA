/** 점검 기록 전체 보기(쌓인 기록 → 점검 기록 선택) + 카드 허브 상태 아이콘·상태 변경 메뉴 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync } from 'svelte';
import GoalPage from './GoalPage.svelte';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import type { SavedPlan } from '$lib/goal/savedPlan';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

const PA = '11111111-1111-4111-8111-111111111111';
const PB = '22222222-2222-4222-8222-222222222222';

const LONG_NOTE =
	'초기 AI 점검 완료(pending_review→reviewed). MDD 15% vs NAVER(-28.67%)/KT(-13.40%) 변동성 정합성, 5종목 ai_exposed=false 태그 누락, monthly_amount=50 단위 및 rules 공란 확인 요청.\n둘째 줄: 규칙 점검은 투자 권유가 아니며 사용자가 직접 확인해야 해요.';

const mkPlan = (id: string, over: Partial<SavedPlan> = {}): SavedPlan => ({
	id,
	title: '목표 ' + id.slice(0, 4),
	version: 2,
	updatedAt: '2026-12-18T12:00:00Z',
	lockedUntil: null,
	status: 'reviewed',
	aiReviewedVersion: 2,
	latestCheckAt: '2026-12-18',
	checkCount: 2,
	form: {
		...EMPTY_FORM,
		targetDate: '2031-12-19',
		targetValue: '100000000',
		start: '10000000',
		monthly: '1000000'
	},
	rules: { ...EMPTY_RULES },
	instruments: [],
	...over
});

const historyPayload = {
	status: 'ready',
	planId: PA,
	checks: {
		items: [
			{
				id: 5,
				planVersion: 1,
				asOf: '2026-12-19',
				kind: 'thesis',
				kindLabel: '분기 논지 점검',
				sourceLabel: '직접 점검',
				summary: '점검 결과가 기록됐어요.',
				note: null,
				createdAtKst: '2026-12-19 10:00',
				result: {}
			},
			{
				id: 4,
				planVersion: 2,
				asOf: '2026-12-18',
				kind: 'daily',
				kindLabel: '일일 점검',
				sourceLabel: 'AI 점검',
				summary:
					'목표(2027-09-17 실질 총수익률 10%, MDD 15%) 대비 현재 보유 변동성·AI 노출 태그·월 적립금 단위·규칙 공란 점검 필요',
				note: LONG_NOTE,
				createdAtKst: '2026-12-18 09:00',
				result: {
					verdict: 'review',
					metrics: { mdd_limit_pct: 15 },
					action: 'rules 공란 확인 요청'
				}
			}
		],
		total: 2,
		hasMore: false
	},
	revisions: { items: [], total: 0, hasMore: false },
	thesisItems: []
};

let fetchSpy: ReturnType<typeof vi.spyOn>;
let statusCalls: { planId: string; action: string }[] = [];

beforeEach(() => {
	window.history.replaceState({}, '', '/goal');
	statusCalls = [];
	fetchSpy = vi
		.spyOn(window, 'fetch')
		.mockImplementation(async (input: unknown, init?: RequestInit) => {
			const url = String(input);
			if (url.includes('/goal/history/')) {
				return new Response(JSON.stringify(historyPayload), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}
			if (url.includes('?/setPlanStatus') && init?.body instanceof FormData) {
				const planId = String(init.body.get('planId'));
				const action = String(init.body.get('action'));
				statusCalls.push({ planId, action });
				const status =
					action === 'track' ? 'tracking' : action === 'deactivate' ? 'inactive' : 'reviewed';
				return new Response(
					JSON.stringify({
						type: 'success',
						status: 200,
						data: {
							ok: true,
							id: planId,
							status,
							savedPlans: [
								mkPlan(PA, { title: '내 집 마련', status }),
								mkPlan(PB, { title: '은퇴 자금', status: 'pending_review' })
							]
						}
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			return new Response('{}', { status: 404 });
		});
});

afterEach(() => {
	fetchSpy.mockRestore();
});

const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);

async function openDetailHistory() {
	render(GoalPage, {
		savedPlan: { status: 'ready', plan: mkPlan(PA, { title: '내 집 마련' }) },
		savedPlans: [mkPlan(PA, { title: '내 집 마련' })],
		today: '2026-12-19'
	});
	q<HTMLButtonElement>('[data-testid="goal-card-open-' + PA + '"]')!.click();
	flushSync();
	await vi.waitFor(
		() => expect(document.querySelectorAll('[data-testid="goal-check-open"]').length).toBe(2),
		{ timeout: 3000 }
	);
}

describe('점검 기록 전체 보기', () => {
	it('항목을 누르면 전체 작성본 모달이 열리고, 닫기 버튼·ESC로 닫힌다', async () => {
		await page.viewport(390, 844);
		await openDetailHistory();
		const items = document.querySelectorAll<HTMLButtonElement>('[data-testid="goal-check-open"]');
		expect(items[1].tagName).toBe('BUTTON');
		expect(items[1].getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		items[1].click();
		flushSync();
		const dlg = q<HTMLDialogElement>('[data-testid="goal-check-dialog"]')!;
		expect(dlg.open).toBe(true);
		const head = dlg.querySelector('.chk-meta')!.textContent!;
		expect(head).toContain('2026-12-18');
		expect(head).toContain('AI 점검');
		expect(head).toContain('일일 점검');
		expect(head).toContain('v2 기준');
		// 원문 전체(줄바꿈 포함) 노출
		expect(q('[data-testid="goal-check-full-note"]')!.textContent).toBe(LONG_NOTE);
		expect(q('[data-testid="goal-check-full-summary"]')!.textContent).toContain(
			'규칙 공란 점검 필요'
		);
		const result = q('[data-testid="goal-check-full-result"]')!.textContent!;
		expect(result).toContain('판단');
		expect(result).toContain('검토 필요');
		expect(result).toContain('mdd_limit_pct');
		expect(result).toContain('조치');
		const close = q<HTMLButtonElement>('[data-testid="goal-check-close"]')!;
		const cr = close.getBoundingClientRect();
		expect(cr.width).toBeGreaterThanOrEqual(44);
		expect(cr.height).toBeGreaterThanOrEqual(44);
		close.click();
		flushSync();
		expect(dlg.open).toBe(false);
		expect(document.activeElement).toBe(items[1]);

		// 다시 열고 ESC
		items[1].click();
		flushSync();
		expect(dlg.open).toBe(true);
		dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
		flushSync();
		expect(dlg.open).toBe(false);
	});

	it('노트·상세가 없는 기록은 요약과 안내만 보여 준다', async () => {
		await openDetailHistory();
		document.querySelectorAll<HTMLButtonElement>('[data-testid="goal-check-open"]')[0].click();
		flushSync();
		const dlg = q<HTMLDialogElement>('[data-testid="goal-check-dialog"]')!;
		expect(dlg.open).toBe(true);
		expect(dlg.textContent).toContain('직접 점검');
		expect(dlg.textContent).toContain('추가로 작성된 내용이 없어요');
	});
});

describe('카드 허브: 점선 새 목표 카드 · 상태 아이콘 메뉴', () => {
	it('첫 타일은 점선 새 목표 카드이고 누르면 새 목표로 간다', async () => {
		await page.viewport(390, 844);
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: mkPlan(PA) },
			savedPlans: [mkPlan(PA), mkPlan(PB)],
			today: '2026-12-19'
		});
		const grid = q('[data-testid="goal-card-grid"]')!;
		const first = grid.firstElementChild as HTMLElement;
		expect(first.getAttribute('data-testid')).toBe('goal-new-btn');
		expect(getComputedStyle(first).borderTopStyle).toBe('dashed');
		first.click();
		flushSync();
		expect(location.search).toContain('mode=new');
	});

	it('카드 본문(우하단 아이콘 위치 포함) 한 번 클릭으로 상세 진입', async () => {
		await page.viewport(390, 844);
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: mkPlan(PA, { title: '내 집 마련' }) },
			savedPlans: [mkPlan(PA, { title: '내 집 마련' })],
			today: '2026-12-19'
		});
		const card = q<HTMLElement>('[data-testid="goal-card-' + PA + '"]')!;
		const icon = card.querySelector('.gc-detail-ic')!;
		expect(card.querySelector('.gc-chev')).toBeNull();
		const r = icon.getBoundingClientRect();
		const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		expect(hit?.getAttribute('data-testid')).toBe('goal-card-open-' + PA);
		(hit as HTMLElement).click();
		flushSync();
		expect(q('[data-testid="goal-detail"]')).not.toBeNull();
		expect(location.search).toContain('id=' + PA);
	});

	it('상태 아이콘을 누르면 상세로 가지 않고 상태 메뉴가 열리며, 선택하면 카드가 갱신된다', async () => {
		await page.viewport(390, 844);
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: mkPlan(PA, { title: '내 집 마련' }) },
			savedPlans: [
				mkPlan(PA, { title: '내 집 마련', status: 'reviewed' }),
				mkPlan(PB, { title: '은퇴 자금', status: 'pending_review' })
			],
			today: '2026-12-19'
		});
		const stBtn = q<HTMLButtonElement>('[data-testid="goal-card-status-' + PA + '"]')!;
		const sr = stBtn.getBoundingClientRect();
		expect(sr.width).toBeGreaterThanOrEqual(44);
		expect(sr.height).toBeGreaterThanOrEqual(44);
		const top = document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
		expect(stBtn.contains(top)).toBe(true);
		stBtn.click();
		flushSync();
		expect(q('[data-testid="goal-detail"]')).toBeNull();
		const dlg = q<HTMLDialogElement>('[data-testid="goal-card-status-dialog"]')!;
		expect(dlg.open).toBe(true);
		expect(q('[data-testid="goal-card-status-action-track"]')).not.toBeNull();
		expect(q('[data-testid="goal-card-status-action-deactivate"]')).not.toBeNull();
		q<HTMLButtonElement>('[data-testid="goal-card-status-action-track"]')!.click();
		await vi.waitFor(() => expect(dlg.open).toBe(false), { timeout: 3000 });
		flushSync();
		expect(statusCalls).toEqual([{ planId: PA, action: 'track' }]);
		expect(q('[data-testid="goal-card-' + PA + '"]')!.getAttribute('data-st')).toBe('tracking');
		expect(q('[data-testid="goal-hub"]')).not.toBeNull();

		// pending_review: 추적 전환 없음, 비활성화만
		q<HTMLButtonElement>('[data-testid="goal-card-status-' + PB + '"]')!.click();
		flushSync();
		expect(dlg.open).toBe(true);
		expect(q('[data-testid="goal-card-status-action-track"]')).toBeNull();
		expect(q('[data-testid="goal-card-status-action-deactivate"]')).not.toBeNull();
		q<HTMLButtonElement>('[data-testid="goal-card-status-cancel"]')!.click();
		flushSync();
		expect(dlg.open).toBe(false);
	});
});
