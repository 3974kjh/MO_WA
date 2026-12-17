import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listReturnSeries: vi.fn()
}));
vi.mock('$lib/server/repo', () => repo);

import { GET } from './+server';

const row = (over: Record<string, unknown> = {}) => ({
	series_key: 'US:GOOGL',
	name: 'Alphabet',
	asset_class: 'stock',
	market: 'NASDAQ',
	currency: 'USD',
	basis: 'total_return',
	dividends_included: true,
	first_month: '2016-01',
	last_month: '2026-11',
	levels: [100, 101, 102],
	source: { primary: 'fdr', secret: 'x' },
	quality: { flagged_months: [] },
	sha256: 'b'.repeat(64),
	fetched_at: '2026-12-18T07:05:00+09:00',
	archived_at: null,
	...over
});
const call = (key: string, user: unknown = { id: 'u1' }) =>
	GET({ params: { key }, locals: { user, supabase: {} } } as never) as Promise<Response>;

beforeEach(() => {
	repo.listReturnSeries.mockReset();
	repo.listReturnSeries.mockResolvedValue({ data: [row()], error: null, missing: false });
});

describe('GET /goal/series/[key] (G8 L-3)', () => {
	it('비로그인 401, DB 읽지 않음', async () => {
		expect((await call('US:GOOGL', null)).status).toBe(401);
		expect(repo.listReturnSeries).not.toHaveBeenCalled();
	});
	it('키 모양이 틀리면 404, DB 읽지 않음', async () => {
		for (const k of ['', 'GOOGL', 'US:GOOGL;drop', 'x'.repeat(100)])
			expect((await call(k)).status).toBe(404);
		expect(repo.listReturnSeries).not.toHaveBeenCalled();
	});
	it('하나만 읽고 화면용 모양만(원본 출처·전체 해시 없음), 캐시 안 함', async () => {
		const res = await call('US:GOOGL');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(repo.listReturnSeries.mock.calls[0][1]).toEqual({ keys: ['US:GOOGL'], limit: 1 });
		const body = (await res.json()) as { series: Record<string, unknown> };
		expect(body.series).toMatchObject({
			series_key: 'US:GOOGL',
			levels: [100, 101, 102],
			sha8: 'bbbbbbbb'
		});
		expect(body.series).not.toHaveProperty('sha256');
		expect(JSON.stringify(body)).not.toContain('secret');
	});
	it('표 없음·행 없음 404, DB 오류는 500 일반 문구', async () => {
		repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: true });
		expect((await call('US:GOOGL')).status).toBe(404);
		repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: false });
		expect((await call('US:GOOGL')).status).toBe(404);
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReturnSeries.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'secret_tbl' },
			missing: false
		});
		const res = await call('US:GOOGL');
		expect(res.status).toBe(500);
		expect(await res.text()).not.toContain('secret_tbl');
		spy.mockRestore();
	});
});
