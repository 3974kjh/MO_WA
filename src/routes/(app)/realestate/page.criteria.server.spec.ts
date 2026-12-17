/**
 * R2 /realestate 매수 기준: load 는 모든 탭에 criteria 를 싣고(없으면 기본값) · 못 읽으면 원문 없이 error ·
 * saveCriteria 액션은 서버가 다시 검사하고(범위 밖 400) · 충돌 409 · 오류 500(원문 숨김) · 저장 주체는 항상 web.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CRITERIA, cloneCriteria } from '$lib/realestate/criteria';

type AnyLoader = (...args: unknown[]) => Promise<unknown>;
const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ marker: 'repo' })),
	getReCriteria: vi.fn<AnyLoader>(),
	saveReCriteria: vi.fn<AnyLoader>(),
	listReBriefs: vi.fn<AnyLoader>(),
	listReComplexesForMap: vi.fn<AnyLoader>(),
	listRecentComplexSnapshots: vi.fn<AnyLoader>(),
	listReMarketStats: vi.fn<AnyLoader>(),
	listReSubscriptions: vi.fn<AnyLoader>(),
	listUpcomingSubscriptions: vi.fn<AnyLoader>(),
	getReSyncAsOf: vi.fn<AnyLoader>(),
	loadHousehold: vi.fn<AnyLoader>(),
	loadDashboardValuation: vi.fn<AnyLoader>()
}));
vi.mock('$lib/server/repo', () => repo);
vi.mock('$env/dynamic/public', () => ({ env: {} }));

import { actions, load } from './+page.server';

const T1 = '2026-12-18T01:00:00.123456+00:00';
type CriteriaOut = {
	value: { max_price_man: number };
	isDefault: boolean;
	updatedAt: string | null;
	updatedBy: string | null;
	error: boolean;
};
const run = async (search: string) =>
	(
		await (load as unknown as (e: unknown) => Promise<{ criteria: CriteriaOut }>)({
			locals: { user: { id: 'u' }, supabase: {} },
			url: new URL('http://x/realestate' + search)
		})
	).criteria;

function setup() {
	repo.listReBriefs.mockResolvedValue({ data: [], error: null });
	repo.listReMarketStats.mockResolvedValue({ data: [], error: null });
	repo.listReSubscriptions.mockResolvedValue({ data: [], error: null });
	repo.getReSyncAsOf.mockResolvedValue({ data: null, error: null });
	repo.listUpcomingSubscriptions.mockResolvedValue({ data: [], error: null });
	repo.listReComplexesForMap.mockResolvedValue({ data: [], error: null });
	repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
	repo.loadHousehold.mockResolvedValue({ data: null, error: null });
	repo.loadDashboardValuation.mockResolvedValue({ data: null, error: null });
}
afterEach(() => vi.resetAllMocks());

describe('load: criteria', () => {
	it('저장된 적 없으면 기본값(isDefault) — 어느 탭에서도 같은 자료가 실린다', async () => {
		setup();
		repo.getReCriteria.mockResolvedValue({ data: null, error: null });
		for (const tab of ['brief', 'trend', 'subs', 'watch', 'map', 'budget']) {
			const c = await run('?tab=' + tab);
			expect(c, tab).toMatchObject({
				value: DEFAULT_CRITERIA,
				isDefault: true,
				updatedAt: null,
				updatedBy: null,
				error: false
			});
		}
	});

	it('저장된 값 · 저장 시각 · 저장 주체', async () => {
		setup();
		const stored = { ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 60000 };
		repo.getReCriteria.mockResolvedValue({
			data: { criteria: stored, updatedBy: 'bot:hs', updatedAt: T1 },
			error: null
		});
		const c = await run('?tab=brief');
		expect(c).toMatchObject({ isDefault: false, updatedAt: T1, updatedBy: 'bot:hs', error: false });
		expect(c.value.max_price_man).toBe(60000);
	});

	it('깨진 값은 기본값으로 보이되 저장 시각은 남긴다(덮어쓸 수 있게)', async () => {
		setup();
		repo.getReCriteria.mockResolvedValue({
			data: { criteria: null, updatedBy: null, updatedAt: T1 },
			error: null
		});
		expect(await run('?tab=brief')).toMatchObject({ isDefault: true, updatedAt: T1, error: false });
	});

	it('못 읽거나 던지면 error=true · 기본값 · 원문은 응답에 없다 · 탭 자료는 그대로', async () => {
		setup();
		repo.getReCriteria.mockResolvedValue({ data: null, error: { message: 'secret-db-detail' } });
		const c = await run('?tab=brief');
		expect(c).toMatchObject({ error: true, isDefault: true, updatedAt: null });
		repo.getReCriteria.mockRejectedValue(new Error('secret-boom'));
		const c2 = await run('?tab=brief');
		expect(c2.error).toBe(true);
		expect(JSON.stringify([c, c2])).not.toContain('secret');
	});
});

describe('action: saveCriteria', () => {
	const call = async (fields: Record<string, string>) => {
		const fd = new FormData();
		for (const [k, v] of Object.entries(fields)) fd.set(k, v);
		return (await (actions.saveCriteria as unknown as (e: unknown) => Promise<unknown>)({
			request: { formData: async () => fd },
			locals: { user: { id: 'u' }, supabase: {} }
		})) as { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;
	};
	const good = () => JSON.stringify({ ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 60000 });

	it('저장: 서버가 검사한 값 · 저장 주체 web · 보낸 저장 시각 그대로 · 성공 응답', async () => {
		repo.saveReCriteria.mockResolvedValue({ status: 'saved', updatedAt: T1, error: null });
		const out = await call({ criteria: good(), expected: T1 });
		expect(out).toEqual({ ok: true, status: 'saved', updatedAt: T1 });
		const arg = repo.saveReCriteria.mock.calls[0]![1] as {
			criteria: { max_price_man: number };
			updatedBy: string;
			expectedUpdatedAt: string | null;
		};
		expect(arg.updatedBy).toBe('web');
		expect(arg.expectedUpdatedAt).toBe(T1);
		expect(arg.criteria.max_price_man).toBe(60000);
		expect(repo.forUser).toHaveBeenCalledWith({}, 'u');
	});

	it('처음 저장은 expected 가 비어 null 로 간다', async () => {
		repo.saveReCriteria.mockResolvedValue({ status: 'saved', updatedAt: T1, error: null });
		await call({ criteria: good(), expected: '' });
		expect(
			(repo.saveReCriteria.mock.calls[0]![1] as { expectedUpdatedAt: unknown }).expectedUpdatedAt
		).toBeNull();
	});

	it('범위 밖·깨진 값은 400 · 저장 호출 없음(고쳐 저장하지 않는다)', async () => {
		const bad: Record<string, string>[] = [
			{ criteria: JSON.stringify({ ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 500 }) },
			{ criteria: JSON.stringify({ ...cloneCriteria(DEFAULT_CRITERIA), regions: [] }) },
			{ criteria: '{not json' },
			{ criteria: JSON.stringify([1, 2]) },
			{ criteria: 'x'.repeat(30000) },
			{ criteria: good(), expected: 'yesterday' },
			{}
		];
		for (const f of bad) {
			const out = await call(f);
			expect(out.status, JSON.stringify(f).slice(0, 40)).toBe(400);
			expect((out.data as { ok: boolean }).ok).toBe(false);
		}
		expect(repo.saveReCriteria).not.toHaveBeenCalled();
	});

	it('충돌은 409(CONFLICT) · 오류는 500 일반 문구(원문 없음)', async () => {
		repo.saveReCriteria.mockResolvedValue({ status: 'conflict', updatedAt: T1, error: null });
		const c = await call({ criteria: good(), expected: T1 });
		expect(c.status).toBe(409);
		expect(c.data).toMatchObject({ ok: false, code: 'CONFLICT' });
		repo.saveReCriteria.mockResolvedValue({
			status: 'error',
			updatedAt: null,
			error: { message: 'secret-db-detail' }
		});
		const e = await call({ criteria: good() });
		expect(e.status).toBe(500);
		expect(JSON.stringify(e)).not.toContain('secret');
	});

	it('같은 값이면 unchanged 로 성공(멱등)', async () => {
		repo.saveReCriteria.mockResolvedValue({ status: 'unchanged', updatedAt: T1, error: null });
		expect(await call({ criteria: good(), expected: T1 })).toMatchObject({
			ok: true,
			status: 'unchanged'
		});
	});
});
