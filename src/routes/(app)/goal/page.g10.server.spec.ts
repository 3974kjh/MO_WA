/**
 * G10 /goal 서버: 분기 잠금 판정(서버 시계 KST), 사유 필수, 저장 인자(변경 칸), 논지 점검 액션·읽기.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPositionCards: vi.fn(),
	loadDashboardValuation: vi.fn(),
	listReturnSeries: vi.fn(),
	listReturnSeriesKeys: vi.fn(),
	getActiveGoalPlan: vi.fn(),
	listGoalPlansForPage: vi.fn(),
	listRecentGoalPlanChecks: vi.fn(),
	setGoalPlanStatus: vi.fn(),
	saveGoalPlan: vi.fn(),
	getGoalPlanHead: vi.fn(),
	insertThesisCheck: vi.fn(),
	listThesisChecks: vi.fn()
}));
vi.mock('$lib/server/repo', () => repo);

import { actions, load } from './+page.server';

const PID = '11111111-1111-4111-8111-111111111111';
const REF = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const form = {
	...EMPTY_FORM,
	targetDate: '2036-12-31',
	targetValue: '500000000',
	start: '10000000',
	monthly: '1000000'
};
const rules = { ...EMPTY_RULES, refPrice: '270', tiers: [{ drop: '10', extra: '50' }] };
const inst = [
	{ holding_id: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', ai_exposed: true }
];
const row = (over: Record<string, unknown> = {}) => ({
	id: PID,
	title: '노후 계획',
	status: 'active',
	version: 3,
	updated_at: '2026-12-18T01:00:00+00:00',
	locked_until: null,
	instruments: inst,
	cost_profile: {},
	rules,
	assumptions: { form: { ...form } },
	...over
});
const draft = (f: Record<string, string> = {}, r: Record<string, unknown> = {}) => ({
	title: '노후 계획',
	form: { ...form, ...f },
	rules: { ...rules, ...r },
	instruments: [
		{ holdingId: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', aiExposed: true }
	]
});
const post = (body: unknown, action: 'savePlan' | 'thesisCheck' = 'savePlan') => {
	const fd = new FormData();
	fd.set(action === 'savePlan' ? 'plan' : 'thesis', JSON.stringify(body));
	const request = new Request('http://local/goal?/' + action, { method: 'POST', body: fd });
	return actions[action]({
		request,
		locals: { user: { id: 'u1' }, supabase: {} }
	} as never) as Promise<
		{ status: number; data: Record<string, unknown> } | Record<string, unknown>
	>;
};
type Fail = { status: number; data: Record<string, unknown> };

beforeEach(() => {
	for (const f of Object.values(repo)) f.mockReset();
	repo.listRecentGoalPlanChecks.mockResolvedValue({ data: [], error: null, missing: false });
	repo.listGoalPlansForPage.mockImplementation(async () => {
		const r = await repo.getActiveGoalPlan();
		if (!r) return { data: [], error: null, missing: false };
		return { data: r.data ? [r.data] : [], error: r.error ?? null, missing: Boolean(r.missing) };
	});
	repo.forUser.mockReturnValue({});
	repo.getActiveGoalPlan.mockResolvedValue({ data: row(), error: null, missing: false });
	repo.saveGoalPlan.mockResolvedValue({
		status: 'saved',
		id: PID,
		version: 4,
		updatedAt: 'u',
		lockedUntil: '2027-01-01'
	});
	// 2026-12-18 10:00 KST
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-18T01:00:00Z'));
});
afterEach(() => {
	vi.useRealTimers();
});

describe('?/savePlan — G10 분기 잠금(서버 판정)', () => {
	it('잠금 아님 + 전략 변경(월 적립 늘리기): 사유 없으면 400, 있으면 저장 + 다음 분기 시작(2027-01-01)까지 잠금', async () => {
		const a = (await post({ draft: draft({ monthly: '1500000' }), id: PID, version: 3 })) as Fail;
		expect(a.status).toBe(400);
		expect(a.data.code).toBe('REASON_REQUIRED');
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
		const b = await post({
			draft: draft({ monthly: '1500000' }),
			id: PID,
			version: 3,
			reason: ' 연봉 인상 '
		});
		expect(b).toMatchObject({
			ok: true,
			version: 4,
			lockedUntil: '2027-01-01',
			changeKind: 'strategy_change'
		});
		expect(repo.saveGoalPlan.mock.calls[0][1]).toMatchObject({
			id: PID,
			expectedVersion: 3,
			change: { kind: 'strategy_change', reason: '연봉 인상', lockedUntil: '2027-01-01' }
		});
	});
	it('잠금 중(locked_until 2027-01-01 > 오늘 KST): 전략 변경은 423 + 날짜, 저장하지 않는다', async () => {
		repo.getActiveGoalPlan.mockResolvedValue({
			data: row({ locked_until: '2027-01-01' }),
			error: null,
			missing: false
		});
		const r = (await post({
			draft: draft({}, { tiers: [{ drop: '5', extra: '50' }] }),
			id: PID,
			version: 3,
			reason: '지금 사고 싶다'
		})) as Fail;
		expect(r.status).toBe(423);
		expect(r.data).toMatchObject({ code: 'LOCKED', lockedUntil: '2027-01-01' });
		expect(String(r.data.message)).toContain('2027-01-01(KST)');
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
	});
	it('잠금 중 위험 줄이기(월 적립 줄이기)는 사유와 함께 저장, 잠금 그대로', async () => {
		repo.getActiveGoalPlan.mockResolvedValue({
			data: row({ locked_until: '2027-01-01' }),
			error: null,
			missing: false
		});
		const r = await post({
			draft: draft({ monthly: '500000' }),
			id: PID,
			version: 3,
			reason: '지출 증가'
		});
		expect(r).toMatchObject({ ok: true, changeKind: 'conservative' });
		expect(repo.saveGoalPlan.mock.calls[0][1].change).toEqual({
			kind: 'conservative',
			reason: '지출 증가',
			lockedUntil: '2027-01-01'
		});
	});
	it('분기 경계: 2026-12-31 23:59 KST엔 잠김, 2027-01-01 00:00 KST엔 풀림(서버 시계)', async () => {
		repo.getActiveGoalPlan.mockResolvedValue({
			data: row({ locked_until: '2027-01-01' }),
			error: null,
			missing: false
		});
		vi.setSystemTime(new Date('2026-12-31T14:59:00Z'));
		const a = (await post({
			draft: draft({ monthly: '1500000' }),
			id: PID,
			version: 3,
			reason: 'x'
		})) as Fail;
		expect(a.status).toBe(423);
		vi.setSystemTime(new Date('2026-12-31T15:00:00Z'));
		const b = await post({
			draft: draft({ monthly: '1500000' }),
			id: PID,
			version: 3,
			reason: 'x'
		});
		expect(b).toMatchObject({ ok: true, changeKind: 'strategy_change' });
		expect(repo.saveGoalPlan.mock.calls[0][1].change.lockedUntil).toBe('2027-04-01');
	});
	it('이름만 바꾸면 잠금 중에도 사유 없이 저장(metadata_only), 화면이 보낸 판정·잠금일은 무시', async () => {
		repo.getActiveGoalPlan.mockResolvedValue({
			data: row({ locked_until: '2027-01-01' }),
			error: null,
			missing: false
		});
		const d = { ...draft(), title: '새 이름' };
		const r = await post({
			draft: d,
			id: PID,
			version: 3,
			changeKind: 'initial',
			lockedUntil: null
		});
		expect(r).toMatchObject({ ok: true, changeKind: 'metadata_only' });
		expect(repo.saveGoalPlan.mock.calls[0][1].change).toEqual({
			kind: 'metadata_only',
			reason: null,
			lockedUntil: '2027-01-01'
		});
	});
	it('G10 칸 전(change_not_ready) 503, DB 잠금 안전망(locked) 423, 사유 2000자 초과·글자 아님 400', async () => {
		repo.saveGoalPlan.mockResolvedValue({ status: 'change_not_ready' });
		const a = (await post({
			draft: draft({ monthly: '500000' }),
			id: PID,
			version: 3,
			reason: 'x'
		})) as Fail;
		expect(a.status).toBe(503);
		expect(String(a.data.message)).toContain('준비 중');
		repo.saveGoalPlan.mockResolvedValue({ status: 'locked' });
		const b = (await post({
			draft: draft({ monthly: '1500000' }),
			id: PID,
			version: 3,
			reason: 'x'
		})) as Fail;
		expect(b.status).toBe(423);
		for (const reason of ['x'.repeat(2001), 5, 'a\u0007b', '\u200b']) {
			const c = (await post({
				draft: draft({ monthly: '500000' }),
				id: PID,
				version: 3,
				reason
			})) as Fail;
			expect(c.status).toBe(400);
		}
	});
});

describe('?/thesisCheck — 논지 점검', () => {
	beforeEach(() => {
		repo.getGoalPlanHead.mockResolvedValue({
			data: { id: PID, status: 'active', version: 5, created_at: 'c' },
			error: null,
			missing: false
		});
		repo.insertThesisCheck.mockResolvedValue({
			data: { id: 31, created: true },
			error: null,
			missing: false,
			notReady: false
		});
	});
	const yes = { core: 'yes', finance: 'yes', premise: 'yes' };
	it('모두 예 → 적립 유지로 1건, 버전은 지금 계획 버전, 기준일은 서버 KST, client_ref = web:thesis:<ref>', async () => {
		vi.setSystemTime(new Date('2026-12-18T15:00:00Z')); // 12-19 00:00 KST
		const r = await post({ planId: PID, answers: yes, note: '', ref: REF }, 'thesisCheck');
		expect(r).toMatchObject({ ok: true, item: { id: 31, asOf: '2026-12-19', outcome: 'keep' } });
		expect(repo.insertThesisCheck.mock.calls[0][1]).toEqual({
			plan_id: PID,
			plan_version: 5,
			as_of: '2026-12-19',
			result: { ...yes, outcome: 'keep', form_version: 1 },
			note: null,
			client_ref: 'web:thesis:' + REF
		});
	});
	it('아니요가 있으면 노트 필수, 있으면 추가 적립 일시 중지 권고로 저장', async () => {
		const no = { ...yes, finance: 'no' };
		const a = (await post(
			{ planId: PID, answers: no, note: ' ', ref: REF },
			'thesisCheck'
		)) as Fail;
		expect(a.status).toBe(400);
		expect(repo.insertThesisCheck).not.toHaveBeenCalled();
		const b = await post({ planId: PID, answers: no, note: '부채 급증', ref: REF }, 'thesisCheck');
		expect(b).toMatchObject({ ok: true, item: { outcome: 'pause_extra', note: '부채 급증' } });
	});
	it('잘못된 본문·ref·계획 없음·보관 계획은 쓰지 않는다', async () => {
		for (const body of [
			{ planId: 'x', answers: yes, ref: REF },
			{ planId: PID, answers: yes, ref: 'not-uuid' },
			{ planId: PID, answers: [], ref: REF },
			{ planId: PID, answers: { core: 'yes' }, ref: REF }
		])
			expect(((await post(body, 'thesisCheck')) as Fail).status).toBe(400);
		repo.getGoalPlanHead.mockResolvedValue({ data: null, error: null, missing: false });
		expect(
			((await post({ planId: PID, answers: yes, ref: REF }, 'thesisCheck')) as Fail).status
		).toBe(409);
		repo.getGoalPlanHead.mockResolvedValue({
			data: { id: PID, status: 'archived', version: 5, created_at: 'c' },
			error: null,
			missing: false
		});
		expect(
			((await post({ planId: PID, answers: yes, ref: REF }, 'thesisCheck')) as Fail).status
		).toBe(409);
		expect(repo.insertThesisCheck).not.toHaveBeenCalled();
	});
	it('G10 L-1: 같은 ref 재전송(23505) — 저장된 행과 같으면 저장된 행을 200으로, 다르면 409 CONFLICT', async () => {
		const storedRow = {
			id: 77,
			owner_id: 'u1',
			plan_id: PID,
			plan_version: 5,
			as_of: '2026-12-17',
			kind: 'thesis',
			result: { ...yes, outcome: 'keep', form_version: 1 },
			note: null,
			client_ref: 'web:thesis:' + REF,
			source_bot_id: null,
			created_at: '2026-12-17T01:00:00Z'
		};
		repo.insertThesisCheck.mockResolvedValue({
			data: { id: 77, created: false, row: storedRow },
			error: null,
			missing: false,
			notReady: false
		});
		const same = await post({ planId: PID, answers: yes, note: '', ref: REF }, 'thesisCheck');
		expect(same).toMatchObject({
			ok: true,
			item: { id: 77, asOf: '2026-12-17', outcome: 'keep', note: null, byBot: false }
		});
		const diff = (await post(
			{ planId: PID, answers: { ...yes, finance: 'no' }, note: '다른 내용', ref: REF },
			'thesisCheck'
		)) as Fail;
		expect(diff.status).toBe(409);
		expect(diff.data.code).toBe('CONFLICT');
		const diffNote = (await post(
			{ planId: PID, answers: yes, note: '노트만 다름', ref: REF },
			'thesisCheck'
		)) as Fail;
		expect(diffNote.status).toBe(409);
	});
	it('권한·표가 아직 없으면 503 준비 중(오류 원문 없음)', async () => {
		repo.insertThesisCheck.mockResolvedValue({
			data: null,
			error: null,
			missing: false,
			notReady: true
		});
		const a = (await post({ planId: PID, answers: yes, ref: REF }, 'thesisCheck')) as Fail;
		expect(a.status).toBe(503);
		repo.getGoalPlanHead.mockResolvedValue({ data: null, error: null, missing: true });
		expect(
			((await post({ planId: PID, answers: yes, ref: REF }, 'thesisCheck')) as Fail).status
		).toBe(503);
	});
});

describe('load — 논지 점검 기록·오늘(KST)', () => {
	beforeEach(() => {
		repo.listPositionCards.mockResolvedValue({ data: [], error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: { positions: [] }, error: null });
		repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: true });
		repo.listReturnSeriesKeys.mockResolvedValue({ data: [], error: null, missing: true });
	});
	const run = () =>
		load({ locals: { user: { id: 'u1' }, supabase: {} } } as never) as Promise<
			Record<string, unknown>
		>;
	it('계획이 있으면 최근 4건, 오늘은 서버 KST', async () => {
		repo.listThesisChecks.mockResolvedValue({
			data: [
				{
					id: 1,
					as_of: '2026-12-18',
					result: { ...{ core: 'yes', finance: 'yes', premise: 'yes' }, outcome: 'keep' },
					note: null,
					source_bot_id: null
				}
			],
			error: null,
			missing: false
		});
		const d = await run();
		expect(d.today).toBe('2026-12-18');
		expect(d.thesis).toMatchObject({
			status: 'ready',
			planId: PID,
			items: [{ id: 1, outcome: 'keep', byBot: false }]
		});
		expect(repo.listThesisChecks.mock.calls[0].slice(1)).toEqual([PID, 4]);
	});
	it('표 없음·오류·계획 없음은 오류 없이 unavailable/none', async () => {
		repo.listThesisChecks.mockResolvedValue({ data: [], error: null, missing: true });
		expect((await run()).thesis).toEqual({ status: 'unavailable' });
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listThesisChecks.mockResolvedValue({
			data: [],
			error: { code: 'x', message: 'secret' },
			missing: false
		});
		expect((await run()).thesis).toEqual({ status: 'unavailable' });
		spy.mockRestore();
		repo.getActiveGoalPlan.mockResolvedValue({ data: null, error: null, missing: false });
		expect((await run()).thesis).toEqual({ status: 'none' });
		repo.getActiveGoalPlan.mockResolvedValue({ data: null, error: null, missing: true });
		expect((await run()).thesis).toEqual({ status: 'unavailable' });
	});
});
