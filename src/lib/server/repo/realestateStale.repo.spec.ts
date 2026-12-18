/**
 * t520u 없어진 매물 읽기·쓰기 저장소: 마이그레이션 전(열·테이블 없음)에도 화면이 안전하게 예전처럼 읽히는지,
 * 쓰기는 같은 열 구성끼리 묶어 보내는지(보내지 않은 열이 null로 덮이지 않게) — 실제 supabase-js 요청으로 확인(네트워크 없음).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { getReSyncAsOf, listReComplexesForMap, listReSubscriptions } from './realestate.repo';
import {
	countReSeen,
	groupBySignature,
	latestReSyncRun,
	recordReSyncRun,
	upsertReRows,
	upsertReSnapshots
} from './realestateSync.repo';
import { isMissingSchemaError } from '$lib/realestate/stale';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; table: string; params: URLSearchParams; body: string | null };
type Reply = { status: number; body: unknown };

function stub(reply: (r: Req, n: number) => Reply) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const req: Req = {
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams,
			body: typeof init?.body === 'string' ? init.body : null
		};
		requests.push(req);
		const r = reply(req, requests.length);
		return new Response(JSON.stringify(r.body), {
			status: r.status,
			headers: { 'content-type': 'application/json' }
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}

const NO_COLUMN = {
	status: 400,
	body: { code: '42703', message: 'column re_complexes.last_seen_date does not exist' }
};
const NO_TABLE = {
	status: 404,
	body: {
		code: 'PGRST205',
		message: "Could not find the table 'public.re_sync_runs' in the schema cache"
	}
};

describe('t520u 마이그레이션 전 폴백', () => {
	it('단지: last_seen_date 열이 없으면 예전 열만으로 다시 읽는다', async () => {
		// re-deal-type: last_seen_date 가 없는 DB 는 deal_type 도 없다 → 요청한 열에 없는 칸이 있으면 42703
		const { repo, requests } = stub((r) =>
			(r.params.get('select') ?? '').includes('last_seen_date')
				? NO_COLUMN
				: { status: 200, body: [{ id: 'c1' }] }
		);
		const res = await listReComplexesForMap(repo);
		expect(res.error).toBeNull();
		expect(res.data).toHaveLength(1);
		// 첫 읽기는 deal_type 까지 → 없으면 last_seen_date 까지 → 없으면 예전 열
		expect(requests).toHaveLength(3);
		expect(requests[0].params.get('select')).toContain('deal_type');
		expect(requests[1].params.get('select')).toContain('last_seen_date');
		expect(requests[2].params.get('select')).not.toContain('last_seen_date');
	});

	it('단지: 다른 오류는 그대로 오류(폴백 안 함)', async () => {
		const { repo, requests } = stub(() => ({
			status: 500,
			body: { code: 'XX000', message: 'boom' }
		}));
		const res = await listReComplexesForMap(repo);
		expect(res.error).not.toBeNull();
		expect(requests).toHaveLength(1);
	});

	it('완료 기록 테이블이 없으면 null(오류 아님) · 있으면 가장 최근 날 · 다른 오류는 오류', async () => {
		let s = stub(() => NO_TABLE);
		expect(await getReSyncAsOf(s.repo, 'complexes')).toEqual({ data: null, error: null });
		s = stub(() => ({ status: 200, body: [{ as_of: '2026-12-08' }] }));
		expect(await getReSyncAsOf(s.repo, 'subscriptions')).toEqual({
			data: '2026-12-08',
			error: null
		});
		const r = s.requests[0];
		expect(r.table).toBe('re_sync_runs');
		expect(r.params.get('category')).toBe('eq.subscriptions');
		expect(r.params.get('order')).toBe('as_of.desc');
		expect(r.params.get('limit')).toBe('1');
		expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		s = stub(() => ({ status: 500, body: { code: 'XX000', message: 'boom' } }));
		expect((await getReSyncAsOf(s.repo, 'complexes')).error).not.toBeNull();
	});

	it('청약: 보관 제외 · owner만 · 열이 없으면 그 열 없이 다시 읽음', async () => {
		const { repo, requests } = stub((_r, n) => (n === 1 ? NO_COLUMN : { status: 200, body: [] }));
		await listReSubscriptions(repo);
		expect(requests[0].table).toBe('re_subscriptions');
		expect(requests[0].params.get('archived_at')).toBe('is.null');
		expect(requests[1].params.get('select')).not.toContain('last_seen_date');
	});

	it('오류 판별', () => {
		expect(isMissingSchemaError({ code: '42703' })).toBe(true);
		expect(isMissingSchemaError({ code: 'PGRST205' })).toBe(true);
		expect(
			isMissingSchemaError({ message: 'column re_complexes.last_seen_date does not exist' })
		).toBe(true);
		expect(isMissingSchemaError({ code: '42501', message: 'permission denied' })).toBe(false);
		expect(isMissingSchemaError(null)).toBe(false);
	});
});

describe('t520u 동기화 저장소', () => {
	it('같은 열 구성끼리 묶는다', () => {
		const g = groupBySignature([{ a: 1, b: 2 }, { b: 3, a: 4 }, { a: 5 }]);
		expect(g.map((x) => x.length).sort()).toEqual([1, 2]);
	});

	it('보관 안 된 행 수 · asOf에 본 수 · 없어진 수(null 포함)', async () => {
		const { repo } = stub(() => ({
			status: 200,
			body: [
				{ last_seen_date: '2026-12-08' },
				{ last_seen_date: '2026-12-08' },
				{ last_seen_date: '2026-12-06' },
				{ last_seen_date: null }
			]
		}));
		const r = await countReSeen(repo, 'complexes', '2026-12-08');
		expect(r.data).toEqual({ active: 4, seen: 2, gone: 2 });
	});

	it('테이블·열이 없으면 missing', async () => {
		let s = stub(() => NO_COLUMN);
		expect((await countReSeen(s.repo, 'complexes', '2026-12-08')).missing).toBe(true);
		s = stub(() => NO_TABLE);
		expect((await latestReSyncRun(s.repo, 'complexes')).missing).toBe(true);
	});

	it('쓰기: 열 구성별로 upsert · owner 포함 충돌 키 · 보낸 열만(columns) · id·키만 돌려받음', async () => {
		const { repo, requests } = stub(() => ({
			status: 201,
			body: [{ id: 'i1', external_id: '1' }]
		}));
		await upsertReRows(repo, 'subscriptions', [
			{ external_id: '1', name: 'a', last_seen_date: '2026-12-08' },
			{ external_id: '2', name: 'b', link: 'https://x.kr', last_seen_date: '2026-12-08' }
		]);
		expect(requests).toHaveLength(2);
		for (const r of requests) {
			expect(r.method).toBe('POST');
			expect(r.table).toBe('re_subscriptions');
			expect(r.params.get('on_conflict')).toBe('owner_id,external_id');
			expect(r.params.get('select')).toBe('id,external_id');
		}
		const cols = requests.map((r) => r.params.get('columns')!.split(',').sort().join(','));
		expect(cols.some((c) => c.includes('link'))).toBe(true);
		expect(cols.some((c) => !c.includes('link'))).toBe(true);
		expect(JSON.parse(requests[0].body!)[0].owner_id).toBe(OWNER);
	});

	it('쓰기: 스냅샷·완료 기록도 owner 포함 충돌 키', async () => {
		const { repo, requests } = stub(() => ({ status: 201, body: [] }));
		await upsertReSnapshots(repo, [{ complex_id: 'c', as_of: '2026-12-08', med_price: 1 }]);
		await recordReSyncRun(repo, 'complexes', '2026-12-08', 97);
		expect(requests[0].params.get('on_conflict')).toBe('owner_id,complex_id,as_of');
		expect(requests[1].table).toBe('re_sync_runs');
		expect(requests[1].params.get('on_conflict')).toBe('owner_id,category,as_of');
		expect(JSON.parse(requests[1].body!)[0]).toMatchObject({
			category: 'complexes',
			as_of: '2026-12-08',
			item_count: 97
		});
	});
});
