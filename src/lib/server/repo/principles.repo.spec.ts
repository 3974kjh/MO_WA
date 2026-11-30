/**
 * IP-1 principles.repo: 실제 supabase-js 요청 URL로 읽기 조건·owner 필터·GET만인지 확인(네트워크 없음).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { listPrincipleVersions, PRINCIPLE_VERSION_LIMIT } from './principles.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';

type Req = { method: string; table: string; params: URLSearchParams; prefer: string | null };

function stubClient(rows: Record<string, unknown[]> = {}, failTables: string[] = []) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = (init?.method ?? 'GET').toUpperCase();
		const table = url.pathname.replace(/^\/rest\/v1\//, '');
		requests.push({
			method,
			table,
			params: url.searchParams,
			prefer: new Headers(init?.headers).get('prefer')
		});
		if (failTables.includes(table) || failTables.includes(`${method}:${table}`)) {
			return new Response(JSON.stringify({ message: 'stub failure', code: 'XX000' }), {
				status: 500,
				headers: { 'content-type': 'application/json' }
			});
		}
		const body = rows[table] ?? [];
		return new Response(method === 'HEAD' ? null : JSON.stringify(body), {
			status: 200,
			headers: {
				'content-type': 'application/json',
				'content-range': `0-${Math.max(body.length - 1, 0)}/${body.length}`
			}
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}

/** owner_id 조건은 이 owner의 eq만 있어야 한다(fromRepo 강제 + withOwnerFilter로 두 번 붙어도 같은 값). */
function expectOwnerOnly(p: URLSearchParams) {
	const v = p.getAll('owner_id');
	expect(v.length).toBeGreaterThan(0);
	expect(new Set(v)).toEqual(new Set([`eq.${OWNER}`]));
}

describe('IP-1 principles.repo', () => {
	it('principles·trading-rules·published·보관 제외·owner만, 캐시 열 없음, GET만', async () => {
		const { repo, requests } = stubClient({
			reports: [
				{
					id: 'r',
					title: 't',
					report_date: '2026-10-28',
					version: 1,
					summary: null,
					updated_at: 'x'
				}
			]
		});
		const { data, error } = await listPrincipleVersions(repo);
		expect(error).toBeNull();
		expect(data).toHaveLength(1);
		expect(requests).toHaveLength(1);
		const r = requests[0];
		expect(r.method).toBe('GET');
		expect(r.table).toBe('reports');
		expectOwnerOnly(r.params);
		expect(r.params.get('kind')).toBe('eq.principles');
		expect(r.params.get('slug')).toBe('eq.trading-rules');
		expect(r.params.get('status')).toBe('eq.published');
		expect(r.params.get('archived_at')).toBe('is.null');
		// 원문은 서버 계산용으로만 읽고, 렌더 캐시 열은 읽지 않는다(본문은 readBriefingBody 경로)
		expect(r.params.get('select')).toContain('body_md');
		expect(r.params.get('select')).not.toMatch(/body_blocks|toc/);
		expect(r.params.get('order')).toBe('report_date.desc,updated_at.desc');
		expect(r.params.get('limit')).toBe(String(PRINCIPLE_VERSION_LIMIT));
	});
	it('오류는 그대로 돌려준다(data 빈 배열)', async () => {
		const { repo } = stubClient({}, ['reports']);
		const { data, error } = await listPrincipleVersions(repo);
		expect(data).toEqual([]);
		expect(error).not.toBeNull();
	});
});
