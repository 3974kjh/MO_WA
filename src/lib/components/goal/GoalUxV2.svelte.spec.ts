/** §35 목표 전략(/goal) UX 재구성 통합 검증: 카드 허브 ↔ 상세 전환, 2단계 입력, 성향 3종, dirty 확인창, 쌓인 기록 분리, 상태 전환 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync } from 'svelte';
import GoalPage from './GoalPage.svelte';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';
import { COST_KEYS, type SavedPlan } from '$lib/goal/savedPlan';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

const PA = '11111111-1111-4111-8111-111111111111';
const PB = '22222222-2222-4222-8222-222222222222';
const PC = '33333333-3333-4333-8333-333333333333';
const PD = '44444444-4444-4444-8444-444444444444';

const mkPlan = (id: string, over: Partial<SavedPlan> = {}): SavedPlan => ({
	id,
	title: '목표 ' + id.slice(0, 4),
	version: 2,
	updatedAt: '2026-12-18T12:00:00Z',
	lockedUntil: null,
	status: 'reviewed',
	aiReviewedVersion: 2,
	latestCheckAt: '2026-12-18',
	checkCount: 3,
	form: {
		...EMPTY_FORM,
		targetDate: '2031-12-19',
		targetValue: '100000000',
		start: '10000000',
		monthly: '1000000',
		expectedRatePct: '8',
		volatilityPct: '16',
		lossLimitPct: '25',
		fxChangePct: '0',
		inflationPct: '2.5'
	},
	rules: { ...EMPTY_RULES },
	instruments: [],
	...over
});

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	window.history.replaceState({}, '', '/goal');
	fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input: unknown) => {
		const url = String(input);
		if (url.includes('/goal/history/' + PA)) {
			return new Response(
				JSON.stringify({
					status: 'ready',
					planId: PA,
					checks: {
						items: [
							{
								id: 1,
								planVersion: 2,
								asOf: '2026-12-18',
								kind: 'daily',
								kindLabel: '일일 점검',
								sourceLabel: 'AI 점검',
								summary: 'A목표 전용 일일 점검 결과',
								note: null
							}
						],
						total: 1,
						hasMore: false
					},
					revisions: {
						items: [
							{
								id: 10,
								version: 2,
								createdAt: '2026-12-18T12:00:00Z',
								createdAtKst: '2026-12-18 21:00',
								summary: '월 적립 1,000,000원 → 1,500,000원',
								reason: '적립 증액',
								hasJournalEntry: true
							},
							{
								id: 9,
								version: 1,
								createdAt: '2026-12-01T00:00:00Z',
								createdAtKst: '2026-12-01 09:00',
								summary: '처음 저장',
								reason: null,
								hasJournalEntry: false
							}
						],
						total: 2,
						hasMore: false
					},
					thesisItems: []
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		}
		if (url.includes('/goal/history/' + PB)) {
			return new Response(
				JSON.stringify({
					status: 'ready',
					planId: PB,
					checks: {
						items: [
							{
								id: 2,
								planVersion: 1,
								asOf: '2026-12-17',
								kind: 'drop_compare',
								kindLabel: '급락 비교',
								sourceLabel: 'AI 점검',
								summary: 'B목표 전용 급락 비교 결과',
								note: null
							}
						],
						total: 1,
						hasMore: false
					},
					revisions: {
						items: [
							{
								id: 20,
								version: 1,
								createdAt: '2026-12-15T00:00:00Z',
								createdAtKst: '2026-12-15 09:00',
								summary: '처음 저장',
								reason: null,
								hasJournalEntry: false
							}
						],
						total: 1,
						hasMore: false
					},
					thesisItems: []
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		}
		return new Response(JSON.stringify({ type: 'success', status: 200, data: { ok: true } }), {
			status: 200
		});
	});
});

afterEach(() => {
	fetchSpy.mockRestore();
	document.body.innerHTML = '';
	window.history.replaceState({}, '', '/goal');
});

describe('§35 목표 전략 UX v2', () => {
	it('빈 상태 허브: 3줄 안내 + 원탭 프리셋 3종, 적립식 장기 투자 클릭 시 프리셋 채움(dirty 아님)', async () => {
		await page.viewport(390, 844);
		render(GoalPage, { savedPlan: { status: 'none' }, savedPlans: [], today: '2026-12-19' });

		expect(document.querySelector('[data-testid="goal-hub-empty"]')?.textContent).toContain(
			'목표를 저장하면 이렇게 쓰여요'
		);
		const dcaBtn = document.querySelector<HTMLButtonElement>('[data-testid="goal-preset-dca"]')!;
		expect(dcaBtn).not.toBeNull();
		dcaBtn.click();
		flushSync();

		expect(document.querySelector('[data-testid="goal-detail"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="goal-preset-hint"]')?.textContent).toContain(
			'추천 값으로 채웠어요'
		);
		expect(document.querySelector<HTMLInputElement>('#gb-title')!.value).toBe('적립식 장기 투자');
		expect(document.querySelector<HTMLInputElement>('#gb-target')!.value).toBe('10000');
		expect(document.querySelector('[data-testid="goal-dirty-badge"]')).toBeNull();
		// 고급 설정은 기본 접힘
		const adv = document.querySelector<HTMLDetailsElement>(
			'[data-testid="goal-advanced-details"]'
		)!;
		expect(adv.open).toBe(false);
		expect(document.querySelectorAll('table.sr-only').length).toBe(0);
	});

	it('카드 허브(4개 상태 + 재점검 대기) → 카드 클릭 상세 → dirty 확인창(계속 편집 / 나가기)', async () => {
		await page.viewport(390, 844);
		const four = [
			mkPlan(PA, {
				title: '내 집 마련',
				status: 'tracking',
				version: 3,
				aiReviewedVersion: 2,
				checkCount: 3
			}),
			mkPlan(PB, {
				title: '은퇴 자금',
				status: 'reviewed',
				version: 1,
				aiReviewedVersion: 1,
				checkCount: 1
			}),
			mkPlan(PC, {
				title: '자녀 교육',
				status: 'pending_review',
				version: 1,
				latestCheckAt: null,
				checkCount: 0
			}),
			mkPlan(PD, {
				title: '예비 자금',
				status: 'inactive',
				version: 2,
				latestCheckAt: null,
				checkCount: 0
			})
		];
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: four[0] },
			savedPlans: four,
			today: '2026-12-19'
		});

		expect(document.querySelector('[data-testid="goal-hub-count"]')?.textContent).toBe('4개');
		expect(
			document.querySelector('[data-testid="goal-card-rereview-' + PA + '"]')?.textContent
		).toContain('수정 후 재점검 대기');
		// 카드 내 중첩 버튼 없음(카드 열기 오버레이 버튼 + 상태 아이콘 버튼, 서로 sibling)
		const cardA = document.querySelector('[data-testid="goal-card-' + PA + '"]')!;
		expect(cardA.querySelectorAll('button').length).toBe(2);
		expect(cardA.querySelectorAll('button button').length).toBe(0);

		// 카드 클릭 → 상세 전환
		cardA.querySelector<HTMLButtonElement>('[data-testid="goal-card-open-' + PA + '"]')!.click();
		flushSync();
		expect(document.querySelector('[data-testid="goal-detail"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="goal-detail-heading"]')?.textContent?.trim()).toBe(
			'내 집 마련'
		);

		// 입력 수정 → dirty → 뒤로가기 시 확인창
		const titleInput = document.querySelector<HTMLInputElement>('#gb-title')!;
		titleInput.value = '내 집 마련 수정';
		titleInput.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		expect(document.querySelector('[data-testid="goal-dirty-badge"]')).not.toBeNull();

		document.querySelector<HTMLButtonElement>('[data-testid="goal-back-btn"]')!.click();
		flushSync();
		const dlg = document.querySelector<HTMLDialogElement>('[data-testid="goal-dirty-dialog"]')!;
		await vi.waitFor(() => expect(dlg.open).toBe(true));

		// 계속 편집
		document.querySelector<HTMLButtonElement>('[data-testid="goal-dirty-stay"]')!.click();
		flushSync();
		expect(dlg.open).toBe(false);
		expect(document.querySelector('[data-testid="goal-detail"]')).not.toBeNull();

		// 다시 뒤로 → 나가기 → 허브 복귀
		document.querySelector<HTMLButtonElement>('[data-testid="goal-back-btn"]')!.click();
		flushSync();
		await vi.waitFor(() => expect(dlg.open).toBe(true));
		document.querySelector<HTMLButtonElement>('[data-testid="goal-dirty-leave"]')!.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-hub"]')).not.toBeNull()
		);
	});

	it('목표 A · B 쌓인 기록 분리(첫 번째 목표 버그 수정 확인)', async () => {
		await page.viewport(768, 900);
		const two = [
			mkPlan(PA, { title: '목표 A', status: 'tracking' }),
			mkPlan(PB, { title: '목표 B', status: 'reviewed' })
		];
		render(GoalPage, {
			savedPlan: { status: 'ready', plan: two[0] },
			savedPlans: two,
			today: '2026-12-19'
		});

		// 목표 A 열기
		document.querySelector<HTMLButtonElement>('[data-testid="goal-card-open-' + PA + '"]')!.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-history-checks"]')?.textContent).toContain(
				'A목표 전용 일일 점검 결과'
			)
		);
		expect(document.querySelector('[data-testid="goal-history-revisions"]')?.textContent).toContain(
			'월 적립 1,000,000원 → 1,500,000원'
		);

		// 목록으로 → 목표 B 열기
		document.querySelector<HTMLButtonElement>('[data-testid="goal-back-btn"]')!.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-hub"]')).not.toBeNull()
		);

		document.querySelector<HTMLButtonElement>('[data-testid="goal-card-open-' + PB + '"]')!.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-history-checks"]')?.textContent).toContain(
				'B목표 전용 급락 비교 결과'
			)
		);
		expect(
			document.querySelector('[data-testid="goal-history-checks"]')?.textContent
		).not.toContain('A목표 전용');
	});

	it('성향 프리셋 선택(D1 수수료 빈칸 유지) · 비활성 이유 표시 · 신규 저장 완료 피드백', async () => {
		await page.viewport(390, 844);
		fetchSpy.mockImplementation(async (input: unknown) => {
			if (String(input).includes('savePlan')) {
				return new Response(
					JSON.stringify({
						type: 'success',
						status: 200,
						data: {
							ok: true,
							id: PC,
							version: 1,
							updatedAt: '2026-12-19T01:00:00Z',
							lockedUntil: null,
							status: 'pending_review'
						}
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			return new Response(
				JSON.stringify({
					status: 'ready',
					planId: PC,
					checks: { items: [], total: 0, hasMore: false },
					revisions: { items: [], total: 0, hasMore: false },
					thesisItems: []
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		});

		render(GoalPage, { savedPlan: { status: 'none' }, savedPlans: [], today: '2026-12-19' });
		document.querySelector<HTMLButtonElement>('[data-testid="goal-new-btn"]')!.click();
		flushSync();

		expect(
			document.querySelector('[data-testid="goal-save-disabled-reason"]')?.textContent
		).toContain('목표 이름과 금액을 입력해 주세요');

		// 성장 성향 선택
		document.querySelector<HTMLButtonElement>('[data-testid="goal-risk-growth"]')!.click();
		flushSync();
		expect(
			document.querySelector('[data-testid="goal-risk-growth"]')?.getAttribute('aria-pressed')
		).toBe('true');

		// 기본 입력 채우기
		const setVal = (sel: string, v: string) => {
			const el = document.querySelector<HTMLInputElement>(sel)!;
			el.value = v;
			el.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
		};
		setVal('#gb-title', '새 적립 목표');
		setVal('#gb-target', '10000');
		setVal('#gb-start', '1000');
		setVal('#gb-monthly', '100');

		// 저장
		const saveBtn = document.querySelector<HTMLButtonElement>('[data-testid="goal-save-btn"]')!;
		expect(saveBtn.getAttribute('aria-disabled')).toBe('false');
		saveBtn.click();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="goal-save-feedback"]')?.textContent).toContain(
				'저장 완료 (v1)'
			)
		);
		// 전송된 payload에 수수료 기본값이 임의로 채워지지 않았는지 확인(D1)
		const saveCall = fetchSpy.mock.calls.find((c: unknown[]) =>
			String(c[0]).includes('savePlan')
		) as [string, RequestInit];
		const payload = JSON.parse(String((saveCall[1].body as FormData).get('plan')));
		for (const k of COST_KEYS) {
			expect(payload.draft.form[k]).toBe('');
		}
	});
});
