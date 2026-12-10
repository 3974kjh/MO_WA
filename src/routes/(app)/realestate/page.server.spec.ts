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
	listReMarketStats: vi.fn<AnyLoader>(),
	listReSubscriptions: vi.fn<AnyLoader>(),
	listUpcomingSubscriptions: vi.fn<AnyLoader>(),
	getReSyncAsOf: vi.fn<AnyLoader>(),
	loadHousehold: vi.fn<AnyLoader>(),
	loadDashboardValuation: vi.fn<AnyLoader>()
}));
vi.mock('$lib/server/repo', () => repo);
// t520u: 동기화 완료일 기본값은 '기록 없음'(null) → 없어진 매물 없음
repo.getReSyncAsOf.mockResolvedValue({ data: null, error: null });
repo.listUpcomingSubscriptions.mockResolvedValue({ data: [], error: null });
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
	weekly: null | {
		today: string;
		added: Array<{ id: string }>;
		gone: Array<{ id: string }>;
		moves: Array<{ id: string; kind: string; delta: number }>;
		subs: Array<{ id: string; whenText: string }>;
	};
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
		expect(repo.listRecentComplexSnapshots).toHaveBeenCalledWith(
			{},
			[ROW.id, NOGEO.id],
			out.todayKst
		);
		// 지도 탭은 이번 주 변화(청약 읽기)를 만들지 않는다
		expect(out.weekly).toBeNull();
		expect(repo.listUpcomingSubscriptions).not.toHaveBeenCalled();
	});

	it('브리핑·시세·청약 탭(기본 탭 포함)은 단지 자료와 지도 키를 읽지도 내려주지도 않는다', async () => {
		env.env = { PUBLIC_NAVER_MAP_KEY_ID: 'placeholderKey01' };
		repo.listReBriefs.mockResolvedValue({ data: [], error: null });
		repo.listReMarketStats.mockResolvedValue({ data: [], error: null });
		repo.listReSubscriptions.mockResolvedValue({ data: [], error: null });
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

	it('청약 탭은 공고와 청약 동기화 완료일만 읽는다(단지·브리핑·시세는 안 읽음)', async () => {
		repo.listReSubscriptions.mockResolvedValue({ data: [], error: null });
		const out = await run('?tab=subs');
		expect(out.briefs).toEqual([]);
		expect(out.trend).toBeNull();
		expect(repo.listReSubscriptions).toHaveBeenCalledTimes(1);
		expect(repo.getReSyncAsOf).toHaveBeenCalledWith({}, 'subscriptions');
		expect(repo.listReBriefs).not.toHaveBeenCalled();
		expect(repo.listReMarketStats).not.toHaveBeenCalled();
		expect(repo.listReComplexesForMap).not.toHaveBeenCalled();
	});

	it('t520u 청약: 완료일보다 먼저 마지막으로 본 공고는 없어진 공고 · 맨 아래', async () => {
		const sub = (id: string, o: Record<string, unknown>) => ({
			id,
			external_id: id,
			name: id,
			sido: null,
			sigungu: null,
			households: null,
			apply_start: '2099-01-02',
			apply_end: '2099-01-03',
			announce_date: null,
			price_range: null,
			link: null,
			...o
		});
		repo.listReSubscriptions.mockResolvedValue({
			data: [
				sub('gone-a', { last_seen_date: '2026-12-06' }),
				sub('live-b', { last_seen_date: '2026-12-08', apply_start: '2099-02-01' }),
				sub('live-c', { last_seen_date: '2026-12-08' })
			],
			error: null
		});
		repo.getReSyncAsOf.mockResolvedValueOnce({ data: '2026-12-08', error: null });
		const out = (await run('?tab=subs')) as unknown as {
			subs: {
				items: Array<{ id: string; gone: boolean; goneNote: string | null }>;
				syncAsOf: string;
			};
		};
		expect(out.subs.syncAsOf).toBe('2026-12-08');
		expect(out.subs.items.map((i) => i.id)).toEqual(['live-c', 'live-b', 'gone-a']);
		expect(out.subs.items[2]).toMatchObject({ gone: true, goneNote: '12월 6일까지 확인' });
	});

	it('t520u 청약: 완료 기록이 없으면(마이그레이션 전·동기화 전) 아무것도 없어지지 않는다', async () => {
		repo.listReSubscriptions.mockResolvedValue({
			data: [
				{
					id: 'x',
					external_id: 'x',
					name: 'x',
					sido: null,
					sigungu: null,
					households: null,
					apply_start: null,
					apply_end: null,
					announce_date: null,
					price_range: null,
					link: null
				}
			],
			error: null
		});
		const out = (await run('?tab=subs')) as unknown as {
			subs: { items: Array<{ gone: boolean }> };
		};
		expect(out.subs.items.map((i) => i.gone)).toEqual([false]);
	});

	it('t520u 관심 단지·지도: 완료일 이전에 마지막으로 본 단지는 gone · 정렬과 무관하게 맨 아래', async () => {
		const top = {
			...ROW,
			id: '00000000-0000-4000-8000-0000000000a1',
			last_seen_date: '2026-12-05'
		};
		const low = {
			...ROW,
			id: '00000000-0000-4000-8000-0000000000a2',
			total_score: 10,
			rating: null,
			is_target: false,
			last_seen_date: '2026-12-08'
		};
		repo.listReComplexesForMap.mockResolvedValue({ data: [top, low], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
		repo.getReSyncAsOf.mockResolvedValueOnce({ data: '2026-12-08', error: null });
		const out = (await run('?tab=watch')) as unknown as {
			items: Array<{ id: string; gone: boolean; rank: number }>;
			goneCount: number;
			syncAsOf: string;
		};
		expect(repo.getReSyncAsOf).toHaveBeenCalledWith({}, 'complexes');
		expect(out.syncAsOf).toBe('2026-12-08');
		expect(out.goneCount).toBe(1);
		expect(out.items.map((i) => [i.id.slice(-2), i.gone])).toEqual([
			['a2', false],
			['a1', true]
		]);
	});

	it('t520u 동기화 완료일을 못 읽어도 화면은 그대로(없어진 매물만 없음)', async () => {
		repo.listReComplexesForMap.mockResolvedValue({ data: [ROW], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
		repo.getReSyncAsOf.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
		const out = (await run('?tab=map')) as unknown as { error: string | null; goneCount: number };
		expect(out.error).toBeNull();
		expect(out.goneCount).toBe(0);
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

	describe('B3 이번 주 변화(관심 단지 탭)', () => {
		const A = {
			...ROW,
			id: '00000000-0000-4000-8000-0000000000b1',
			name: '가단지',
			created_at: '2026-11-01T00:00:00Z'
		};
		const NEW = {
			...ROW,
			id: '00000000-0000-4000-8000-0000000000b2',
			name: '새단지',
			created_at: new Date().toISOString()
		};
		const GONE = {
			...ROW,
			id: '00000000-0000-4000-8000-0000000000b3',
			name: '없어진단지',
			created_at: '2026-11-01T00:00:00Z'
		};
		const day = (n: number) =>
			new Date(Date.now() + 9 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

		it('새 단지·없어진 매물·호가 변화·곧 시작하는 청약을 모은다(관심 단지 탭만, 청약은 읽기 전용 조회)', async () => {
			repo.listReComplexesForMap.mockResolvedValue({
				data: [
					{ ...A, last_seen_date: day(0) },
					{ ...NEW, last_seen_date: day(0) },
					{ ...GONE, last_seen_date: day(-3) }
				],
				error: null
			});
			repo.listRecentComplexSnapshots.mockResolvedValue({
				data: [
					{ complex_id: A.id, as_of: day(-4), med_price: 1, ask_min: 60000 },
					{ complex_id: A.id, as_of: day(0), med_price: 1, ask_min: 57000 }
				],
				error: null
			});
			repo.getReSyncAsOf.mockResolvedValueOnce({ data: day(0), error: null });
			repo.getReSyncAsOf.mockResolvedValueOnce({ data: day(0), error: null });
			repo.listUpcomingSubscriptions.mockResolvedValueOnce({
				data: [
					{
						id: 's1',
						name: '청약1',
						sido: '서울',
						sigungu: null,
						apply_start: day(2),
						last_seen_date: day(0)
					}
				],
				error: null
			});
			const out = await run('?tab=watch');
			expect(repo.getReSyncAsOf).toHaveBeenCalledWith({}, 'subscriptions');
			expect(repo.listUpcomingSubscriptions).toHaveBeenCalledWith({}, day(0), day(7));
			expect(out.weekly!.added.map((c) => c.id)).toEqual([NEW.id]);
			expect(out.weekly!.gone.map((c) => c.id)).toEqual([GONE.id]);
			expect(out.weekly!.moves).toEqual([
				expect.objectContaining({ id: A.id, kind: 'ask', delta: -3000 })
			]);
			expect(out.weekly!.subs.map((s) => [s.id, s.whenText])).toEqual([['s1', 'D-2']]);
		});

		it('바뀐 게 없으면 카드 자료 자체가 null(화면에서 숨김)', async () => {
			repo.listReComplexesForMap.mockResolvedValue({
				data: [{ ...A, last_seen_date: day(0) }],
				error: null
			});
			repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
			repo.getReSyncAsOf.mockResolvedValueOnce({ data: day(0), error: null });
			expect((await run('?tab=watch')).weekly).toBeNull();
		});

		it('청약 읽기가 실패해도 카드의 나머지는 남고 원문은 로그에만', async () => {
			const err = vi.spyOn(console, 'error').mockImplementation(() => {});
			repo.listReComplexesForMap.mockResolvedValue({
				data: [
					{ ...A, last_seen_date: day(0) },
					{ ...GONE, last_seen_date: day(-3) }
				],
				error: null
			});
			repo.listRecentComplexSnapshots.mockResolvedValue({ data: [], error: null });
			repo.getReSyncAsOf.mockResolvedValueOnce({ data: day(0), error: null });
			repo.listUpcomingSubscriptions.mockResolvedValueOnce({
				data: [],
				error: { code: '42501', message: 'permission denied for table re_subscriptions' }
			});
			const out = await run('?tab=watch');
			expect(out.weekly!.gone).toHaveLength(1);
			expect(out.weekly!.subs).toEqual([]);
			expect(JSON.stringify(out)).not.toContain('permission denied');
			expect(err).toHaveBeenCalled();
			err.mockRestore();
		});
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

describe('B6 /realestate?tab=budget load(읽기만, 계산은 브라우저)', () => {
	const A = {
		...ROW,
		id: '00000000-0000-4000-8000-0000000000c1',
		name: '예산단지',
		households: 800,
		last_seen_date: null
	};
	type BOut = {
		budget: {
			hh: { netKrw: number; stockKrw: number | null; month: string } | null;
			hhState: string;
			candidates: Array<{ id: string; medMan: number | null; askMan: number | null }>;
			candError: string | null;
			priceAsOf: string | null;
		} | null;
		items: unknown[];
	};
	const go = async () => (await run('?tab=budget')) as unknown as BOut;
	const hhData = {
		accounts: [],
		flows: [],
		settings: { include_stocks: false, surplus_save_pct: 0 },
		balances: [],
		flowValues: []
	};
	const happy = () => {
		repo.listReComplexesForMap.mockResolvedValue({ data: [A], error: null });
		repo.listRecentComplexSnapshots.mockResolvedValue({
			data: [
				{ complex_id: A.id, as_of: '2026-12-01', med_price: 45000, ask_min: 47000, ask_max: 50000 }
			],
			error: null
		});
		repo.loadHousehold.mockResolvedValue({ data: hhData, error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: { totalKrw: 12_000_000 }, error: null });
	};

	it('후보 단지(실거래 중앙값·호가)와 가계 요약을 준다. 다른 탭은 budget이 null', async () => {
		happy();
		const o = await go();
		expect(o.budget?.hhState).toBe('ok');
		expect(o.budget?.hh).toMatchObject({ netKrw: 0, stockKrw: 12_000_000 });
		expect(o.budget?.candidates).toMatchObject([{ id: A.id, medMan: 45000, askMan: 47000 }]);
		expect(o.budget?.priceAsOf).toBe('2026-12-01');
		expect(o.budget?.candError).toBeNull();
		expect(o.items).toEqual([]);
		expect(repo.loadHousehold).toHaveBeenCalledTimes(1);
		repo.listReBriefs.mockResolvedValue({ data: [], error: null });
		const brief = (await run('?tab=brief')) as unknown as BOut;
		expect(brief.budget).toBeNull();
	});
	it('가계 표가 없으면 missing, 오류면 error — 단지는 그대로, 원문은 화면에 안 나간다', async () => {
		happy();
		repo.loadHousehold.mockResolvedValue({ data: null, error: null, missing: true });
		let o = await go();
		expect(o.budget).toMatchObject({ hh: null, hhState: 'missing' });
		expect(o.budget?.candidates).toHaveLength(1);
		repo.loadHousehold.mockResolvedValue({ data: null, error: { message: 'secret-db-detail' } });
		o = await go();
		expect(o.budget).toMatchObject({ hh: null, hhState: 'error' });
		expect(JSON.stringify(o)).not.toContain('secret-db-detail');
	});
	it('단지 읽기 실패는 일반 문구만, 가격 실패는 가격 없이 후보를 보인다', async () => {
		happy();
		repo.listReComplexesForMap.mockResolvedValue({
			data: [],
			error: { message: 'secret-db-detail' }
		});
		let o = await go();
		expect(o.budget?.candError).toBeTruthy();
		expect(o.budget?.candidates).toEqual([]);
		expect(JSON.stringify(o)).not.toContain('secret-db-detail');
		happy();
		repo.listRecentComplexSnapshots.mockResolvedValue({
			data: [],
			error: { message: 'secret-db-detail' }
		});
		o = await go();
		expect(o.budget?.candidates).toMatchObject([{ id: A.id, medMan: null, askMan: null }]);
		expect(JSON.stringify(o)).not.toContain('secret-db-detail');
	});
	it('주식 평가를 못 읽어도 가계 요약은 나온다(주식만 빠짐)', async () => {
		happy();
		repo.loadDashboardValuation.mockResolvedValue({ data: null, error: { message: 'x' } });
		const o = await go();
		expect(o.budget?.hh?.stockKrw).toBeNull();
	});
});
