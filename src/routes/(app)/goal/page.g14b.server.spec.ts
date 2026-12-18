import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPositionCards: vi.fn(),
	loadDashboardValuation: vi.fn(),
	listReturnSeries: vi.fn(),
	listReturnSeriesKeys: vi.fn(),
	listGoalPlansForPage: vi.fn(),
	listGoalPlanCheckStats: vi.fn(),
	listRecentGoalPlanChecks: vi.fn(),
	saveGoalPlan: vi.fn(),
	getGoalPlanHead: vi.fn(),
	setGoalPlanStatus: vi.fn(),
	insertThesisCheck: vi.fn(),
	listThesisChecks: vi.fn()
}));
vi.mock('$lib/server/repo', () => repo);

import { actions, load } from './+page.server';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const user = { id: 'u1', email: 'u@example.com' };

const mkRow = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
	id,
	title: '목표 ' + id.slice(0, 4),
	status,
	version: 1,
	ai_reviewed_version: status === 'reviewed' || status === 'tracking' ? 1 : null,
	updated_at: '2026-12-18T01:00:00+00:00',
	locked_until: null,
	instruments: [],
	cost_profile: {},
	rules: { ...EMPTY_RULES },
	assumptions: { form: { ...EMPTY_FORM, targetValue: '100000000', targetDate: '2031-12-31' } },
	...extra
});

function formReq(entries: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(entries)) fd.set(k, v);
	return { request: { formData: async () => fd }, locals: { user, supabase: {} } } as never;
}

beforeEach(() => {
	vi.clearAllMocks();
	repo.listPositionCards.mockResolvedValue({ data: [], error: null });
	repo.loadDashboardValuation.mockResolvedValue({ holdings: [], error: null });
	repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: true });
	repo.listReturnSeriesKeys.mockResolvedValue({ data: [], error: null, missing: true });
	repo.listThesisChecks.mockResolvedValue({ data: [], error: null, missing: false });
	repo.listGoalPlanCheckStats.mockResolvedValue({ data: [], error: null, missing: false });
	repo.listRecentGoalPlanChecks.mockResolvedValue({ data: [], error: null, missing: false });
});

describe('G14b /goal load & setPlanStatus', () => {
	it('savedPlans 목록 반환 및 최근 점검일(latestCheckAt) 부착', async () => {
		repo.listGoalPlansForPage.mockResolvedValue({
			data: [mkRow(P1, 'tracking'), mkRow(P2, 'pending_review')],
			error: null,
			missing: false
		});
		repo.listGoalPlanCheckStats.mockResolvedValue({
			data: [{ planId: P1, latestCheckAt: '2026-12-18', count: 3 }],
			error: null,
			missing: false
		});
		const d = (await load({ locals: { user, supabase: {} } } as never)) as {
			savedPlans: Array<{ id: string; status: string; latestCheckAt: string | null }>;
		};
		expect(d.savedPlans).toHaveLength(2);
		expect(d.savedPlans[0]).toMatchObject({
			id: P1,
			status: 'tracking',
			latestCheckAt: '2026-12-18'
		});
		expect(d.savedPlans[1]).toMatchObject({
			id: P2,
			status: 'pending_review',
			latestCheckAt: null
		});
	});

	it('pending_review 카드는 tracking 전환 거부(400)', async () => {
		repo.getGoalPlanHead.mockResolvedValue({
			data: { id: P2, status: 'pending_review', version: 1, ai_reviewed_version: null },
			error: null,
			missing: false
		});
		const res = (await actions.setPlanStatus(formReq({ planId: P2, action: 'track' }))) as {
			status: number;
		};
		expect(res.status).toBe(400);
		expect(repo.setGoalPlanStatus).not.toHaveBeenCalled();
	});

	it('reviewed -> tracking 전환 성공 및 최신 savedPlans 반환', async () => {
		repo.getGoalPlanHead.mockResolvedValue({
			data: { id: P1, status: 'reviewed', version: 1, ai_reviewed_version: 1 },
			error: null,
			missing: false
		});
		repo.setGoalPlanStatus.mockResolvedValue({ status: 'ok', id: P1, planStatus: 'tracking' });
		repo.listGoalPlansForPage.mockResolvedValue({
			data: [mkRow(P1, 'tracking')],
			error: null,
			missing: false
		});
		const res = (await actions.setPlanStatus(formReq({ planId: P1, action: 'track' }))) as {
			ok: boolean;
			status: string;
			savedPlans: unknown[];
		};
		expect(repo.setGoalPlanStatus).toHaveBeenCalledWith(expect.anything(), {
			id: P1,
			targetStatus: 'tracking'
		});
		expect(res).toMatchObject({ ok: true, status: 'tracking' });
		expect(res.savedPlans).toHaveLength(1);
	});

	it('inactive -> reactivate: ai_reviewed_version >= version 이면 reviewed, 미만이면 pending_review', async () => {
		repo.getGoalPlanHead.mockResolvedValueOnce({
			data: { id: P1, status: 'inactive', version: 2, ai_reviewed_version: 2 },
			error: null,
			missing: false
		});
		repo.setGoalPlanStatus.mockResolvedValueOnce({ status: 'ok', id: P1, planStatus: 'reviewed' });
		repo.listGoalPlansForPage.mockResolvedValue({
			data: [mkRow(P1, 'reviewed')],
			error: null,
			missing: false
		});
		await actions.setPlanStatus(formReq({ planId: P1, action: 'reactivate' }));
		expect(repo.setGoalPlanStatus).toHaveBeenLastCalledWith(expect.anything(), {
			id: P1,
			targetStatus: 'reviewed'
		});

		repo.getGoalPlanHead.mockResolvedValueOnce({
			data: { id: P2, status: 'inactive', version: 2, ai_reviewed_version: 1 },
			error: null,
			missing: false
		});
		repo.setGoalPlanStatus.mockResolvedValueOnce({
			status: 'ok',
			id: P2,
			planStatus: 'pending_review'
		});
		await actions.setPlanStatus(formReq({ planId: P2, action: 'reactivate' }));
		expect(repo.setGoalPlanStatus).toHaveBeenLastCalledWith(expect.anything(), {
			id: P2,
			targetStatus: 'pending_review'
		});
	});

	it('마이그레이션 미적용 시 503 graceful fallback', async () => {
		repo.getGoalPlanHead.mockResolvedValue({
			data: { id: P1, status: 'reviewed', version: 1, ai_reviewed_version: 1 },
			error: null,
			missing: false
		});
		repo.setGoalPlanStatus.mockResolvedValue({ status: 'not_ready' });
		const res = (await actions.setPlanStatus(formReq({ planId: P1, action: 'track' }))) as {
			status: number;
		};
		expect(res.status).toBe(503);
	});
});
