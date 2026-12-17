/**
 * FE-12 realestate.repo: 실제 supabase-js가 만든 요청 URL로 읽기 조건을 확인한다(네트워크 없음).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	getComplexHistory,
	getReBriefMeta,
	listReBriefs,
	listReMarketStats,
	listRecentComplexSnapshots,
	listReComplexesForMap,
	listUpcomingSubscriptions,
	RE_BRIEF_ROWS_MAX,
	RE_SNAPSHOT_MAX_PAGES,
	RE_SNAPSHOT_PAGE,
	RE_SNAPSHOT_WINDOW_DAYS,
	RE_STATS_SCAN_MAX
} from './realestate.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';

function stub(respond?: (table: string, params: URLSearchParams, n: number) => unknown[]) {
	const requests: Array<{ method: string; table: string; params: URLSearchParams }> = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams
		});
		const body = respond
			? respond(requests.at(-1)!.table, url.searchParams, requests.length - 1)
			: [];
		return new Response(JSON.stringify(body), {
			status: 200,
			headers: { 'content-type': 'application/json' }
		});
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
		expect(sel).toContain('created_at'); // B3 새로 잡힌 단지 판별
		expect(sel.split(',')).not.toContain('meta');
		expect(sel).not.toContain('scores');
	});

	it('스냅샷: 그 단지들만 · 날짜 창 · 최신 순(유일 정렬) · 첫 쪽 범위 · owner만 · 호가 열 · GET, 빈 목록이면 요청 없음', async () => {
		const { repo, requests } = stub();
		await listRecentComplexSnapshots(repo, [], '2026-12-09');
		expect(requests).toHaveLength(0);
		await listRecentComplexSnapshots(repo, ['c1', 'c2'], '2026-12-09');
		expect(requests).toHaveLength(1); // 한 쪽이 다 차지 않으면 더 읽지 않는다
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('re_complex_snapshots');
		expect(r.params.get('complex_id')).toBe('in.(c1,c2)');
		expect(r.params.get('as_of')).toBe(`gte.2026-11-25`);
		expect(RE_SNAPSHOT_WINDOW_DAYS).toBe(14);
		expect(r.params.get('order')).toBe('as_of.desc,complex_id.asc');
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		expect(r.params.get('select')!.replace(/\s/g, '').split(',')).toEqual([
			'complex_id',
			'as_of',
			'med_price',
			'ask_min',
			'ask_max'
		]);
		// supabase-js range()는 offset/limit 쿼리로 나간다
		expect(r.params.get('offset')).toBe('0');
		expect(r.params.get('limit')).toBe(String(RE_SNAPSHOT_PAGE));
	});

	it('스냅샷 1000행 상한(감사 7): 한 쪽이 꽉 차면 다음 쪽을 이어 읽어 모두 돌려준다', async () => {
		const row = (i: number) => ({ complex_id: `c${i}`, as_of: '2026-12-08', med_price: 1 });
		const { repo, requests } = stub((_t, _p, n) =>
			n === 0
				? Array.from({ length: RE_SNAPSHOT_PAGE }, (_, i) => row(i))
				: n === 1
					? Array.from({ length: 250 }, (_, i) => row(RE_SNAPSHOT_PAGE + i))
					: []
		);
		const res = await listRecentComplexSnapshots(repo, ['c1'], '2026-12-09');
		expect(res.error).toBeNull();
		expect(res.data).toHaveLength(RE_SNAPSHOT_PAGE + 250);
		expect(requests.map((r) => r.params.get('offset'))).toEqual(['0', String(RE_SNAPSHOT_PAGE)]);
	});

	it('스냅샷: 쪽 수 상한 · 중간 쪽 오류는 오류로(부분 결과를 성공처럼 내지 않음)', async () => {
		const full = Array.from({ length: RE_SNAPSHOT_PAGE }, (_, i) => ({
			complex_id: `c${i}`,
			as_of: '2026-12-08',
			med_price: 1
		}));
		const a = stub(() => full);
		const res = await listRecentComplexSnapshots(a.repo, ['c1'], '2026-12-09');
		expect(a.requests).toHaveLength(RE_SNAPSHOT_MAX_PAGES);
		expect(res.data).toHaveLength(RE_SNAPSHOT_PAGE * RE_SNAPSHOT_MAX_PAGES);

		const failing = createClient('http://stub.local', 'k', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: (async () =>
					new Response(JSON.stringify({ code: '57014', message: 'timeout' }), {
						status: 500,
						headers: { 'content-type': 'application/json' }
					})) as typeof fetch
			}
		});
		const bad = await listRecentComplexSnapshots(
			forUser(failing as never, OWNER),
			['c1'],
			'2026-12-09'
		);
		expect(bad.data).toEqual([]);
		expect(bad.error).toBeTruthy();
	});

	it('단지 이력: 그 단지 + owner만 · 필요 열 · 최근 365행 · 단지 확인을 같이 · 내 단지가 아니면 null', async () => {
		const { repo, requests } = stub();
		const res = await getComplexHistory(repo, 'c1');
		expect(res).toEqual({ data: null, error: null }); // 단지 확인 결과가 비어 있음
		const byTable = Object.fromEntries(requests.map((r) => [r.table, r]));
		const c = byTable['re_complexes'];
		expect(c.params.get('id')).toBe('eq.c1');
		expect(c.params.get('archived_at')).toBe('is.null');
		expect(new Set(c.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		const sn = byTable['re_complex_snapshots'];
		expect(sn.method).toBe('GET');
		expect(sn.params.get('complex_id')).toBe('eq.c1');
		expect(sn.params.get('order')).toBe('as_of.desc');
		expect(sn.params.get('limit')).toBe('365');
		expect(new Set(sn.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		expect(sn.params.get('select')!.replace(/\s/g, '').split(',')).toEqual([
			'as_of',
			'med_price',
			'ask_min',
			'ask_max'
		]);
	});

	it('단지 이력: 내 단지면 오래된 순으로 돌려준다(읽은 건 최신 순)', async () => {
		const { repo } = stub((t) =>
			t === 're_complexes'
				? [{ id: 'c1' }]
				: [
						{ as_of: '2026-12-09', med_price: 3, ask_min: null, ask_max: null },
						{ as_of: '2026-12-08', med_price: 2, ask_min: null, ask_max: null }
					]
		);
		const res = await getComplexHistory(repo, 'c1');
		expect(res.data!.rows.map((r) => r.as_of)).toEqual(['2026-12-08', '2026-12-09']);
		expect(res.data!.capped).toBe(false);
	});

	it('다가오는 청약: 접수 시작 기간 · 보관 제외 · 시작일 순 · 상한 · owner만 · GET', async () => {
		const { repo, requests } = stub();
		await listUpcomingSubscriptions(repo, '2026-12-09', '2026-12-16');
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('re_subscriptions');
		expect(r.params.getAll('apply_start').sort()).toEqual(['gte.2026-12-09', 'lte.2026-12-16']);
		expect(r.params.get('archived_at')).toBe('is.null');
		expect(r.params.get('order')).toBe('apply_start.asc');
		expect(r.params.get('limit')).toBe('50');
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		const cols = r.params.get('select')!.replace(/\s/g, '').split(',');
		expect(cols).toEqual(['id', 'name', 'sido', 'sigungu', 'apply_start', 'last_seen_date']);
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
		expect(r.params.get('order')).toBe('report_date.desc,slug.asc,id.asc');
		// 한 쪽 = RE_BRIEF_ROWS_MAX 행(자료가 그보다 적으면 한 번으로 끝)
		expect(r.params.get('limit')).toBe(String(RE_BRIEF_ROWS_MAX));
		expect(r.params.get('offset')).toBe('0');
		expect(requests).toHaveLength(1);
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
