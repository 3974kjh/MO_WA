/**
 * 코드 리뷰 N-2 + PM "GET 경로는 DB에 쓰지 않는다".
 * 모의 함수 대신 **실제** repo 모듈(getReportRenderColumns·getReportBodyForRerender)과 **실제** supabase-js 클라이언트를 쓰고,
 * 같은 프로세스의 작은 HTTP 서버가 PostgREST 역할(reports 표 하나, eq/is 필터, maybeSingle)을 한다.
 * 실제 DB 없이 쿼리 URL(선택 열·소유자 필터·보관 제외)과 요청 메서드를 기록해 확인한다.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { reportCacheKey } from '$lib/server/markdown/cacheRead';
import {
	buildWriteTimeCachedRender,
	cachedRenderToDbColumns
} from '$lib/server/mcp/tools/cached-render';
import { forUser, getReportBodyForRerender } from '$lib/server/repo';
import { readBriefingBody } from './briefingBody';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
type Row = Record<string, unknown>;
let rows: Row[] = [];
const calls: { method: string; path: string; query: URLSearchParams }[] = [];
let server: Server;
let url = '';

function matches(row: Row, q: URLSearchParams): boolean {
	for (const [k, v] of q) {
		if (k === 'select' || k === 'limit' || k === 'order') continue;
		const [op, ...rest] = v.split('.');
		const val = rest.join('.');
		if (op === 'eq' && String(row[k]) !== val) return false;
		if (op === 'is' && val === 'null' && row[k] != null) return false;
	}
	return true;
}
function handle(req: IncomingMessage, res: import('node:http').ServerResponse) {
	const u = new URL(req.url ?? '/', 'http://x');
	calls.push({ method: req.method ?? '', path: u.pathname, query: u.searchParams });
	const m = u.pathname.match(/^\/rest\/v1\/(\w+)$/);
	if (req.method !== 'GET' || !m || m[1] !== 'reports') {
		res.writeHead(405).end('{}');
		return;
	}
	const cols = (u.searchParams.get('select') ?? '*').split(',').map((s) => s.trim());
	const hit = rows
		.filter((r) => matches(r, u.searchParams))
		.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
	const one = String(req.headers.accept ?? '').includes('vnd.pgrst.object');
	if (one && hit.length !== 1) {
		res
			.writeHead(406, { 'content-type': 'application/json' })
			.end(JSON.stringify({ code: 'PGRST116', message: 'not single', details: null, hint: null }));
		return;
	}
	res
		.writeHead(200, { 'content-type': 'application/json' })
		.end(JSON.stringify(one ? hit[0] : hit));
}

beforeAll(async () => {
	server = createServer(handle);
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
	calls.length = 0;
	rows = [];
});

const repo = (owner = OWNER) =>
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	forUser(createClient(url, 'test-anon-key', { auth: { persistSession: false } }) as any, owner);

const BODY =
	'# A. 요약\n:::kpi\n- 수익률: +1.2%\n- 매수 신호가 아님\n:::\n## 점검\n본문\n# B. 상세\n## 근거\n끝';
function row(over: Row = {}): Row {
	const id = (over.id as string) ?? 'r1';
	const version = (over.version as number) ?? 3;
	const c = buildWriteTimeCachedRender({ id, version, body_md: BODY })!;
	const stale = cachedRenderToDbColumns({
		...c,
		key: reportCacheKey({ id, version }, {}, 'fe15-r4')
	});
	return { id, owner_id: OWNER, version, archived_at: null, body_md: BODY, ...stale, ...over };
}
const writes = () => calls.filter((c) => c.method !== 'GET' || c.path.includes('/rpc/'));

describe('getReportBodyForRerender (실제 repo + supabase-js)', () => {
	it('select=version,body_md · id · 보관 제외 · 소유자 필터를 붙인 GET 한 번', async () => {
		rows = [row()];
		const r = await getReportBodyForRerender(repo(), 'r1', 3);
		expect(r).toEqual({ data: BODY, error: null });
		expect(calls).toHaveLength(1);
		const q = calls[0].query;
		expect(calls[0].method).toBe('GET');
		expect(calls[0].path).toBe('/rest/v1/reports');
		expect(q.get('select')?.replace(/\s/g, '')).toBe('version,body_md');
		expect(q.get('id')).toBe('eq.r1');
		expect(q.get('archived_at')).toBe('is.null');
		expect(q.get('owner_id')).toBe(`eq.${OWNER}`);
	});
	it('version 불일치·보관됨·다른 소유자·행 없음 → null', async () => {
		rows = [row({ version: 4 })];
		expect((await getReportBodyForRerender(repo(), 'r1', 3)).data).toBeNull();
		rows = [row({ archived_at: '2026-11-01T00:00:00Z' })];
		expect((await getReportBodyForRerender(repo(), 'r1', 3)).data).toBeNull();
		rows = [row({ owner_id: OTHER })];
		expect((await getReportBodyForRerender(repo(), 'r1', 3)).data).toBeNull();
		rows = [];
		expect(await getReportBodyForRerender(repo(), 'r1', 3)).toEqual({ data: null, error: null });
	});
});

describe('readBriefingBody GET 경로는 쓰지 않는다', () => {
	it('fe15-r4 캐시 → body_md 읽어 재렌더, 요청은 GET 두 번뿐(POST·PATCH·DELETE·/rpc/ 없음)', async () => {
		rows = [row()];
		const out = await readBriefingBody(repo(), { id: 'r1', version: 3 });
		expect(out?.hasSplit).toBe(true);
		expect(out?.a).toContain('매수 신호가 아님');
		expect(out?.toc.map((t) => t.text)).toEqual(['점검', '근거']);
		expect(calls.map((c) => c.query.get('select')?.replace(/\s/g, ''))).toEqual([
			'version,body_blocks,toc',
			'version,body_md'
		]);
		expect(writes()).toEqual([]);
		// 캐시는 그대로(여전히 fe15-r4 키) — 웹 경로는 캐시를 다시 쓰지 않는다
		expect(String((rows[0].body_blocks as { key: string }).key)).toContain(':fe15-r4:');
	});
	it('현재 버전 캐시 적중 → GET 한 번, body_md는 읽지 않음', async () => {
		const c = buildWriteTimeCachedRender({ id: 'r1', version: 3, body_md: BODY })!;
		rows = [row(cachedRenderToDbColumns(c))];
		expect((await readBriefingBody(repo(), { id: 'r1', version: 3 }))?.a).toContain('kpi');
		expect(calls).toHaveLength(1);
		expect(writes()).toEqual([]);
	});
	it('24KB 초과 + 직전 캐시 없음 → null(준비 중), 렌더·쓰기 없음', async () => {
		rows = [row({ body_blocks: null, toc: [], body_md: 'a'.repeat(25 * 1024) })];
		rows[0].body_blocks = {
			key: reportCacheKey({ id: 'r1', version: 3 }, {}, 'fe14-r9'),
			bodyBlocks: { a: '', b: '', hasSplit: false }
		};
		expect(await readBriefingBody(repo(), { id: 'r1', version: 3 })).toBeNull();
		expect(writes()).toEqual([]);
	});
	it('다른 소유자 행은 보이지 않는다 → null', async () => {
		rows = [row({ owner_id: OTHER })];
		expect(await readBriefingBody(repo(), { id: 'r1', version: 3 })).toBeNull();
		expect(calls.every((c) => c.query.get('owner_id') === `eq.${OWNER}`)).toBe(true);
		expect(writes()).toEqual([]);
	});
});
