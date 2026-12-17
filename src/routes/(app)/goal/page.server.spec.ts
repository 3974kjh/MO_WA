import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPositionCards: vi.fn(),
	loadDashboardValuation: vi.fn(),
	listReturnSeries: vi.fn()
}));
vi.mock('$lib/server/repo', () => repo);

import { load } from './+page.server';

const card = (o: Record<string, unknown>) => ({
	id: 'p1',
	instrument_id: 'i1',
	status: 'holding',
	currency: 'KRW',
	qty: 10,
	avg_price: 1000,
	label: { id: 'i1', name: '삼성전자', ticker: '005930' },
	...o
});

const run = (user: unknown) =>
	load({ locals: { user, supabase: {} } } as never) as Promise<{
		title: string;
		holdings: Array<{
			id: string;
			name: string;
			ticker: string | null;
			currency: string;
			valueKrw: number | null;
		}>;
		holdingsError: string | null;
		returnSeries: { status: string; asOf?: string; series?: Array<Record<string, unknown>> };
	}>;

beforeEach(() => {
	repo.listPositionCards.mockReset();
	repo.loadDashboardValuation.mockReset();
	repo.listReturnSeries.mockReset();
	// 기본: 표가 아직 없음(마이그레이션 적용 전)
	repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: true });
});

describe('/goal load (G4)', () => {
	it('비로그인은 401이고 DB를 읽지 않는다', async () => {
		await expect(Promise.resolve().then(() => run(null))).rejects.toMatchObject({ status: 401 });
		expect(repo.listPositionCards).not.toHaveBeenCalled();
	});
	it('보유 종목만(계획·종료·수량 0 제외), 평가금액은 valuation 값, 과거 데이터는 unavailable', async () => {
		repo.listPositionCards.mockResolvedValue({
			data: [
				card({}),
				card({ id: 'p2', currency: 'USD', label: { name: '알파벳', ticker: 'GOOGL' } }),
				card({ id: 'p3', status: 'planned' }),
				card({ id: 'p4', status: 'closed' }),
				card({ id: 'p5', qty: 0 }),
				card({ id: 'p6', qty: null })
			],
			error: null
		});
		repo.loadDashboardValuation.mockResolvedValue({
			data: {
				positions: [
					{ id: 'p1', valueKrw: 700_000 },
					{ id: 'p2', valueKrw: null }
				]
			},
			error: null
		});
		const d = await run({ id: 'u1' });
		expect(d.title).toBe('목표 전략');
		expect(d.holdings).toEqual([
			{ id: 'p1', name: '삼성전자', ticker: '005930', currency: 'KRW', valueKrw: 700_000 },
			{ id: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', valueKrw: null }
		]);
		expect(d.holdingsError).toBeNull();
		expect(d).not.toHaveProperty('returns');
	});
	it('이름이 없으면 티커, 둘 다 없으면 안내 이름', async () => {
		repo.listPositionCards.mockResolvedValue({
			data: [card({ label: { name: ' ', ticker: 'AAA' } }), card({ id: 'p2', label: null })],
			error: null
		});
		repo.loadDashboardValuation.mockResolvedValue({ data: { positions: [] }, error: null });
		const d = await run({ id: 'u1' });
		expect(d.holdings.map((h) => h.name)).toEqual(['AAA', '이름 없는 종목']);
	});
	it('읽기 실패: 빈 목록 + 일반 문구만(DB 원문 없음)', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listPositionCards.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'permission denied for table secret_tbl' }
		});
		const d = await run({ id: 'u1' });
		expect(d.holdings).toEqual([]);
		expect(d.holdingsError).toBe('정보를 불러오지 못했어요.');
		expect(JSON.stringify(d)).not.toContain('secret_tbl');
		spy.mockRestore();
	});
	it('가치 계산만 실패해도 종목은 보이고 평가금액만 비어 있다', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listPositionCards.mockResolvedValue({ data: [card({})], error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: null, error: new Error('x') });
		const d = await run({ id: 'u1' });
		expect(d.holdings).toEqual([
			{ id: 'p1', name: '삼성전자', ticker: '005930', currency: 'KRW', valueKrw: null }
		]);
		expect(d.holdingsError).toBe('정보를 불러오지 못했어요.');
		spy.mockRestore();
	});
});

const levels = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);
const series = (over: Record<string, unknown> = {}) => ({
	series_key: 'US:GOOGL',
	name: 'Alphabet',
	asset_class: 'stock',
	market: 'NASDAQ',
	currency: 'USD',
	basis: 'total_return',
	dividends_included: true,
	first_month: '2016-01',
	last_month: '2026-11',
	levels: levels(131),
	source: {},
	quality: { flagged_months: [] },
	sha256: 'a'.repeat(64),
	fetched_at: '2026-12-18T07:05:00+09:00',
	archived_at: null,
	...over
});
const heldTwo = () => {
	repo.listPositionCards.mockResolvedValue({
		data: [
			card({}),
			card({ id: 'p2', currency: 'USD', label: { name: '알파벳', ticker: 'GOOGL' } })
		],
		error: null
	});
	repo.loadDashboardValuation.mockResolvedValue({
		data: {
			positions: [
				{ id: 'p1', valueKrw: 700_000 },
				{ id: 'p2', valueKrw: 900_000 }
			]
		},
		error: null
	});
};

describe('/goal load — 과거 시계열(G7b·G8), 표가 없어도 안전', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-18T10:00:00+09:00'));
	});
	afterEach(() => vi.useRealTimers());

	it('표가 아직 없으면(마이그레이션 전) 오류 없이 준비 중 그대로: returnSeries unavailable, 보유는 그대로', async () => {
		heldTwo();
		const d = await run({ id: 'u1' });
		expect(d.returnSeries).toEqual({ status: 'unavailable' });
		expect(d.holdingsError).toBeNull();
		expect(d.holdings.map((h) => h.id)).toEqual(['p1', 'p2']);
	});
	it('읽다 던지거나 일반 DB 오류여도 페이지는 살아 있고 준비 중(원문은 로그에만)', async () => {
		heldTwo();
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReturnSeries.mockRejectedValue(new Error('boom'));
		expect((await run({ id: 'u1' })).returnSeries).toEqual({ status: 'unavailable' });
		repo.listReturnSeries.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'permission denied for secret_tbl' },
			missing: false
		});
		const d = await run({ id: 'u1' });
		expect(d.returnSeries).toEqual({ status: 'unavailable' });
		expect(JSON.stringify(d)).not.toContain('secret_tbl');
		expect(d.holdingsError).toBeNull();
		spy.mockRestore();
	});
	it('표는 있으나 시리즈가 아직 없으면 empty', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: false });
		expect((await run({ id: 'u1' })).returnSeries).toEqual({ status: 'empty' });
	});
	it('읽는 키: 보유 종목(KRX:코드·US:티커) + FX:USDKRW + 기준 지수 3개만, 중복 없음', async () => {
		heldTwo();
		await run({ id: 'u1' });
		const opts = repo.listReturnSeries.mock.calls[0][1] as { keys: string[] };
		expect(opts.keys).toEqual([
			'KRX:005930',
			'US:GOOGL',
			'FX:USDKRW',
			'IDX:SP500TR',
			'US:SPY',
			'IDX:KOSPI'
		]);
		expect(repo.listReturnSeries).toHaveBeenCalledTimes(1);
	});
	it('보유가 없어도 환율·기준 지수는 읽는다', async () => {
		repo.listPositionCards.mockResolvedValue({ data: [], error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: { positions: [] }, error: null });
		await run({ id: 'u1' });
		expect((repo.listReturnSeries.mock.calls[0][1] as { keys: string[] }).keys).toEqual([
			'FX:USDKRW',
			'IDX:SP500TR',
			'US:SPY',
			'IDX:KOSPI'
		]);
	});
	it('ready(G8): 확률 계산용 levels와 출처 요약(1순위·검증·정규장·해시 8자리)을 넘기고, 판단 보류는 오늘(KST)로 다시 계산', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({
			data: [
				series({
					source: { primary: 'fdr', cross_check: 'stooq', krx_regular_close: false, secret: 'x' }
				}),
				series({
					series_key: 'KRX:005930',
					first_month: '2024-01',
					last_month: '2026-06',
					levels: levels(30),
					source: { primary: 'fdr', krx_regular_close: true }
				})
			],
			error: null,
			missing: false
		});
		const d = await run({ id: 'u1' });
		expect(d.returnSeries.status).toBe('ready');
		expect(d.returnSeries.asOf).toBe('2026-12-18');
		const [g, k] = d.returnSeries.series!;
		expect(g.levels).toEqual(levels(131));
		expect(k.levels).toEqual(levels(30));
		expect(g).toMatchObject({
			series_key: 'US:GOOGL',
			name: 'Alphabet',
			primary: 'fdr',
			crossCheck: 'stooq',
			krxRegularClose: false,
			sha8: 'aaaaaaaa'
		});
		expect(k).toMatchObject({ crossCheck: null, krxRegularClose: true });
		expect((g.hold as { historyMonths: number }).historyMonths).toBe(130);
		expect(g.hold).toMatchObject({ hold: false, reasons: [] });
		expect(k.hold).toMatchObject({ hold: true });
		expect((k.hold as { reasons: string[] }).reasons).toEqual(['SHORT_HISTORY', 'STALE']);
		// 원본 출처 객체·전체 해시·품질 상세는 싣지 않는다
		expect(g).not.toHaveProperty('sha256');
		expect(g).not.toHaveProperty('source');
		expect(g).not.toHaveProperty('quality');
		expect(JSON.stringify(d.returnSeries)).not.toContain('secret');
	});
	it('저장된 hold를 믿지 않는다: 같은 행도 날짜가 지나면 STALE', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({ data: [series()], error: null, missing: false });
		vi.setSystemTime(new Date('2027-04-02T10:00:00+09:00'));
		const d = await run({ id: 'u1' });
		expect((d.returnSeries.series![0].hold as { reasons: string[] }).reasons).toContain('STALE');
	});
	it('보유 목록은 시계열 유무와 상관없이 같다(읽기만, 쓰기 함수 호출 없음)', async () => {
		heldTwo();
		const a = await run({ id: 'u1' });
		repo.listReturnSeries.mockResolvedValue({ data: [series()], error: null, missing: false });
		const b = await run({ id: 'u1' });
		expect(b.holdings).toEqual(a.holdings);
		expect(
			Object.keys(repo).filter((k) => /^(insert|update|upsert|delete|archive)/.test(k))
		).toEqual([]);
	});
});
