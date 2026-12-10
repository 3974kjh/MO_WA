/**
 * B11 MCP get_principle_stats: 원칙 조항별 kept/broken/na(확정·초안·합계). 실제 PostgREST 요청 모양(네트워크 없음)으로
 * 읽기 전용 · 소유자 범위 · 기간 · 상한/잘림 · 결정적 · 마이그레이션 전 · 입력 검사를 본다.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from '$lib/server/repo/client';
import { PRINCIPLE_STATS_CAP } from '$lib/server/repo/journalReview.repo';
import { PRINCIPLE_CLAUSE_IDS } from '$lib/journal/review';
import { getPrincipleStatsHandler, READ_TOOL_DEFS } from './read';
import type { ToolHandlerInput } from './register';
import { createStubMcpContext } from '../testing';
import { TOOL_REQUIRED_SCOPE } from '../scopes';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; params: URLSearchParams; body: string | null };

function stub(answer: { status: number; body: unknown }) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			params: url.searchParams,
			body: typeof init?.body === 'string' ? init.body : null
		});
		return new Response(JSON.stringify(answer.body), {
			status: answer.status,
			headers: { 'content-type': 'application/json' }
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}

const call = (repo: unknown, args: Record<string, unknown> = {}) =>
	getPrincipleStatsHandler({
		ctx: createStubMcpContext({ scopes: ['read'] }),
		args,
		repo
	} as unknown as ToolHandlerInput);

type Stats = {
	available: boolean;
	from: string | null;
	to: string | null;
	reviews: { confirmed: number; draft: number };
	truncated: boolean;
	cap: number;
	oldest_counted: string | null;
	clauses: Array<{
		id: string;
		section: number;
		title: string;
		confirmed: Record<string, number>;
		draft: Record<string, number>;
		total: Record<string, number>;
	}>;
};
const byId = (s: Stats, id: string) => s.clauses.find((c) => c.id === id)!;

const ROWS = [
	{
		entry_date: '2026-12-09',
		reviewed_at: '2026-12-09T10:00:00Z',
		principle_checks: { 'TR-12-STOP-LINE': 'broken', 'TR-08-PLAN-FIELDS': 'kept' }
	},
	{
		entry_date: '2026-12-05',
		reviewed_at: '2026-12-06T10:00:00Z',
		principle_checks: { 'TR-12-STOP-LINE': 'kept', 'TR-09-NO-MERGE': 'na', BOGUS: 'broken' }
	},
	// 초안(봇이 쓴 확정 전 복기) — 봇은 broken을 못 쓰지만 사용자가 확정 전 저장한 초안엔 있을 수 있다
	{
		entry_date: '2026-12-01',
		reviewed_at: null,
		principle_checks: { 'TR-12-STOP-LINE': 'kept', 'TR-08-PLAN-FIELDS': 'weird' }
	},
	// 메모만 있는 초안(체크 없음): 초안 수에는 들어가고 조항 수에는 0
	{ entry_date: '2026-11-30', reviewed_at: null, principle_checks: {} }
];

describe('B11 get_principle_stats', () => {
	it('조항별 kept/broken/na를 확정·초안·합계로 센다(모르는 조항·값은 버린다), 조항 순서는 고정', async () => {
		const { repo } = stub({ status: 200, body: ROWS });
		const s = (await call(repo)).data as unknown as Stats;
		expect(s.available).toBe(true);
		expect(s.reviews).toEqual({ confirmed: 2, draft: 2 });
		expect(s.clauses.map((c) => c.id)).toEqual(PRINCIPLE_CLAUSE_IDS);
		expect(byId(s, 'TR-12-STOP-LINE')).toMatchObject({
			section: 12,
			title: '가격 손절선',
			confirmed: { kept: 1, broken: 1, na: 0 },
			draft: { kept: 1, broken: 0, na: 0 },
			total: { kept: 2, broken: 1, na: 0 }
		});
		expect(byId(s, 'TR-08-PLAN-FIELDS').total).toEqual({ kept: 1, broken: 0, na: 0 });
		expect(byId(s, 'TR-09-NO-MERGE').confirmed).toEqual({ kept: 0, broken: 0, na: 1 });
		expect(byId(s, 'TR-09-TRANCHE-GATE').total).toEqual({ kept: 0, broken: 0, na: 0 });
		expect(s.truncated).toBe(false);
		expect(s.cap).toBe(PRINCIPLE_STATS_CAP);
		expect(s.oldest_counted).toBe('2026-11-30');
		expect(JSON.stringify(s)).not.toContain('BOGUS');
	});

	it('읽기 한 번(GET): 내 일지만·보관 제외·복기 있는 행만·review_md 본문은 안 읽음·순서 고정·상한+1', async () => {
		const { repo, requests } = stub({ status: 200, body: [] });
		await call(repo, { from: '2026-11-01', to: '2026-11-30' });
		expect(requests).toHaveLength(1);
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.params.get('owner_id')).toBe(`eq.${OWNER}`);
		expect(q.params.get('archived_at')).toBe('is.null');
		expect(q.params.get('select')?.replace(/\s/g, '')).toBe(
			'entry_date,reviewed_at,principle_checks'
		);
		expect(q.params.get('or')).toBe(
			'(reviewed_at.not.is.null,principle_checks.neq.{},review_md.not.is.null)'
		);
		expect(q.params.getAll('entry_date').sort()).toEqual(['gte.2026-11-01', 'lte.2026-11-30']);
		expect(q.params.get('order')).toBe('entry_date.desc,id.asc');
		expect(q.params.get('limit')).toBe(String(PRINCIPLE_STATS_CAP + 1));
	});

	it('기간이 없으면 날짜 조건 없음, 결과에 from/to는 null', async () => {
		const { repo, requests } = stub({ status: 200, body: [] });
		const s = (await call(repo)).data as unknown as Stats;
		expect(requests[0]!.params.has('entry_date')).toBe(false);
		expect([s.from, s.to]).toEqual([null, null]);
		expect(s.reviews).toEqual({ confirmed: 0, draft: 0 });
		expect(s.oldest_counted).toBeNull();
	});

	it('상한을 넘으면 cap건만 세고 truncated=true, oldest_counted는 센 것 중 가장 오래된 날', async () => {
		const many = Array.from({ length: PRINCIPLE_STATS_CAP + 1 }, (_, i) => ({
			entry_date: new Date(Date.UTC(2026, 11, 9) - i * 86_400_000).toISOString().slice(0, 10),
			reviewed_at: '2026-12-01T00:00:00Z',
			principle_checks: { 'TR-12-STOP-LINE': 'broken' }
		}));
		const { repo } = stub({ status: 200, body: many });
		const s = (await call(repo)).data as unknown as Stats;
		expect(s.truncated).toBe(true);
		expect(s.reviews.confirmed).toBe(PRINCIPLE_STATS_CAP);
		expect(byId(s, 'TR-12-STOP-LINE').confirmed.broken).toBe(PRINCIPLE_STATS_CAP);
		expect(s.oldest_counted).toBe(many[PRINCIPLE_STATS_CAP - 1]!.entry_date);
	});

	it('B11 Nit-4: 정확히 cap건이면 truncated=false(전부 셌다)', async () => {
		const exact = Array.from({ length: PRINCIPLE_STATS_CAP }, (_, i) => ({
			entry_date: new Date(Date.UTC(2026, 11, 9) - i * 86_400_000).toISOString().slice(0, 10),
			reviewed_at: '2026-12-01T00:00:00Z',
			principle_checks: { 'TR-12-STOP-LINE': 'kept' }
		}));
		const s = (await call(stub({ status: 200, body: exact }).repo)).data as unknown as Stats;
		expect(s.truncated).toBe(false);
		expect(s.reviews.confirmed).toBe(PRINCIPLE_STATS_CAP);
	});

	it('B11 L-5: 도구 설명이 oldest_counted의 다음 날을 from으로 하라고 안내한다', () => {
		const def = READ_TOOL_DEFS.find((d) => d.name === 'get_principle_stats')!;
		expect(def.description).toContain('oldest_counted의 다음 날을 from');
		// B13 리뷰 Nit-5: 더 오래된 쪽을 마저 세는 법
		expect(def.description).toContain('더 오래된 쪽은 to=oldest_counted');
		expect(def.description).toContain('일부만 셌을 수 있');
	});

	it('같은 데이터면 같은 답(결정적)', async () => {
		const a = (await call(stub({ status: 200, body: ROWS }).repo)).data;
		const b = (await call(stub({ status: 200, body: ROWS }).repo)).data;
		expect(JSON.stringify(a)).toBe(JSON.stringify(b));
	});

	it('마이그레이션 전이면 available=false(오류 아님), 다른 DB 오류는 도구 오류', async () => {
		const missing = stub({
			status: 400,
			body: { code: '42703', message: 'column journal_entries.principle_checks does not exist' }
		});
		const s = (await call(missing.repo)).data as unknown as Stats;
		expect(s.available).toBe(false);
		expect(s.reviews).toEqual({ confirmed: 0, draft: 0 });
		const broken = stub({ status: 500, body: { code: 'XX000', message: 'boom' } });
		await expect(call(broken.repo)).rejects.toBeTruthy();
	});

	it('입력 검사: 날짜 모양·실제 달력 날짜·from ≤ to', async () => {
		const { repo, requests } = stub({ status: 200, body: [] });
		await expect(call(repo, { from: '2026-13-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
		await expect(call(repo, { to: '2026-02-30' })).rejects.toMatchObject({ code: 'VALIDATION' });
		await expect(call(repo, { from: '20261201' })).rejects.toMatchObject({ code: 'VALIDATION' });
		await expect(call(repo, { from: '2026-12-02', to: '2026-12-01' })).rejects.toMatchObject({
			code: 'VALIDATION'
		});
		expect(requests).toHaveLength(0);
		await call(repo, { from: '2026-12-01', to: '2026-12-01' });
		expect(requests).toHaveLength(1);
	});

	it('read 스코프 도구이고 등록 정의가 있다(읽기 전용 표시는 READ 도구 등록이 붙인다)', () => {
		expect(TOOL_REQUIRED_SCOPE.get_principle_stats).toBe('read');
		const def = READ_TOOL_DEFS.find((d) => d.name === 'get_principle_stats')!;
		expect(def.description).toContain('읽기 전용');
		expect(Object.keys(def.shape).sort()).toEqual(['from', 'to']);
	});

	it('소유자 없는 실행(env 모드)은 INTERNAL', async () => {
		await expect(call(null)).rejects.toMatchObject({ code: 'INTERNAL' });
	});
});
