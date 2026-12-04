/**
 * FE-12 realestate.repo: 실제 supabase-js가 만든 요청 URL로 읽기 조건을 확인한다(네트워크 없음).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	getReBriefMeta,
	listReBriefs,
	listReMarketStats,
	listRecentComplexSnapshots,
	listReComplexesForMap,
	RE_BRIEF_LIST_MAX,
	RE_SNAPSHOT_SCAN_MAX,
	RE_STATS_SCAN_MAX
} from './realestate.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';

function stub() {
	const requests: Array<{ method: string; table: string; params: URLSearchParams }> = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams
		});
		return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}

describe('FE-12 realestate.repo (읽기 전용)', () => {
	it('단지: 보관 제외 · owner만 · 필요 열만(meta 전체 대신 i7_roles) · GET', async () => {
		const { repo, requests } = stub();
		await listReComplexesForMap(repo);
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('re_complexes');
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		expect(r.params.get('archived_at')).toBe('is.null');
		const sel = r.params.get('select')!.replace(/\s/g, '');
		expect(sel).toContain('roles:meta->i7_roles');
		expect(sel).toContain('lat');
		expect(sel.split(',')).not.toContain('meta');
		expect(sel).not.toContain('scores');
	});

	it('스냅샷: 그 단지들만 · 최신 순 · 상한 · owner만 · GET, 빈 목록이면 요청 없음', async () => {
		const { repo, requests } = stub();
		await listRecentComplexSnapshots(repo, []);
		expect(requests).toHaveLength(0);
		await listRecentComplexSnapshots(repo, ['c1', 'c2']);
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('re_complex_snapshots');
		expect(r.params.get('complex_id')).toBe('in.(c1,c2)');
		expect(r.params.get('order')).toBe('as_of.desc');
		expect(r.params.get('limit')).toBe(String(RE_SNAPSHOT_SCAN_MAX));
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
	});

	it('시세 동향: 한 출처·주기·지표만 · 최신 기준일 먼저 · 상한 · 필요한 열만 · owner만 · GET', async () => {
		const { repo, requests } = stub();
		await listReMarketStats(repo, { src: 'kb', cad: 'weekly', metric: 'jeonse' });
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('re_market_stats');
		expect(r.params.get('source')).toBe('eq.kb');
		expect(r.params.get('cadence')).toBe('eq.weekly');
		expect(r.params.get('metric')).toBe('eq.jeonse');
		expect(r.params.get('order')).toBe('as_of.desc,region.asc');
		expect(r.params.get('limit')).toBe(String(RE_STATS_SCAN_MAX));
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		const cols = r.params.get('select')!.replace(/\s/g, '').split(',');
		expect(cols).toEqual(['as_of', 'published_at', 'region', 'value', 'link']);
	});

	it('부동산 브리핑 목록: realestate_brief만 · 보관 제외 · 최신순 · 본문 열 없음 · owner만', async () => {
		const { repo, requests } = stub();
		await listReBriefs(repo);
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('reports');
		expect(r.params.get('kind')).toBe('eq.realestate_brief');
		expect(r.params.get('archived_at')).toBe('is.null');
		expect(r.params.get('order')).toBe('report_date.desc,slug.asc');
		expect(r.params.get('limit')).toBe(String(RE_BRIEF_LIST_MAX));
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		const cols = r.params.get('select')!.replace(/\s/g, '').split(',');
		expect(cols).toEqual(['id', 'slug', 'title', 'headline', 'summary', 'report_date']);
		for (const c of ['body_md', 'body_blocks', 'toc']) expect(cols).not.toContain(c);
	});

	it('부동산 브리핑 상세 메타: 날짜+slug+종류 · 보관 제외 · 본문 열 없음 · 없으면 null(출처 요청 없음)', async () => {
		const { repo, requests } = stub();
		const res = await getReBriefMeta(repo, '2026-12-01', 'daily');
		expect(res).toEqual({ data: null, error: null });
		expect(requests).toHaveLength(1);
		const r = requests[0];
		expect(r.table).toBe('reports');
		expect(r.params.get('kind')).toBe('eq.realestate_brief');
		expect(r.params.get('report_date')).toBe('eq.2026-12-01');
		expect(r.params.get('slug')).toBe('eq.daily');
		expect(r.params.get('archived_at')).toBe('is.null');
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		const cols = r.params.get('select')!.replace(/\s/g, '').split(',');
		for (const c of ['body_md', 'body_blocks', 'toc']) expect(cols).not.toContain(c);
		expect(cols).toContain('version');
	});
});
