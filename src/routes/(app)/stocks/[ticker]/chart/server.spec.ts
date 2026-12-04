/**
 * GET /stocks/[ticker]/chart — 차트 배열(시세·지수)만. repo는 목이다. 운영 DB·네트워크 없음.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleKrProfile } from '$lib/fixtures/stockProfile';

const ok = <T>(data: T) => ({ data, error: null });
const repoMock = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ actor: { kind: 'user', ownerId: 'u1', botClientId: null } })),
	getStockInstrument: vi.fn(),
	getStockProfile: vi.fn()
}));
vi.mock('$lib/server/repo', () => repoMock);

import { GET } from './+server';

const INST = {
	id: 'i1',
	ticker: '035420',
	name: 'NAVER',
	market: 'KRX',
	asset_type: 'stock',
	is_watchlist: false,
	archived_at: null
};
const PAYLOAD = sampleKrProfile('2026-11-20');
const row = (payload: unknown = PAYLOAD, schema_version = 1) => ({
	as_of: '2026-11-20',
	generated_at: '2026-11-20T10:05:00Z',
	schema_version,
	payload
});
type Ev = Parameters<typeof GET>[0];
const call = (ticker = '035420', user: unknown = { id: 'u1' }) =>
	Promise.resolve(GET({ params: { ticker }, locals: { user, supabase: {} } } as unknown as Ev));
const status = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		return (e as { status?: number }).status;
	}
	return 200;
};

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	repoMock.getStockInstrument.mockResolvedValue(ok(INST));
	repoMock.getStockProfile.mockResolvedValue({ ...ok(row()), missing: false });
});

describe('GET /stocks/[ticker]/chart', () => {
	it('로그인 없으면 401이고 DB를 읽지 않는다', async () => {
		expect(await status(call('035420', null))).toBe(401);
		expect(repoMock.getStockInstrument).not.toHaveBeenCalled();
		expect(repoMock.getStockProfile).not.toHaveBeenCalled();
	});
	it('형식 밖 코드는 DB를 읽지 않고 404', async () => {
		expect(await status(call('../x'))).toBe(404);
		expect(repoMock.getStockInstrument).not.toHaveBeenCalled();
	});
	it('200: 최소 필드(generated_at·rows·bench 하나)만, private 캐시', async () => {
		const res = await call();
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, max-age=300');
		const body = (await res.json()) as Record<string, unknown>;
		expect(Object.keys(body).sort()).toEqual(['bench', 'generated_at', 'rows']);
		expect(body.generated_at).toBe('2026-11-20T10:05:00Z');
		expect(body.rows).toEqual(PAYLOAD.ohlcv.rows);
		expect(body.bench).toEqual(PAYLOAD.bench[0]);
		expect(JSON.stringify(body)).not.toContain('rationale');
	});
	it('지수가 비어 있으면 bench는 null', async () => {
		repoMock.getStockProfile.mockResolvedValueOnce(ok(row({ ...PAYLOAD, bench: [] })));
		const body = (await (await call()).json()) as { bench: unknown };
		expect(body.bench).toBeNull();
	});
	it('없는 종목·보관됨·주식 아님은 404, 종목 읽기 실패는 503(원문 없음)', async () => {
		repoMock.getStockInstrument.mockResolvedValueOnce(ok(null));
		expect(await status(call())).toBe(404);
		repoMock.getStockInstrument.mockResolvedValueOnce(ok({ ...INST, archived_at: '2026-11-01' }));
		expect(await status(call())).toBe(404);
		repoMock.getStockInstrument.mockResolvedValueOnce(ok({ ...INST, asset_type: 'bond' }));
		expect(await status(call())).toBe(404);
		repoMock.getStockInstrument.mockResolvedValueOnce({
			data: null,
			error: { message: 'db down', code: 'XX000' }
		});
		expect(await status(call())).toBe(503);
	});
	it('리포트 없음·깨진 행·버전 불일치는 404, 읽기 실패는 503', async () => {
		repoMock.getStockProfile.mockResolvedValueOnce({ data: null, error: null, missing: true });
		expect(await status(call())).toBe(404);
		repoMock.getStockProfile.mockResolvedValueOnce(
			ok(row({ ...PAYLOAD, ohlcv: { rows: [[null]] } }))
		);
		expect(await status(call())).toBe(404);
		repoMock.getStockProfile.mockResolvedValueOnce(ok(row(PAYLOAD, 2)));
		expect(await status(call())).toBe(404);
		repoMock.getStockProfile.mockResolvedValueOnce({
			data: null,
			error: { message: 'db down', code: 'XX000' }
		});
		expect(await status(call())).toBe(503);
	});
});
