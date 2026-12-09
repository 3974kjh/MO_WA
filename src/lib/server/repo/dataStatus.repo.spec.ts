/** B2 현황판 읽기: 실제 postgrest 요청 URL로 owner·열·필터·limit 확인(네트워크 없음). 읽기 전용 GET만. */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	getLatestDailyBrief,
	listFeedAudit,
	listReSyncAudit,
	listReSyncRuns,
	STATUS_FEED_LOOKBACK_DAYS,
	STATUS_FEED_MAX_ROWS
} from './dataStatus.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';

function stub(rows: unknown[] = [], opts: { status?: number; code?: string } = {}) {
	const requests: { method: string; table: string; params: URLSearchParams }[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams
		});
		if (opts.status && opts.status >= 400) {
			return new Response(JSON.stringify({ message: 'stub failure', code: opts.code ?? 'XX000' }), {
				status: opts.status,
				headers: { 'content-type': 'application/json' }
			});
		}
		return new Response(JSON.stringify(rows), {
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

const cols = (p: URLSearchParams) => (p.get('select') ?? '').split(',').map((c) => c.trim());
const ownerOnly = (p: URLSearchParams) =>
	expect(new Set(p.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));

describe('getLatestDailyBrief', () => {
	it('owner 필터 · 일간·게시·보관 안 됨 · 명시 열 · 최신 1건', async () => {
		const { repo, requests } = stub([
			{ report_date: '2026-12-09', created_at: '2026-12-09T09:00:00Z' }
		]);
		const r = await getLatestDailyBrief(repo);
		expect(r).toEqual({
			data: { report_date: '2026-12-09', created_at: '2026-12-09T09:00:00Z' },
			error: null
		});
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('reports');
		ownerOnly(q.params);
		expect(cols(q.params)).toEqual(['report_date', 'created_at']);
		expect(q.params.get('kind')).toBe('eq.daily_brief');
		expect(q.params.get('status')).toBe('eq.published');
		expect(q.params.get('archived_at')).toBe('is.null');
		expect(q.params.get('order')).toBe('report_date.desc');
		expect(q.params.get('limit')).toBe('1');
	});
	it('없으면 data null, 오류는 error로', async () => {
		expect((await getLatestDailyBrief(stub([]).repo)).data).toBeNull();
		const bad = await getLatestDailyBrief(stub([], { status: 500 }).repo);
		expect(bad.error).toBeTruthy();
	});
});

describe('listFeedAudit', () => {
	it('mcp_audit_log · 피드 도구만 · 최근 N일 · 명시 열(args_preview 안 읽음) · 최신순 limit', async () => {
		const now = Date.parse('2026-12-09T12:00:00Z');
		const { repo, requests } = stub([
			{
				created_at: 'c',
				result: 'ok',
				error_code: null,
				rule_ids: null,
				warnings: [{ rule: 'R-FEED-30' }]
			}
		]);
		const r = await listFeedAudit(repo, now);
		expect(r.data).toEqual([
			{
				created_at: 'c',
				result: 'ok',
				error_code: null,
				rule_ids: [],
				warnings: [{ rule: 'R-FEED-30' }]
			}
		]);
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('mcp_audit_log');
		ownerOnly(q.params);
		expect(cols(q.params)).toEqual(['created_at', 'result', 'error_code', 'rule_ids', 'warnings']);
		expect(q.params.get('tool')).toBe('eq.submit_daily_market_feed');
		expect(q.params.get('created_at')).toBe(
			`gte.${new Date(now - STATUS_FEED_LOOKBACK_DAYS * 86_400_000).toISOString()}`
		);
		expect(q.params.get('order')).toBe('created_at.desc');
		expect(q.params.get('limit')).toBe(String(STATUS_FEED_MAX_ROWS));
	});
});

describe('listReSyncAudit', () => {
	it('동기화 도구 3종만 · 오늘 이후 · 쓴 건수는 affected_ids 길이로', async () => {
		const { repo, requests } = stub([
			{
				created_at: 'c',
				tool: 'upsert_re_complexes',
				result: 'ok',
				rule_ids: [],
				affected_ids: [{}, {}]
			},
			{
				created_at: 'd',
				tool: 'complete_re_sync',
				result: 'error',
				rule_ids: ['R-RE-03'],
				affected_ids: null
			}
		]);
		const r = await listReSyncAudit(repo, '2026-12-08T15:00:00.000Z');
		expect(r.data.map((x) => x.wrote)).toEqual([2, 0]);
		const q = requests[0]!;
		expect(q.table).toBe('mcp_audit_log');
		ownerOnly(q.params);
		expect(cols(q.params)).toEqual(['created_at', 'tool', 'result', 'rule_ids', 'affected_ids']);
		expect(q.params.get('tool')).toBe(
			'in.(upsert_re_complexes,upsert_re_subscriptions,complete_re_sync)'
		);
		expect(q.params.get('created_at')).toBe('gte.2026-12-08T15:00:00.000Z');
	});
});

describe('listReSyncRuns', () => {
	it('re_sync_runs · owner · 명시 열 · as_of 최신순', async () => {
		const { repo, requests } = stub([
			{ category: 'complexes', as_of: '2026-12-09', completed_at: 'x' }
		]);
		const r = await listReSyncRuns(repo);
		expect(r.data).toHaveLength(1);
		const q = requests[0]!;
		expect(q.table).toBe('re_sync_runs');
		ownerOnly(q.params);
		expect(cols(q.params)).toEqual(['category', 'as_of', 'completed_at']);
		expect(q.params.get('order')).toBe('as_of.desc');
	});
	it('테이블이 아직 없으면(42P01) 빈 목록, 오류로 보지 않는다', async () => {
		const r = await listReSyncRuns(stub([], { status: 404, code: '42P01' }).repo);
		expect(r).toEqual({ data: [], error: null });
	});
	it('다른 오류는 error', async () => {
		expect((await listReSyncRuns(stub([], { status: 500 }).repo)).error).toBeTruthy();
	});
});
