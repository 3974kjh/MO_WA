/**
 * /realestate/briefs/[date]/[slug] load: 날짜·slug 검사 · 없으면 404 · DB 오류는 503(원문 없음) ·
 * 본문(렌더 캐시)은 상세 모드에서만 읽는다 · 모바일 뒤로는 부동산 오늘 브리핑 탭.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

type AnyLoader = (...args: unknown[]) => Promise<unknown>;
const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	getReBriefMeta: vi.fn<AnyLoader>()
}));
vi.mock('$lib/server/repo', () => repo);
const body = vi.hoisted(() => ({ readBriefingBody: vi.fn<AnyLoader>() }));
vi.mock('$lib/server/web/briefingBody', () => body);

import { load } from './+page.server';

const META = {
	id: 'r1',
	slug: 'daily',
	title: '2026-12-01 수도권 부동산·청약 브리핑',
	headline: null,
	summary: '요약',
	report_date: '2026-12-01',
	tags: [],
	version: 2,
	generated_at: null,
	updated_at: '2026-12-01T00:00:00Z',
	sources: []
};
const run = (date: string, slug: string, search = '') =>
	(load as unknown as (e: unknown) => Promise<Record<string, unknown>>)({
		locals: { user: { id: 'u' }, supabase: {} },
		params: { date, slug },
		url: new URL('http://x/realestate/briefs/' + date + '/' + slug + search)
	});

afterEach(() => vi.clearAllMocks());

describe('부동산 브리핑 상세 load', () => {
	it('요약 모드(기본)는 본문을 읽지 않는다', async () => {
		repo.getReBriefMeta.mockResolvedValue({ data: META, error: null });
		const out = await run('2026-12-01', 'daily');
		expect(repo.getReBriefMeta).toHaveBeenCalledWith({}, '2026-12-01', 'daily');
		expect(out.mode).toBe('summary');
		expect(out.body).toBeNull();
		expect(body.readBriefingBody).not.toHaveBeenCalled();
		expect(out.backHref).toBe('/realestate?tab=brief');
		expect(out.path).toBe('/realestate/briefs/2026-12-01/daily');
	});

	it('상세 모드는 저장된 렌더 캐시를 같은 함수로 읽는다', async () => {
		repo.getReBriefMeta.mockResolvedValue({ data: META, error: null });
		body.readBriefingBody.mockResolvedValue({ toc: [] });
		const out = await run('2026-12-01', 'daily', '?mode=detail');
		expect(body.readBriefingBody).toHaveBeenCalledWith({}, META);
		expect(out.body).toEqual({ toc: [] });
	});

	it('날짜·slug 형식이 틀리면 DB를 읽기 전에 404', async () => {
		for (const [d, s] of [
			['2026-02-30', 'daily'],
			['abc', 'daily'],
			['2026-12-01', 'Bad_Slug'],
			['2026-12-01', 'a'.repeat(81)]
		]) {
			await expect(run(d, s)).rejects.toMatchObject({ status: 404 });
		}
		expect(repo.getReBriefMeta).not.toHaveBeenCalled();
	});

	it('없는 브리핑(또는 보관됨)은 404, DB 오류는 503(원문 없음)', async () => {
		repo.getReBriefMeta.mockResolvedValueOnce({ data: null, error: null });
		await expect(run('2026-12-01', 'daily')).rejects.toMatchObject({ status: 404 });
		repo.getReBriefMeta.mockResolvedValueOnce({
			data: null,
			error: { message: 'permission denied for table reports' }
		});
		await expect(run('2026-12-01', 'daily')).rejects.toMatchObject({
			status: 503,
			body: { message: '잠시 후 다시 시도해 주세요.' }
		});
	});

	it('로그인 안 했으면 401', async () => {
		await expect(
			(load as unknown as (e: unknown) => Promise<unknown>)({
				locals: { user: null, supabase: {} },
				params: { date: '2026-12-01', slug: 'daily' },
				url: new URL('http://x/')
			})
		).rejects.toMatchObject({ status: 401 });
	});
});
