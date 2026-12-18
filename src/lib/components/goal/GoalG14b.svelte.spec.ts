import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => {
	window.history.replaceState({}, '', '/goal');
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('G14b · §35 목표 카드 허브 및 4가지 상태 UI', () => {
	it('4가지 상태 라벨이 허브 카드에 표시되고, 상세 상태 줄에 상태별 동작 버튼이 표시된다', async () => {
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await expect.element(page.getByTestId('goal-hub')).toBeVisible();
		await expect.element(page.getByTestId('goal-card-' + P_TRACK)).toHaveTextContent('추적중');
		await expect.element(page.getByTestId('goal-card-' + P_REV)).toHaveTextContent('AI 점검 완료');
		await expect
			.element(page.getByTestId('goal-card-' + P_PEND))
			.toHaveTextContent('AI 점검 대기중');
		await expect.element(page.getByTestId('goal-card-' + P_INACT)).toHaveTextContent('비활성화');
		expect(
			document.querySelector('[data-testid="goal-card-' + P_INACT + '"]')?.getAttribute('data-st')
		).toBe('inactive');

		// pending_review 카드 열기 → 추적 시작 버튼 없음 + 안내 문구
		await page.getByTestId('goal-card-open-' + P_PEND).click();
		await expect.element(page.getByTestId('goal-status-bar')).toBeVisible();
		await expect
			.element(page.getByTestId('goal-status-bar'))
			.toHaveTextContent('AI 점검 완료 후 추적 가능');
		expect(document.querySelector('[data-testid="goal-status-track"]')).toBeNull();
		await expect.element(page.getByTestId('goal-status-deactivate')).toBeVisible();
	});

	it('AI 점검 완료 카드 상세에서 추적 시작 클릭 시 기존 추적중은 AI 점검 완료로 전환된다', async () => {
		const calls: string[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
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
			return Promise.resolve(
				new Response(
					JSON.stringify({
						status: 'ready',
						planId: P_REV,
						checks: { items: [], total: 0, hasMore: false },
						revisions: { items: [], total: 0, hasMore: false },
						thesisItems: []
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
			);
		});

		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await page.getByTestId('goal-card-open-' + P_REV).click();
		await expect.element(page.getByTestId('goal-status-track')).toBeVisible();
		await page.getByTestId('goal-status-track').click();

		await expect.element(page.getByTestId('goal-detail-status')).toHaveTextContent('추적중');
		expect(calls).toHaveLength(1);

		// 목록으로 돌아오면 기존 추적중은 AI 점검 완료로 변경됨
		await page.getByTestId('goal-back-btn').click();
		await expect.element(page.getByTestId('goal-card-' + P_REV)).toHaveTextContent('추적중');
		await expect
			.element(page.getByTestId('goal-card-' + P_TRACK))
			.toHaveTextContent('AI 점검 완료');
	});

	it('카드 선택 시 상세 편집기로 전환되고 + 새 목표 클릭 시 신규 초안으로 전환된다', async () => {
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await page.getByTestId('goal-card-open-' + P_REV).click();
		const titleInput = document.querySelector<HTMLInputElement>('#gb-title');
		expect(titleInput?.value).toBe('내집마련 3억');

		await page.getByTestId('goal-back-btn').click();
		await expect.element(page.getByTestId('goal-new-btn')).toBeVisible();
		await page.getByTestId('goal-new-btn').click();
		expect(document.querySelector<HTMLInputElement>('#gb-title')?.value).toBe('');
		await expect.element(page.getByTestId('goal-save-btn')).toHaveTextContent('목표 저장');
	});

	it('360px 모바일 뷰포트에서 가로 넘침 없고 버튼 터치 영역 >= 44px', async () => {
		await page.viewport(360, 740);
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: FOUR[0] },
			savedPlans: FOUR,
			today: '2026-12-18',
			useDefaults: true
		});

		await expect.element(page.getByTestId('goal-hub')).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
		const newBtn = document.querySelector<HTMLButtonElement>('[data-testid="goal-new-btn"]')!;
		expect(newBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		const cards = [...document.querySelectorAll<HTMLElement>('[data-testid^="goal-card-open-"]')];
		expect(cards.length).toBe(4);
	});
});
