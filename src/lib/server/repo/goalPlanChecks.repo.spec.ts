/**
 * G6 goal_plan_checks 저장소: 실제 supabase-js 요청으로 조건을 확인한다(네트워크 없음).
 * owner 조건 · 계획별 최근 N건 · client_ref 조회 · 추가 때 owner·봇 도장 · 표 없음 = missing · 수정·삭제 요청 없음.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { RepoClient } from './client';
import { bindRepoDb } from './db';
import {
	getGoalPlanCheckByRef,
	insertGoalPlanCheck,
	insertThesisCheck,
	listRecentGoalPlanChecks,
	listThesisChecks
} from './goalPlanChecks.repo';
import { getGoalPlanHead, listGoalPlansForRead } from './goalPlans.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const BOT = '00000000-0000-4000-8000-000000000001';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

type Reply = { status: number; body: unknown };
function fake(reply: (method: string, params: URLSearchParams, path: string) => Reply) {
	const requests: Array<{ method: string; path: string; params: URLSearchParams; body: unknown }> =
		[];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = (init?.method ?? 'GET').toUpperCase();
		const body = init?.body ? JSON.parse(String(init.body)) : null;
		requests.push({ method, path: url.pathname, params: url.searchParams, body });
		const r = reply(method, url.searchParams, url.pathname);
		return new Response(JSON.stringify(r.body), {
			status: r.status,
			headers: { 'content-type': 'application/json' }
		});
	};
	const sb = createClient('http://stub.local', 'stub-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	// 봇 경로와 같은 actor(실제 forBot은 관리자 클라이언트를 직접 만들므로 여기서는 가짜 fetch 클라이언트를 묶는다)
	const repo: RepoClient = Object.freeze({
		actor: Object.freeze({ kind: 'bot' as const, ownerId: OWNER, botClientId: BOT })
	});
	bindRepoDb(repo, sb as never);
	return { repo, requests };
}
const MISSING = {
	status: 404,
	body: { code: 'PGRST205', message: "Could not find the table 'public.goal_plan_checks'" }
};

describe('listRecentGoalPlanChecks', () => {
	it('계획마다 owner 조건으로 최근 N건', async () => {
		const f = fake((_m, p) => ({
			status: 200,
			body: [{ id: 1, plan_id: p.get('plan_id')!.slice(3) }]
		}));
		const r = await listRecentGoalPlanChecks(f.repo, [P1, P2], 3);
		expect(r.missing).toBe(false);
		expect(r.data.map((x) => x.plan_id)).toEqual([P1, P2]);
		expect(f.requests).toHaveLength(2);
		for (const q of f.requests) {
			expect(q.method).toBe('GET');
			expect(q.path).toBe('/rest/v1/goal_plan_checks');
			expect(q.params.get('owner_id')).toBe('eq.' + OWNER);
			expect(q.params.get('limit')).toBe('3');
			expect(q.params.get('order')).toBe('as_of.desc,id.desc');
		}
	});
	it('계획이 없거나 N=0이면 묻지 않는다, 표가 없으면 missing', async () => {
		const f = fake(() => MISSING);
		expect((await listRecentGoalPlanChecks(f.repo, [], 5)).data).toEqual([]);
		expect((await listRecentGoalPlanChecks(f.repo, [P1], 0)).data).toEqual([]);
		expect(f.requests).toHaveLength(0);
		expect(await listRecentGoalPlanChecks(f.repo, [P1], 5)).toMatchObject({
			missing: true,
			error: null
		});
	});
});

describe('getGoalPlanCheckByRef · insertGoalPlanCheck', () => {
	it('client_ref·owner 조건 조회', async () => {
		const f = fake(() => ({ status: 200, body: [] }));
		expect((await getGoalPlanCheckByRef(f.repo, 'fm:1')).data).toBeNull();
		expect(f.requests[0].params.get('client_ref')).toBe('eq.fm:1');
		expect(f.requests[0].params.get('owner_id')).toBe('eq.' + OWNER);
	});
	it('추가: POST 하나, owner_id·source_bot_id는 서버 도장', async () => {
		const f = fake(() => ({ status: 201, body: { id: 7 } }));
		const r = await insertGoalPlanCheck(f.repo, {
			plan_id: P1,
			plan_version: 2,
			as_of: '2026-12-18',
			kind: 'daily',
			result: { a: 1 },
			note: null,
			client_ref: 'fm:1'
		});
		expect(r).toMatchObject({ data: { id: 7 }, error: null, missing: false });
		expect(f.requests).toHaveLength(1);
		expect(f.requests[0].method).toBe('POST');
		expect(f.requests[0].body).toMatchObject({ owner_id: OWNER, source_bot_id: BOT, plan_id: P1 });
	});
	it('표 없음 = missing, 다른 오류는 code를 지닌 error', async () => {
		const m = fake(() => MISSING);
		expect((await getGoalPlanCheckByRef(m.repo, 'x')).missing).toBe(true);
		const e = fake(() => ({ status: 409, body: { code: '23505', message: 'dup' } }));
		const r = await insertGoalPlanCheck(e.repo, {
			plan_id: P1,
			plan_version: 1,
			as_of: '2026-12-18',
			kind: 'daily',
			result: {},
			note: null,
			client_ref: 'x'
		});
		expect(r.missing).toBe(false);
		expect((r.error as unknown as { code: string }).code).toBe('23505');
	});
});

describe('goal_plans 읽기(봇 경로)', () => {
	it('listGoalPlansForRead: 활성 먼저 따로 읽고 남는 자리만 보관(최신순) — 더 최근 보관 5건이 활성을 밀어내지 않는다(G6 L-2)', async () => {
		const archivedRows = Array.from({ length: 6 }, (_, i) => ({
			id: 'a' + i,
			status: 'archived',
			updated_at: '2026-12-1' + i
		}));
		const f = fake((_m, p) => {
			const s = p.get('status');
			if (s === 'neq.archived')
				return { status: 200, body: [{ id: P1, status: 'tracking', updated_at: '2026-01-01' }] };
			return { status: 200, body: archivedRows.slice(0, Number(p.get('limit'))) };
		});
		const r = await listGoalPlansForRead(f.repo, { includeArchived: true });
		expect(r.data.map((x) => x.id)).toEqual([P1, 'a0', 'a1', 'a2', 'a3']);
		expect(f.requests.map((q) => q.params.get('status'))).toEqual(['neq.archived', 'eq.archived']);
		expect(f.requests[0].params.get('limit')).toBe('5');
		expect(f.requests[1].params.get('limit')).toBe('4');
		for (const q of f.requests) {
			expect(q.params.get('owner_id')).toBe('eq.' + OWNER);
			expect(q.params.get('order')).toBe('updated_at.desc');
		}
		const g = fake(() => ({ status: 200, body: [] }));
		await listGoalPlansForRead(g.repo);
		expect(g.requests).toHaveLength(1);
		expect(g.requests[0].params.get('status')).toBe('neq.archived');
		expect((await listGoalPlansForRead(fake(() => MISSING).repo)).missing).toBe(true);
		const half = fake((_m, p) =>
			p.get('status') === 'neq.archived' ? { status: 200, body: [] } : MISSING
		);
		expect((await listGoalPlansForRead(half.repo, { includeArchived: true })).missing).toBe(true);
	});
	it('getGoalPlanHead: id·owner 조건, 없으면 null, 표 없으면 missing', async () => {
		const f = fake(() => ({
			status: 200,
			body: [{ id: P1, status: 'active', version: 4, created_at: '2026-12-01T00:00:00Z' }]
		}));
		expect((await getGoalPlanHead(f.repo, P1)).data).toEqual({
			id: P1,
			status: 'active',
			version: 4,
			created_at: '2026-12-01T00:00:00Z'
		});
		expect(f.requests[0].params.get('select')).toContain('created_at');
		expect(f.requests[0].params.get('id')).toBe('eq.' + P1);
		expect(f.requests[0].params.get('owner_id')).toBe('eq.' + OWNER);
		expect(
			(await getGoalPlanHead(fake(() => ({ status: 200, body: [] })).repo, P1)).data
		).toBeNull();
		expect((await getGoalPlanHead(fake(() => MISSING).repo, P1)).missing).toBe(true);
	});
});

describe('G10 화면 논지 점검', () => {
	const row = {
		plan_id: P1,
		plan_version: 3,
		as_of: '2026-12-18',
		result: { core: 'yes', finance: 'yes', premise: 'yes', outcome: 'keep' },
		note: null,
		client_ref: 'web:thesis:abc'
	};
	it('insertThesisCheck: POST 하나, kind thesis 고정, owner 도장, source_bot_id는 보내지 않는다', async () => {
		const f = fake(() => ({ status: 201, body: { id: 9 } }));
		const r = await insertThesisCheck(f.repo, row);
		expect(r).toEqual({
			data: { id: 9, created: true },
			error: null,
			missing: false,
			notReady: false
		});
		expect(f.requests).toHaveLength(1);
		expect(f.requests[0].method).toBe('POST');
		expect(f.requests[0].body).toMatchObject({
			kind: 'thesis',
			owner_id: OWNER,
			client_ref: 'web:thesis:abc'
		});
		expect(f.requests[0].body).not.toHaveProperty('source_bot_id');
	});
	it('권한 없음(42501, G10 전) = notReady, 표 없음 = missing, 같은 ref(23505) = 이미 남은 행', async () => {
		expect(
			(
				await insertThesisCheck(
					fake(() => ({ status: 403, body: { code: '42501', message: 'denied' } })).repo,
					row
				)
			).notReady
		).toBe(true);
		expect((await insertThesisCheck(fake(() => MISSING).repo, row)).missing).toBe(true);
		const dup = fake((m) =>
			m === 'POST'
				? { status: 409, body: { code: '23505', message: 'dup' } }
				: {
						status: 200,
						body: [
							{
								id: 7,
								kind: 'thesis',
								plan_id: P1,
								plan_version: 2,
								as_of: '2026-12-17',
								result: { core: 'yes', finance: 'yes', premise: 'yes', outcome: 'keep' },
								note: null,
								source_bot_id: null,
								client_ref: 'web:thesis:abc'
							}
						]
					}
		);
		expect((await insertThesisCheck(dup.repo, row)).data).toMatchObject({
			id: 7,
			created: false,
			row: { id: 7, as_of: '2026-12-17', note: null }
		});
		expect(dup.requests.filter((q) => q.method === 'POST')).toHaveLength(1);
	});
	it('listThesisChecks: 계획·kind thesis·owner 조건, 최신순 N건', async () => {
		const f = fake(() => ({ status: 200, body: [] }));
		await listThesisChecks(f.repo, P1, 4);
		const q = f.requests[0];
		expect(q.params.get('plan_id')).toBe('eq.' + P1);
		expect(q.params.get('kind')).toBe('eq.thesis');
		expect(q.params.get('owner_id')).toBe('eq.' + OWNER);
		expect(q.params.get('limit')).toBe('4');
		expect(q.params.get('order')).toBe('as_of.desc,id.desc');
		expect((await listThesisChecks(fake(() => MISSING).repo, P1, 4)).missing).toBe(true);
	});
});
