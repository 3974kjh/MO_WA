/**
 * G5 goal_plans 저장소: 실제 supabase-js 요청으로 조건을 확인한다(네트워크 없음).
 * owner 조건 · 활성 1개 · 낙관적 버전(0행 = 충돌) · 23505 = 충돌 · 표 없음 = missing · 삭제 요청 없음.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { getActiveGoalPlan, saveGoalPlan } from './goalPlans.repo';
import type { PlanColumns } from '$lib/goal/savedPlan';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const PID = '11111111-1111-4111-8111-111111111111';

type Reply = { status: number; body: unknown };
function fake(reply: (method: string, params: URLSearchParams) => Reply) {
	const requests: Array<{ method: string; path: string; params: URLSearchParams; body: unknown }> =
		[];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = (init?.method ?? 'GET').toUpperCase();
		const body = init?.body ? JSON.parse(String(init.body)) : null;
		requests.push({ method, path: url.pathname, params: url.searchParams, body });
		const r = reply(method, url.searchParams);
		return new Response(JSON.stringify(r.body), {
			status: r.status,
			headers: { 'content-type': 'application/json' }
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}
const cols = { title: 't', status: 'active' } as unknown as PlanColumns;
const MISSING = {
	status: 404,
	body: { code: '42P01', message: 'relation "goal_plans" does not exist' }
};

describe('getActiveGoalPlan', () => {
	it('owner·active 조건, 최신 1행', async () => {
		const f = fake(() => ({ status: 200, body: [{ id: PID, version: 2 }] }));
		const r = await getActiveGoalPlan(f.repo);
		expect(r).toMatchObject({ data: { id: PID, version: 2 }, error: null, missing: false });
		const q = f.requests[0];
		expect(q.method).toBe('GET');
		expect(q.path).toBe('/rest/v1/goal_plans');
		expect(q.params.get('owner_id')).toBe('eq.' + OWNER);
		expect(q.params.get('status')).toBe('neq.archived');
		expect(q.params.get('limit')).toBe('50');
		expect(q.params.get('select')).not.toContain('last_result');
	});
	it('없으면 null, 표가 없으면 missing(오류 아님), 다른 오류는 error', async () => {
		expect((await getActiveGoalPlan(fake(() => ({ status: 200, body: [] })).repo)).data).toBeNull();
		const m = await getActiveGoalPlan(fake(() => MISSING).repo);
		expect(m).toMatchObject({ missing: true, error: null });
		const e = await getActiveGoalPlan(
			fake(() => ({ status: 403, body: { code: '42501', message: 'denied' } })).repo
		);
		expect(e.missing).toBe(false);
		expect(e.error).not.toBeNull();
	});
});

describe('saveGoalPlan', () => {
	it('새 계획: POST(owner 도장), 버전은 DB가 정한다', async () => {
		const f = fake(() => ({
			status: 201,
			body: [{ id: PID, version: 1, updated_at: '2026-12-18T01:00:00+00:00' }]
		}));
		const r = await saveGoalPlan(f.repo, { id: null, expectedVersion: null, columns: cols });
		expect(r).toEqual({
			status: 'saved',
			id: PID,
			version: 1,
			updatedAt: '2026-12-18T01:00:00+00:00',
			lockedUntil: null
		});
		expect(f.requests[0].method).toBe('POST');
		expect(f.requests[0].body).toMatchObject({ owner_id: OWNER, title: 't' });
		expect(f.requests[0].body).not.toHaveProperty('version');
	});
	it('고치기: PATCH id·version·active·owner 조건, 0행이면 conflict', async () => {
		const f = fake(() => ({ status: 200, body: [] }));
		const r = await saveGoalPlan(f.repo, { id: PID, expectedVersion: 3, columns: cols });
		expect(r).toEqual({ status: 'conflict' });
		const q = f.requests[0];
		expect(q.method).toBe('PATCH');
		expect(q.params.get('id')).toBe('eq.' + PID);
		expect(q.params.get('version')).toBe('eq.3');
		expect(q.params.get('status')).toBe('neq.archived');
		expect(q.params.get('owner_id')).toBe('eq.' + OWNER);
	});
	it('고치기 성공은 새 버전', async () => {
		const f = fake(() => ({
			status: 200,
			body: [{ id: PID, version: 4, updated_at: '2026-12-18T02:00:00+00:00' }]
		}));
		expect(
			await saveGoalPlan(f.repo, { id: PID, expectedVersion: 3, columns: cols })
		).toMatchObject({
			status: 'saved',
			version: 4
		});
	});
	it('활성 계획 경합(23505) = conflict, 표 없음 = missing, 그 밖 = error, 버전 없이 고치기 = conflict', async () => {
		const dup = fake(() => ({ status: 409, body: { code: '23505', message: 'duplicate key' } }));
		expect(
			await saveGoalPlan(dup.repo, { id: null, expectedVersion: null, columns: cols })
		).toEqual({
			status: 'conflict'
		});
		expect(
			await saveGoalPlan(fake(() => MISSING).repo, {
				id: null,
				expectedVersion: null,
				columns: cols
			})
		).toEqual({ status: 'missing' });
		const e = await saveGoalPlan(
			fake(() => ({ status: 403, body: { code: '42501', message: 'denied' } })).repo,
			{ id: PID, expectedVersion: 1, columns: cols }
		);
		expect(e.status).toBe('error');
		const none = fake(() => ({ status: 200, body: [] }));
		expect(
			await saveGoalPlan(none.repo, { id: PID, expectedVersion: null, columns: cols })
		).toEqual({
			status: 'conflict'
		});
		expect(none.requests).toHaveLength(0);
	});
	it('G10 변경 칸: change_kind·사유·change_version(=읽은 버전+1)·locked_until을 함께 보낸다', async () => {
		const f = fake(() => ({
			status: 200,
			body: [{ id: PID, version: 4, updated_at: 'u', locked_until: '2027-01-01' }]
		}));
		const r = await saveGoalPlan(f.repo, {
			id: PID,
			expectedVersion: 3,
			columns: cols,
			change: { kind: 'strategy_change', reason: '보너스', lockedUntil: '2027-01-01' }
		});
		expect(r).toMatchObject({ status: 'saved', version: 4, lockedUntil: '2027-01-01' });
		expect(f.requests[0].body).toMatchObject({
			change_kind: 'strategy_change',
			change_reason: '보너스',
			change_version: 4,
			locked_until: '2027-01-01'
		});
		const n = fake(() => ({ status: 201, body: [{ id: PID, version: 1, updated_at: 'u' }] }));
		await saveGoalPlan(n.repo, {
			id: null,
			expectedVersion: null,
			columns: cols,
			change: { kind: 'initial', reason: null, lockedUntil: null }
		});
		expect(n.requests[0].body).toMatchObject({ change_kind: 'initial', change_version: 1 });
	});
	it('G10 칸이 아직 없으면: 이름·가정 저장은 G5처럼 다시 보내고, 사유가 필요한 변경은 change_not_ready(두 번째 요청 없음)', async () => {
		const noCol = {
			status: 400,
			body: { code: 'PGRST204', message: "Could not find the 'change_kind' column" }
		};
		let calls = 0;
		const f = fake(() => {
			calls++;
			return calls === 1
				? noCol
				: { status: 200, body: [{ id: PID, version: 4, updated_at: 'u' }] };
		});
		const r = await saveGoalPlan(f.repo, {
			id: PID,
			expectedVersion: 3,
			columns: cols,
			change: { kind: 'metadata_only', reason: null, lockedUntil: null }
		});
		expect(r).toMatchObject({ status: 'saved', version: 4 });
		expect(f.requests).toHaveLength(2);
		expect(f.requests[1].body).not.toHaveProperty('change_kind');
		expect(f.requests[1].body).not.toHaveProperty('locked_until');
		const g = fake(() => noCol);
		expect(
			await saveGoalPlan(g.repo, {
				id: PID,
				expectedVersion: 3,
				columns: cols,
				change: { kind: 'conservative', reason: '줄임', lockedUntil: null }
			})
		).toEqual({ status: 'change_not_ready' });
		expect(g.requests).toHaveLength(1);
	});
	it('DB 잠금 안전망 거부(42501 [R-GOAL-LOCK]) = locked', async () => {
		const f = fake(() => ({
			status: 403,
			body: {
				code: '42501',
				message: '[R-GOAL-LOCK] strategy changes are locked until 2027-01-01 (KST)'
			}
		}));
		expect(
			await saveGoalPlan(f.repo, {
				id: PID,
				expectedVersion: 3,
				columns: cols,
				change: { kind: 'strategy_change', reason: 'x', lockedUntil: '2027-01-01' }
			})
		).toEqual({ status: 'locked' });
	});
	it('DELETE 요청을 만들지 않는다', async () => {
		const f = fake(() => ({ status: 200, body: [] }));
		await saveGoalPlan(f.repo, { id: PID, expectedVersion: 1, columns: cols });
		await getActiveGoalPlan(f.repo);
		expect(f.requests.some((r) => r.method === 'DELETE')).toBe(false);
	});
});
