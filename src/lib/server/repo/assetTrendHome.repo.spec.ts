/**
 * B2 리뷰 M-1 / B1 L-1: 홈 백업 기록의 실제 PostgREST 요청 모양(네트워크 없음).
 * - 갱신은 홈이 남긴 행(extra->>source=web_home_view)만, 없으면 ON CONFLICT DO NOTHING 삽입 → 피드 행은 못 덮는다.
 * - 추정가 확인은 owner 필터 + feed_quality=estimated 읽기 전용.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { listEstimatedPriceKeys, recordHomeTrendPoint } from './assetTrend.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';

type Req = {
	method: string;
	table: string;
	params: URLSearchParams;
	prefer: string;
	body: unknown;
};

function stub(answers: unknown[][]) {
	const requests: Req[] = [];
	let i = 0;
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const headers = new Headers(init?.headers);
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams,
			prefer: headers.get('prefer') ?? '',
			body: init?.body ? JSON.parse(String(init.body)) : null
		});
		const rows = answers[i++] ?? [];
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

const row = {
	as_of: '2026-12-09',
	total_value: 5_000_000,
	extra: { source: 'web_home_view', holdings: 1 }
};

describe('recordHomeTrendPoint', () => {
	it('홈 행이 있으면 그 행만 조건부 PATCH(owner·날짜·KRW·source=web_home_view)하고 끝', async () => {
		const { repo, requests } = stub([[{ id: 1 }]]);
		const r = await recordHomeTrendPoint(repo, row);
		expect(r).toEqual({ written: true, error: null });
		expect(requests).toHaveLength(1);
		const q = requests[0]!;
		expect(q.method).toBe('PATCH');
		expect(q.table).toBe('portfolio_snapshots');
		expect(new Set(q.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		expect(q.params.get('as_of')).toBe('eq.2026-12-09');
		expect(q.params.get('currency')).toBe('eq.KRW');
		expect(q.params.get('extra->>source')).toBe('eq.web_home_view');
		expect(q.body).toEqual({ total_value: 5_000_000, extra: row.extra });
	});

	it('홈 행이 없으면 INSERT … ON CONFLICT DO NOTHING(ignore-duplicates) — 피드 행이 있으면 아무것도 안 씀', async () => {
		const { repo, requests } = stub([[], []]);
		const r = await recordHomeTrendPoint(repo, row);
		expect(r).toEqual({ written: false, error: null });
		expect(requests).toHaveLength(2);
		const ins = requests[1]!;
		expect(ins.method).toBe('POST');
		expect(ins.table).toBe('portfolio_snapshots');
		expect(ins.params.get('on_conflict')).toBe('owner_id,as_of');
		expect(ins.prefer).toContain('resolution=ignore-duplicates');
		expect(ins.prefer).not.toContain('merge-duplicates');
		expect(ins.body).toMatchObject({
			owner_id: OWNER,
			as_of: '2026-12-09',
			currency: 'KRW',
			total_value: 5_000_000,
			extra: { source: 'web_home_view' }
		});
	});

	it('새로 넣었으면 written=true', async () => {
		const { repo } = stub([[], [{ id: 9 }]]);
		expect(await recordHomeTrendPoint(repo, row)).toEqual({ written: true, error: null });
	});

	it('extra.source는 항상 web_home_view로 고정(다른 출처로 쓰지 않음)', async () => {
		const { repo, requests } = stub([[{ id: 1 }]]);
		await recordHomeTrendPoint(repo, { ...row, extra: { source: 'mcp_feed' } });
		expect((requests[0]!.body as { extra: { source: string } }).extra.source).toBe('web_home_view');
	});
});

describe('listEstimatedPriceKeys', () => {
	it('owner 필터 · 종목·날짜 in · feed_quality=estimated 읽기 전용, 넘긴 쌍만 돌려준다', async () => {
		const { repo, requests } = stub([
			[
				{ instrument_id: 'i1', as_of: '2026-12-09' },
				{ instrument_id: 'i2', as_of: '2026-12-09' } // i2는 12-08 쌍만 물었다 → 제외
			]
		]);
		const r = await listEstimatedPriceKeys(repo, [
			{ instrument_id: 'i1', as_of: '2026-12-09' },
			{ instrument_id: 'i2', as_of: '2026-12-08' }
		]);
		expect([...r.data]).toEqual(['i1|2026-12-09']);
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('price_snapshots');
		expect(new Set(q.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
		expect(q.params.get('extra->>feed_quality')).toBe('eq.estimated');
		expect(q.params.get('instrument_id')).toBe('in.(i1,i2)');
		expect(q.params.get('as_of')).toBe('in.(2026-12-09,2026-12-08)');
	});
	it('쌍이 없으면 요청하지 않는다', async () => {
		const { repo, requests } = stub([]);
		expect((await listEstimatedPriceKeys(repo, [])).data.size).toBe(0);
		expect(requests).toHaveLength(0);
	});
});
