import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import type { SavedPlan } from '$lib/goal/savedPlan';
import GoalPage from './GoalPage.svelte';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

const P_TRACK = '11111111-1111-4111-8111-111111111111';
const P_REV = '22222222-2222-4222-8222-222222222222';
const P_PEND = '33333333-3333-4333-8333-333333333333';
const P_INACT = '44444444-4444-4444-8444-444444444444';

const mkPlan = (
	id: string,
	title: string,
	status: SavedPlan['status'],
	extra: Partial<SavedPlan> = {}
): SavedPlan => ({
	id,
	title,
	status,
	version: 1,
	aiReviewedVersion: status === 'reviewed' || status === 'tracking' ? 1 : null,
	latestCheckAt: status === 'reviewed' || status === 'tracking' ? '2026-12-18' : null,
	updatedAt: '2026-12-18T01:00:00+00:00',
	lockedUntil: null,
	form: {
		...EMPTY_FORM,
		targetDate: '2031-12-31',
		targetValue: '100000000',
		start: '10000000',
		monthly: '1000000'
	},
	rules: { ...EMPTY_RULES },
	instruments: [],
	...extra
});

const FOUR: SavedPlan[] = [
	mkPlan(P_TRACK, '은퇴 1억 목표', 'tracking'),
	mkPlan(P_REV, '내집마련 3억', 'reviewed', {
		form: {
			...EMPTY_FORM,
			targetDate: '2036-12-31',
			targetValue: '300000000',
			start: '20000000',
			monthly: '2000000'
		}
	}),
	mkPlan(P_PEND, '자녀 교육비', 'pending_review'),
	mkPlan(P_INACT, '단기 여행 자금', 'inactive')
];

afterEach(() => {
	vi.restoreAllMocks();
});

describe('G14b 목표 카드 목록 및 4가지 상태 UI', () => {
	it('4가지 상태 라벨·버튼·안내 문구가 정확히 표시된다', async () => {
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await expect.element(page.getByTestId('goal-plan-cards')).toBeVisible();
		await expect.element(page.getByTestId('card-status-' + P_TRACK)).toHaveTextContent('추적중');
		await expect
			.element(page.getByTestId('card-status-' + P_REV))
			.toHaveTextContent('AI 점검 완료');
		await expect
			.element(page.getByTestId('card-status-' + P_PEND))
			.toHaveTextContent('AI 점검 대기중');
		await expect.element(page.getByTestId('card-status-' + P_INACT)).toHaveTextContent('비활성화');

		// tracking: 추적 해제 + 비활성화
		await expect.element(page.getByTestId('card-untrack-' + P_TRACK)).toBeVisible();
		await expect.element(page.getByTestId('card-deactivate-' + P_TRACK)).toBeVisible();
		// reviewed: 추적 시작 + 비활성화
		await expect.element(page.getByTestId('card-track-' + P_REV)).toBeVisible();
		// pending_review: 추적 시작 버튼 없음 + 안내 문구
		expect(document.querySelector('[data-testid="card-track-' + P_PEND + '"]')).toBeNull();
		await expect
			.element(page.getByTestId('goal-card-' + P_PEND))
			.toHaveTextContent('AI 점검 완료 후 추적 가능');
		// inactive: 다시 켜기
		await expect.element(page.getByTestId('card-reactivate-' + P_INACT)).toBeVisible();
		expect(
			document.querySelector('[data-testid="goal-card-' + P_INACT + '"]')?.getAttribute('data-st')
		).toBe('inactive');
	});

	it('AI 점검 완료 카드에서 추적 시작 클릭 시 기존 추적중은 AI 점검 완료로 전환된다', async () => {
		const origFetch = globalThis.fetch.bind(globalThis);
		const calls: string[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('setPlanStatus')) {
				calls.push(url);
				return Promise.resolve(
					new Response(
						JSON.stringify({
							type: 'success',
							status: 200,
							data: { ok: true, id: P_REV, status: 'tracking' }
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					)
				);
			}
			return origFetch(input, init);
		});

		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await expect.element(page.getByTestId('card-track-' + P_REV)).toBeVisible();
		await page.getByTestId('card-track-' + P_REV).click();

		await expect.element(page.getByTestId('card-status-' + P_REV)).toHaveTextContent('추적중');
		await expect
			.element(page.getByTestId('card-status-' + P_TRACK))
			.toHaveTextContent('AI 점검 완료');
		expect(calls).toHaveLength(1);
	});

	it('카드 선택 시 편집기에 반영되고 + 새 목표 추가 클릭 시 미저장 초안으로 전환된다', async () => {
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await expect.element(page.getByTestId('card-select-' + P_REV)).toBeVisible();
		await page.getByTestId('card-select-' + P_REV).click();
		const titleInput = document.querySelector<HTMLInputElement>('#gp-title');
		expect(titleInput?.value).toBe('내집마련 3억');

		await page.getByTestId('goal-new-card-btn').click();
		expect(document.querySelector<HTMLInputElement>('#gp-title')?.value).toBe('새 목표 계획');
		await expect.element(page.getByTestId('goal-plan-save')).toHaveTextContent('계획 저장');
	});

	it('360px 모바일 뷰포트에서 가로 넘침 없고 버튼 터치 영역 >= 44px', async () => {
		await page.viewport(360, 740);
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await expect.element(page.getByTestId('goal-plan-cards')).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
		const btns = [
			...document.querySelectorAll<HTMLButtonElement>('[data-testid="goal-plan-cards"] button')
		];
		expect(btns.length).toBeGreaterThanOrEqual(6);
		for (const b of btns) {
			const rect = b.getBoundingClientRect();
			expect(rect.height).toBeGreaterThanOrEqual(44);
		}
	});
});
