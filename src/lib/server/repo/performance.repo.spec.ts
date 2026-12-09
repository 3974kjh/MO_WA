/** B5 성과 로더의 실제 PostgREST 요청 모양(네트워크 없음): owner 필터·읽기 전용·매핑. */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { listBenchRows, listSellEntries, listUsdkrwOnDates } from './performance.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; table: string; params: URLSearchParams };

function stub(byTable: Record<string, unknown[] | { status: number }>) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const table = url.pathname.replace(/^\/rest\/v1\//, '');
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table,
			params: url.searchParams
		});
		const ans = byTable[table] ?? [];
		if (!Array.isArray(ans))
			return new Response(JSON.stringify({ message: 'boom' }), {
				status: ans.status,
				headers: { 'content-type': 'application/json' }
			});
		return new Response(JSON.stringify(ans), {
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
const owned = (r: Req) => new Set(r.params.getAll('owner_id'));

describe('listSellEntries', () => {
	it('kind=sell·보관 안 됨·owner 필터로 읽기만 하고, 숫자 문자열과 종목 이름을 붙인다', async () => {
		const { repo, requests } = stub({
			journal_entries: [
				{
					id: 'j1',
					entry_date: '2026-12-01',
					instrument_id: 'i1',
					price: '110000',
					qty: '10',
					avg_price: '100000.5',
					currency: 'KRW'
				},
				{
					id: 'j2',
					entry_date: '2026-12-02',
					instrument_id: 'i1',
					price: 5,
					qty: 1,
					avg_price: null,
					currency: 'USD'
				},
				{
					id: 'j3',
					entry_date: '2026-12-03',
					instrument_id: 'gone',
					price: 5,
					qty: 1,
					avg_price: 1,
					currency: 'KRW'
				}
			],
			instruments: [{ id: 'i1', name: '삼성전자', ticker: '005930', asset_type: 'stock' }]
		});
		const r = await listSellEntries(repo);
		expect(r.error).toBeNull();
		expect(r.data).toEqual([
			{
				id: 'j1',
				entry_date: '2026-12-01',
				instrument_id: 'i1',
				ticker: '005930',
				name: '삼성전자',
				price: 110000,
				qty: 10,
				avg_price: 100000.5,
				currency: 'KRW'
			},
			{
				id: 'j2',
				entry_date: '2026-12-02',
				instrument_id: 'i1',
				ticker: '005930',
				name: '삼성전자',
				price: 5,
				qty: 1,
				avg_price: null,
				currency: 'USD'
			}
		]);
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('journal_entries');
		expect(q.params.get('kind')).toBe('eq.sell');
		expect(q.params.get('archived_at')).toBe('is.null');
		expect(owned(q)).toEqual(new Set([`eq.${OWNER}`]));
		expect(requests.every((x) => x.method === 'GET')).toBe(true);
	});
	it('읽기 실패는 error로 돌려준다', async () => {
		const { repo } = stub({ journal_entries: { status: 500 } });
		const r = await listSellEntries(repo);
		expect(r.error).toBeTruthy();
		expect(r.data).toEqual([]);
	});
});

describe('listUsdkrwOnDates', () => {
	it('날짜 범위로 한 번 읽고, 요청한 날짜 중 값이 있는 날만 맵에 넣는다', async () => {
		const { repo, requests } = stub({
			market_indicators: [
				{ as_of: '2026-12-03', value: '1410.5' },
				{ as_of: '2026-12-02', value: 1405 }, // 요청하지 않은 날
				{ as_of: '2026-12-01', value: 0 } // 값 이상
			]
		});
		const r = await listUsdkrwOnDates(repo, ['2026-12-03', '2026-12-01', '2026-12-04']);
		expect([...r.data]).toEqual([['2026-12-03', 1410.5]]);
		const q = requests[0]!;
		expect(q.table).toBe('market_indicators');
		expect(q.params.get('key')).toBe('eq.usdkrw');
		expect(q.params.getAll('as_of').sort()).toEqual(['gte.2026-12-01', 'lte.2026-12-04']);
		expect(owned(q)).toEqual(new Set([`eq.${OWNER}`]));
	});
	it('날짜가 없으면 읽지 않는다', async () => {
		const { repo, requests } = stub({});
		expect((await listUsdkrwOnDates(repo, [])).data.size).toBe(0);
		expect(requests).toHaveLength(0);
	});
});

describe('listBenchRows', () => {
	it('스냅샷의 지문·총평가에 같은 날 코스피를 붙인다(코스피 없는 날은 null, 지문 없는 날은 null)', async () => {
		const { repo, requests } = stub({
			portfolio_snapshots: [
				{ as_of: '2026-12-03', total_value: '1000', extra: { holdings_fp: 'ab12cd34' } },
				{ as_of: '2026-12-02', total_value: 900, extra: { source: 'web_home_view' } },
				{ as_of: '2026-12-01', total_value: 800, extra: null }
			],
			market_indicators: [
				{ as_of: '2026-12-03', value: '2600.5' },
				{ as_of: '2026-12-01', value: 2590 }
			]
		});
		const r = await listBenchRows(repo);
		expect(r.data).toEqual([
			{ as_of: '2026-12-03', total: 1000, fp: 'ab12cd34', kospi: 2600.5 },
			{ as_of: '2026-12-02', total: 900, fp: null, kospi: null },
			{ as_of: '2026-12-01', total: 800, fp: null, kospi: 2590 }
		]);
		const [s, k] = requests;
		expect(s!.table).toBe('portfolio_snapshots');
		expect(s!.params.get('currency')).toBe('eq.KRW');
		expect(owned(s!)).toEqual(new Set([`eq.${OWNER}`]));
		expect(k!.params.get('key')).toBe('eq.kospi');
		expect(k!.params.getAll('as_of').sort()).toEqual(['gte.2026-12-01', 'lte.2026-12-03']);
		expect(requests.every((x) => x.method === 'GET')).toBe(true);
	});
	it('스냅샷이 없으면 코스피도 읽지 않는다', async () => {
		const { repo, requests } = stub({});
		expect((await listBenchRows(repo)).data).toEqual([]);
		expect(requests).toHaveLength(1);
	});
	it('코스피 읽기 실패는 error', async () => {
		const { repo } = stub({
			portfolio_snapshots: [{ as_of: '2026-12-01', total_value: 1, extra: {} }],
			market_indicators: { status: 500 }
		});
		expect((await listBenchRows(repo)).error).toBeTruthy();
	});
});
