import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPositionCards: vi.fn(),
	loadDashboardValuation: vi.fn()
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
		returns: { status: string };
	}>;

beforeEach(() => {
	repo.listPositionCards.mockReset();
	repo.loadDashboardValuation.mockReset();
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
		expect(d.returns).toEqual({ status: 'unavailable' });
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
