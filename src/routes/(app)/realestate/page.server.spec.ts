/**
 * FE-12 /realestate load: 읽기만 · 키는 이 load로만(없으면 null) · 단지 실패=전체 오류(원문 숨김) ·
 * 가격만 실패하면 가격 없이. 키 값은 자리 표시 값만 쓴다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

type AnyLoader = (...args: unknown[]) => Promise<unknown>;

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listReComplexesForMap: vi.fn<AnyLoader>(),
	listRecentComplexSnapshots: vi.fn<AnyLoader>(),
	listReBriefs: vi.fn<AnyLoader>(),
	listReMarketStats: vi.fn<AnyLoader>()
}));
vi.mock('$lib/server/repo', () => repo);
const env = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));
vi.mock('$env/dynamic/public', () => env);

import { load } from './+page.server';

const ROW = {
	id: '00000000-0000-4000-8000-000000000001',
	name: '샘플',
	sido: '경기도',
	sigungu: '파주시',
	address: null,
	lat: 37.7,
	lng: 126.73,
	households: 100,
	built_year: 2020,
	main_type: null,
	total_score: 70,
	rating: 4,
	is_target: true,
	roles: ['target']
};
const NOGEO = { ...ROW, id: '00000000-0000-4000-8000-000000000002', lat: null, lng: null };

type Out = {
	mapKeyId: string | null;
	error: string | null;
	priceError: string | null;
	items: Array<{ id: string; medPrice: number | null }>;
	located: number;
	missing: number;
	query: { tab: string };
	todayKst: string;
	briefs: Array<{ id: string }>;
	trend: null | { rows: Array<{ region: string }>; columns: Array<{ asOf: string }> };
	trendQuery: { src: string; cad: string; metric: string };
};
const run = async (search = '?tab=map') =>
	(await (load as unknown as (e: unknown) => Promise<Out>)({
		locals: { user: { id: 'u' }, supabase: {} },
		url: new URL('http://x/realestate' + search)
	})) as Out;

afterEach(() => {
	vi.clearAllMocks();
	env.env = {};
});

describe('FE-12 /realestate load', () => {
	it('키가 없으면 null, 있으면 다듬어 그대로(모양이 이상하면 null)', async () => {
		repo.listReComplexesForMap.mockResolvedValue({ data: [ROW, NOGEO], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
		expect((await run('?tab=map')).mapKeyId).toBeNull();
		env.env = { PUBLIC_NAVER_MAP_KEY_ID: '  placeholderKey01 ' };
		expect((await run('?tab=map')).mapKeyId).toBe('placeholderKey01');
		env.env = { PUBLIC_NAVER_MAP_KEY_ID: 'bad key"><script>' };
		expect((await run('?tab=map')).mapKeyId).toBeNull();
		env.env = { PUBLIC_NAVER_MAP_KEY_ID: '' };
		expect((await run('?tab=map')).mapKeyId).toBeNull();
	});

	it('좌표 없는 단지는 목록에 남고 수가 따로 잡힌다 · 스냅샷은 단지 id로만', async () => {
		repo.listReComplexesForMap.mockResolvedValue({ data: [ROW, NOGEO], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({
			data: [{ complex_id: ROW.id, as_of: '2026-11-04', med_price: 59600 }],
			error: null
		});
		const out = await run('?tab=map');
		expect(out.query.tab).toBe('map');
		expect(out.located).toBe(1);
		expect(out.missing).toBe(1);
		expect(out.items.map((i) => i.id)).toEqual([ROW.id, NOGEO.id]);
		expect(out.items[0].medPrice).toBe(59600);
		expect(repo.listRecentComplexSnapshots).toHaveBeenCalledWith({}, [ROW.id, NOGEO.id]);
	});

	it('브리핑·시세·청약 탭(기본 탭 포함)은 단지 자료와 지도 키를 읽지도 내려주지도 않는다', async () => {
		env.env = { PUBLIC_NAVER_MAP_KEY_ID: 'placeholderKey01' };
		repo.listReBriefs.mockResolvedValue({ data: [], error: null });
		repo.listReMarketStats.mockResolvedValue({ data: [], error: null });
		const want: Record<string, string> = {
			'': 'brief',
			'?tab=brief': 'brief',
			'?tab=trend': 'trend',
			'?tab=subs': 'subs',
			'?tab=zzz': 'brief'
		};
		for (const [q, tab] of Object.entries(want)) {
			const out = await run(q);
			expect(out.query.tab).toBe(tab);
			expect(out.items).toEqual([]);
			expect(out.mapKeyId).toBeNull();
		}
		expect(repo.listReComplexesForMap).not.toHaveBeenCalled();
		expect(repo.listRecentComplexSnapshots).not.toHaveBeenCalled();
	});

	it('청약 탭은 아무 자료도 읽지 않는다', async () => {
		const out = await run('?tab=subs');
		expect(out.briefs).toEqual([]);
		expect(out.trend).toBeNull();
		expect(repo.listReBriefs).not.toHaveBeenCalled();
		expect(repo.listReMarketStats).not.toHaveBeenCalled();
		expect(repo.listReComplexesForMap).not.toHaveBeenCalled();
	});

	it('오늘 브리핑 탭: 브리핑 목록만 읽고(시세·단지는 안 읽음) 오늘(KST) 날짜를 같이 준다', async () => {
		repo.listReBriefs.mockResolvedValue({
			data: [{ id: 'b1' }, { id: 'b2' }],
			error: null
		});
		const out = await run('?tab=brief');
		expect(out.briefs.map((b) => b.id)).toEqual(['b1', 'b2']);
		expect(out.error).toBeNull();
		expect(out.todayKst).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(repo.listReBriefs).toHaveBeenCalledTimes(1);
		expect(repo.listReMarketStats).not.toHaveBeenCalled();
		expect(repo.listReComplexesForMap).not.toHaveBeenCalled();
	});

	it('오늘 날짜는 KST 기준(UTC 15시 이후는 다음 날)', async () => {
		repo.listReBriefs.mockResolvedValue({ data: [], error: null });
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date('2026-12-03T16:30:00Z'));
			expect((await run('?tab=brief')).todayKst).toBe('2026-12-04');
			vi.setSystemTime(new Date('2026-12-03T14:30:00Z'));
			expect((await run('?tab=brief')).todayKst).toBe('2026-12-03');
		} finally {
			vi.useRealTimers();
		}
	});

	it('브리핑을 못 읽으면 일반 문구만(원문 숨김)', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReBriefs.mockResolvedValue({
			data: [{ id: 'leak' }],
			error: { code: '42501', message: 'permission denied for table reports' }
		});
		const out = await run('?tab=brief');
		expect(out.error).toBe('목록을 불러오지 못했어요.');
		expect(out.briefs).toEqual([]);
		expect(JSON.stringify(out)).not.toContain('permission denied');
		err.mockRestore();
	});

	it('시세 동향 탭: 주소의 출처·주기·지표로 읽고(허용 밖이면 기본값) 표 모양으로 내려준다', async () => {
		repo.listReMarketStats.mockResolvedValue({
			data: [
				{
					as_of: '2026-11-23',
					published_at: '2026-11-26',
					region: '서울',
					value: 0.01,
					link: null
				},
				{ as_of: '2026-11-16', published_at: '2026-11-19', region: '서울', value: 0.03, link: null }
			],
			error: null
		});
		const out = await run('?tab=trend&src=kb&cad=weekly&metric=buyer_dominance');
		expect(repo.listReMarketStats).toHaveBeenCalledWith(
			{},
			{ src: 'kb', cad: 'weekly', metric: 'buyer_dominance' }
		);
		expect(out.trend?.columns.map((c) => c.asOf)).toEqual(['2026-11-23', '2026-11-16']);
		expect(out.trend?.rows.map((r) => r.region)).toEqual(['서울']);
		expect(out.trendQuery).toEqual({ src: 'kb', cad: 'weekly', metric: 'buyer_dominance' });
		expect(repo.listReBriefs).not.toHaveBeenCalled();

		await run('?tab=trend&src=zzz&metric=buyer_dominance');
		expect(repo.listReMarketStats).toHaveBeenLastCalledWith(
			{},
			{ src: 'reb', cad: 'weekly', metric: 'sale' }
		);
	});

	it('시세를 못 읽으면 일반 문구만(원문 숨김), 표는 없다', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReMarketStats.mockResolvedValue({
			data: [],
			error: { code: '57014', message: 'canceling statement due to statement timeout' }
		});
		const out = await run('?tab=trend');
		expect(out.error).toBe('목록을 불러오지 못했어요.');
		expect(out.trend).toBeNull();
		expect(JSON.stringify(out)).not.toContain('statement timeout');
		err.mockRestore();
	});

	it('관심 단지 탭은 단지를 읽지만 지도 키는 지도 탭에만 내려준다', async () => {
		repo.listReComplexesForMap.mockResolvedValue({ data: [ROW], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
		env.env = { PUBLIC_NAVER_MAP_KEY_ID: 'placeholderKey01' };
		const w = await run('?tab=watch');
		expect(w.items).toHaveLength(1);
		expect(w.mapKeyId).toBeNull();
		expect((await run('?tab=map')).mapKeyId).toBe('placeholderKey01');
	});

	it('단지를 못 읽으면 일반 문구만(원문 숨김), 스냅샷은 읽지 않는다', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReComplexesForMap.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'permission denied for table re_complexes' }
		});
		const out = await run();
		expect(out.error).toBe('목록을 불러오지 못했어요.');
		expect(JSON.stringify(out)).not.toContain('permission denied');
		expect(out.items).toEqual([]);
		expect(repo.listRecentComplexSnapshots).not.toHaveBeenCalled();
		err.mockRestore();
	});

	it('가격만 실패하면 가격 없이 보이고 priceError', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReComplexesForMap.mockResolvedValue({ data: [ROW], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({
			data: [{ complex_id: ROW.id, as_of: '2026-11-04', med_price: 1 }],
			error: { message: 'x' }
		});
		const out = await run();
		expect(out.error).toBeNull();
		expect(out.priceError).toBe('정보를 불러오지 못했어요.');
		expect(out.items[0].medPrice).toBeNull();
		err.mockRestore();
	});

	it('로그인 안 했으면 401', async () => {
		await expect(
			(load as unknown as (e: unknown) => Promise<unknown>)({
				locals: { user: null, supabase: {} },
				url: new URL('http://x/realestate')
			})
		).rejects.toMatchObject({ status: 401 });
	});
});
