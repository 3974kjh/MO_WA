import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	getGoalPlanHead: vi.fn(),
	listGoalPlanChecksForPlan: vi.fn(),
	listGoalPlanRevisions: vi.fn(),
	listThesisChecks: vi.fn()
}));
vi.mock('$lib/server/repo', () => repo);

import { GET } from './+server';

const PA = '11111111-1111-4111-8111-111111111111';
const PB = '22222222-2222-4222-8222-222222222222';
const user = { id: 'u1', email: 'u@example.com' };

const mkEvent = (planId: string, query = '', loggedIn = true) =>
	({
		locals: { user: loggedIn ? user : null, supabase: {} },
		params: { planId },
		url: new URL('http://localhost/goal/history/' + planId + query)
	}) as never;

beforeEach(() => {
	vi.clearAllMocks();
	repo.getGoalPlanHead.mockResolvedValue({
		data: { id: PA, status: 'reviewed', version: 2, created_at: '2026-12-01T00:00:00Z' },
		error: null,
		missing: false
	});
	repo.listThesisChecks.mockResolvedValue({ data: [], error: null, missing: false });
});

describe('GET /goal/history/[planId]', () => {
	it('비로그인 401 · 잘못된 UUID 400 · 없는 목표 404', async () => {
		const r401 = await GET(mkEvent(PA, '', false));
		expect(r401.status).toBe(401);

		const r400 = await GET(mkEvent('not-a-uuid'));
		expect(r400.status).toBe(400);

		repo.getGoalPlanHead.mockResolvedValueOnce({ data: null, error: null, missing: false });
		const r404 = await GET(mkEvent(PB));
		expect(r404.status).toBe(404);
	});

	it('선택한 목표(planId)의 점검 기록(모든 kind)과 변경 이력(이전 버전 diff 포함)만 반환한다', async () => {
		repo.listGoalPlanChecksForPlan.mockResolvedValue({
			data: [
				{
					id: 10,
					plan_id: PA,
					plan_version: 2,
					as_of: '2026-12-18',
					kind: 'daily',
					result: { summary: '목표 달성 가능성 64%' },
					note: null,
					client_ref: 'ref-1',
					source_bot_id: 'bot-1',
					created_at: '2026-12-18T09:00:00Z'
				},
				{
					id: 9,
					plan_id: PA,
					plan_version: 1,
					as_of: '2026-12-10',
					kind: 'thesis',
					result: { verdict: 'keep', action: '유지' },
					note: '분기 논지 유지',
					client_ref: 'ref-2',
					source_bot_id: null,
					created_at: '2026-12-10T09:00:00Z'
				}
			],
			total: 2,
			error: null,
			missing: false
		});
		repo.listGoalPlanRevisions.mockResolvedValue({
			data: [
				{
					id: 22,
					plan_id: PA,
					version: 2,
					snapshot: {
						title: '내 집 마련',
						target_kind: 'amount',
						target_value: 100000000,
						target_date: '2031-12-19',
						start_amount: 10000000,
						monthly_amount: 1500000,
						assumptions: {
							form: { expectedRatePct: '8', volatilityPct: '16', lossLimitPct: '25' }
						},
						rules: {}
					},
					reason: '월 적립 증액',
					journal_entry_id: 'je-1',
					created_at: '2026-12-18T12:04:00Z'
				},
				{
					id: 21,
					plan_id: PA,
					version: 1,
					snapshot: {
						title: '내 집 마련',
						target_kind: 'amount',
						target_value: 100000000,
						target_date: '2031-12-19',
						start_amount: 10000000,
						monthly_amount: 1000000,
						assumptions: {
							form: { expectedRatePct: '8', volatilityPct: '16', lossLimitPct: '25' }
						},
						rules: {}
					},
					reason: null,
					journal_entry_id: null,
					created_at: '2026-12-01T00:00:00Z'
				}
			],
			total: 2,
			error: null,
			missing: false
		});

		const res = await GET(mkEvent(PA));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(repo.listGoalPlanChecksForPlan).toHaveBeenCalledWith(expect.anything(), PA, 20, 0);
		expect(repo.listGoalPlanRevisions).toHaveBeenCalledWith(expect.anything(), PA, 21, 0);
		expect(body.status).toBe('ready');
		expect(body.checks.total).toBe(2);
		expect(body.checks.items[0]).toMatchObject({
			sourceLabel: 'AI 점검',
			kindLabel: '일일 점검',
			summary: '목표 달성 가능성 64%'
		});
		expect(body.checks.items[1]).toMatchObject({
			sourceLabel: '직접 점검',
			kindLabel: '분기 논지 점검'
		});
		expect(body.revisions.items[0]).toMatchObject({
			version: 2,
			createdAtKst: '2026-12-18 21:04',
			summary: '월 적립 1,000,000원 → 1,500,000원',
			reason: '월 적립 증액',
			hasJournalEntry: true
		});
		expect(body.revisions.items[1].summary).toBe('처음 저장');
	});

	it('표 미적용(missing) 시 unavailable 반환', async () => {
		repo.getGoalPlanHead.mockResolvedValueOnce({ data: null, error: null, missing: true });
		const res = await GET(mkEvent(PA));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.status).toBe('unavailable');
	});
});

describe('GET /goal/history/[planId] 점검 기록 전체 본문', () => {
	it('목록 요약과 함께 note 원문 전체·result 원본·기록 시각(KST)을 내려준다', async () => {
		const note =
			'초기 AI 점검 완료(pending_review→reviewed). MDD 15% vs NAVER(-28.67%)/KT(-13.40%) 변동성 정합성.\n둘째 줄 메모';
		repo.listGoalPlanChecksForPlan.mockResolvedValue({
			data: [
				{
					id: 10,
					plan_id: PA,
					plan_version: 2,
					as_of: '2026-12-18',
					kind: 'daily',
					result: { summary: '점검 필요', metrics: { mdd_limit_pct: 15 }, findings: ['a', 'b'] },
					note,
					client_ref: 'ref-1',
					source_bot_id: 'bot-1',
					created_at: '2026-12-18T09:00:00Z'
				}
			],
			total: 1,
			error: null,
			missing: false
		});
		repo.listGoalPlanRevisions.mockResolvedValue({
			data: [],
			total: 0,
			error: null,
			missing: false
		});
		const res = await GET(mkEvent(PA));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.checks.items[0].note).toBe(note);
		expect(body.checks.items[0].result).toEqual({
			summary: '점검 필요',
			metrics: { mdd_limit_pct: 15 },
			findings: ['a', 'b']
		});
		expect(body.checks.items[0].createdAtKst).toBe('2026-12-18 18:00');
	});
});
