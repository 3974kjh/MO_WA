/** B5 성과 로더의 실제 PostgREST 요청 모양(네트워크 없음): owner 필터·읽기 전용·매핑. */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	FX_DATES_PER_QUERY,
	FX_NOTE_CONCURRENCY,
	FX_NOTE_MAX_PAGES,
	FX_NOTE_PAGE,
	listBenchRows,
	listEstimatedFxDates,
	listSellEntries,
	listUsdkrwOnDates,
	noteWindows,
	SELL_ROWS_MAX
} from './performance.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; table: string; params: URLSearchParams };

function stub(
	byTable: Record<
		string,
		| unknown[]
		| { status: number; body?: unknown }
		| ((p: URLSearchParams) => unknown[] | Promise<unknown[]>)
	>
) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const table = url.pathname.replace(/^\/rest\/v1\//, '');
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table,
			params: url.searchParams
		});
		const raw = byTable[table] ?? [];
		const ans = typeof raw === 'function' ? await raw(url.searchParams) : raw;
		if (!Array.isArray(ans))
			return new Response(JSON.stringify(ans.body ?? { message: 'boom' }), {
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
/** B12 이전 DB(칸 없음): 칸 읽기가 이 오류를 받으면 메모(감사 요약)로만 판단한다 */
const NO_COL = {
	status: 400,
	body: { code: '42703', message: 'column market_indicators.estimated does not exist' }
};
const memoReqs = (reqs: Req[]) => reqs.filter((r) => r.table === 'mcp_audit_log');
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
	describe('B5 재리뷰 Nit — 1,000건을 넘는 매도 일지', () => {
		const sellRow = (i: number) => ({
			id: `j${String(i).padStart(5, '0')}`,
			entry_date: '2026-12-01',
			instrument_id: 'i1',
			price: 2,
			qty: 1,
			avg_price: 1,
			currency: 'KRW'
		});
		const inst = [{ id: 'i1', name: '삼성전자', ticker: '005930', asset_type: 'stock' }];
		const serve = (total: number) => (p: URLSearchParams) => {
			const off = Number(p.get('offset') ?? 0);
			const lim = Number(p.get('limit') ?? 1000);
			return Array.from({ length: Math.max(0, Math.min(lim, total - off)) }, (_, k) =>
				sellRow(off + k)
			);
		};
		it('1,000건을 넘으면 쪽으로 이어 읽어 전부 가져온다(잘림 아님)', async () => {
			const { repo, requests } = stub({ journal_entries: serve(2300), instruments: inst });
			const r = await listSellEntries(repo);
			expect(r.error).toBeNull();
			expect(r.data).toHaveLength(2300);
			expect(r.truncated).toBe(false);
			expect(requests.filter((q) => q.table === 'journal_entries')).toHaveLength(3);
		});
		it('딱 한도(5,000건)면 잘린 게 아니고, 한 건이라도 더 있으면 truncated', async () => {
			const exact = await listSellEntries(
				stub({ journal_entries: serve(SELL_ROWS_MAX), instruments: inst }).repo
			);
			expect(exact.data).toHaveLength(SELL_ROWS_MAX);
			expect(exact.truncated).toBe(false);
			const over = await listSellEntries(
				stub({ journal_entries: serve(SELL_ROWS_MAX + 1), instruments: inst }).repo
			);
			expect(over.data).toHaveLength(SELL_ROWS_MAX);
			expect(over.truncated).toBe(true);
		});
	});
	it('읽기 실패는 error로 돌려준다', async () => {
		const { repo } = stub({ journal_entries: { status: 500 } });
		const r = await listSellEntries(repo);
		expect(r.error).toBeTruthy();
		expect(r.data).toEqual([]);
	});
});

describe('listUsdkrwOnDates', () => {
	it('매도가 있는 날짜만 in 목록으로 읽고(기간 전체를 자르지 않음), 값이 있는 날만 맵에 넣는다', async () => {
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
		expect(q.params.get('as_of')).toBe('in.(2026-12-01,2026-12-03,2026-12-04)');
		expect(q.params.get('limit')).toBe('3');
		expect(owned(q)).toEqual(new Set([`eq.${OWNER}`]));
	});
	it('B5 리뷰 Nit: 날짜가 많으면 나눠 묻는다(긴 기간의 오래된 날짜도 빠지지 않음)', async () => {
		const dates = Array.from({ length: 250 }, (_, i) =>
			new Date(Date.UTC(2024, 0, 1) + i * 3 * 86_400_000).toISOString().slice(0, 10)
		);
		const { repo, requests } = stub({ market_indicators: [{ as_of: dates[0], value: 1300 }] });
		const r = await listUsdkrwOnDates(repo, dates);
		expect(requests).toHaveLength(Math.ceil(250 / FX_DATES_PER_QUERY));
		expect(r.data.get(dates[0]!)).toBe(1300);
		const asked = requests.flatMap((q) => q.params.get('as_of')!.slice(4, -1).split(','));
		expect(new Set(asked)).toEqual(new Set(dates));
	});
	it('B12: 칸(market_indicators.estimated)이 정해 준 날은 메모를 읽지 않는다(true=추정, false=확정)', async () => {
		const { repo, requests } = stub({
			market_indicators: [
				{ as_of: '2026-12-09', estimated: true },
				{ as_of: '2026-12-08', estimated: false }
			],
			// 메모는 정반대로 말해도 칸이 이긴다: 12-09 메모 없음, 12-08 메모는 추정
			mcp_audit_log: [
				{
					created_at: '2026-12-08T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-08', [{ k: 'usdkrw', q: 'estimated' }])
				}
			]
		});
		const r = await listEstimatedFxDates(repo, ['2026-12-09', '2026-12-08']);
		expect(r.error).toBeNull();
		expect([...r.data]).toEqual(['2026-12-09']);
		expect(memoReqs(requests)).toHaveLength(0);
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('market_indicators');
		expect(q.params.get('select')).toBe('as_of,estimated');
		expect(q.params.get('key')).toBe('eq.usdkrw');
		expect(q.params.get('as_of')).toBe('in.(2026-12-08,2026-12-09)');
		expect(owned(q)).toEqual(new Set([`eq.${OWNER}`]));
	});
	it('B12: 칸이 null이거나 행이 없는 날만 메모로 판단한다(칸이 정한 날은 합집합에서 메모가 바꾸지 못함)', async () => {
		const { repo, requests } = stub({
			market_indicators: [
				{ as_of: '2026-12-09', estimated: null }, // 모름 → 메모(추정)
				{ as_of: '2026-12-08', estimated: false }, // 확정 → 메모 무시
				{ as_of: '2026-12-07', estimated: null } // 모름 → 메모(표시 없음 = 확정)
				// 12-06: 행 없음 → 메모(추정)
			],
			mcp_audit_log: [
				{
					created_at: '2026-12-09T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-09', [{ k: 'usdkrw', q: 'estimated' }])
				},
				{
					created_at: '2026-12-08T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-08', [{ k: 'usdkrw', q: 'estimated' }])
				},
				{ created_at: '2026-12-07T09:00:00Z', result: 'ok', warnings: note('2026-12-07', []) },
				{
					created_at: '2026-12-06T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-06', [{ k: 'usdkrw', q: 'estimated' }])
				}
			]
		});
		const r = await listEstimatedFxDates(repo, [
			'2026-12-09',
			'2026-12-08',
			'2026-12-07',
			'2026-12-06'
		]);
		expect(r.error).toBeNull();
		expect([...r.data].sort()).toEqual(['2026-12-06', '2026-12-09']);
		expect(memoReqs(requests).length).toBeGreaterThan(0);
	});
	it('B12: 칸이 있는데 읽기가 칸 없음 이외 이유로 실패하면 error(환산하지 않는 쪽으로 실패)', async () => {
		const { repo, requests } = stub({ market_indicators: { status: 500 }, mcp_audit_log: [] });
		expect((await listEstimatedFxDates(repo, ['2026-12-09'])).error).not.toBeNull();
		expect(memoReqs(requests)).toHaveLength(0);
	});
	it('B12: 칸 읽기 실패가 다른 칸 이름 오류(42703, estimated 아님)면 칸 없음으로 보지 않고 error', async () => {
		const { repo } = stub({
			market_indicators: {
				status: 400,
				body: { code: '42703', message: 'column market_indicators.feed_id does not exist' }
			}
		});
		expect((await listEstimatedFxDates(repo, ['2026-12-09'])).error).not.toBeNull();
	});
	it('날짜가 없으면 읽지 않는다', async () => {
		const { repo, requests } = stub({});
		expect((await listUsdkrwOnDates(repo, [])).data.size).toBe(0);
		expect(requests).toHaveLength(0);
	});
});

const note = (feed_date: string, fb: Array<{ k: string; q: string }>, live = true) => [
	{ rule: 'R-FEED-30', message: `dry_run=${live ? 'false' : 'true'} ...` },
	{
		rule: 'R-FEED-36',
		message: JSON.stringify({ v: 1, feed_date, feed_id: 'f', prices: 1, inds: 1, fb, notes: [] })
	}
];

describe('B5 리뷰 M-1 — listEstimatedFxDates', () => {
	it('피드 요약이 usdkrw를 추정으로 표시한 날만 돌려준다(하나라도 추정이면 추정·dry_run 제외)', async () => {
		const { repo, requests } = stub({
			market_indicators: NO_COL,
			mcp_audit_log: [
				// 12-09: 추정으로 보냄
				{
					created_at: '2026-12-09T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-09', [{ k: 'usdkrw', q: 'estimated' }])
				},
				// 12-08: 처음엔 추정, 표시 없이 다시 보냄 → 그래도 추정(L-R1-1)
				{
					created_at: '2026-12-08T12:00:00Z',
					result: 'ok',
					warnings: note('2026-12-08', [])
				},
				{
					created_at: '2026-12-08T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-08', [{ k: 'usdkrw', q: 'estimated' }])
				},
				// 12-05: dry_run만 추정 → 무시
				{
					created_at: '2026-12-05T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-05', [{ k: 'usdkrw', q: 'estimated' }], false)
				},
				// 12-04: 다른 지표만 추정 → 확정
				{
					created_at: '2026-12-04T09:00:00Z',
					result: 'ok',
					warnings: note('2026-12-04', [{ k: 'kospi', q: 'estimated' }])
				}
			]
		});
		const r = await listEstimatedFxDates(repo, [
			'2026-12-09',
			'2026-12-08',
			'2026-12-05',
			'2026-12-04'
		]);
		expect(r.error).toBeNull();
		expect([...r.data].sort()).toEqual(['2026-12-08', '2026-12-09']);
		const q = memoReqs(requests)[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('mcp_audit_log');
		expect(q.params.get('tool')).toBe('eq.submit_daily_market_feed');
		expect(q.params.get('result')).toBe('eq.ok');
		// dry_run·의도·거부 행은 서버에서 거른다: 요약(R-FEED-36)이 있는 행만
		expect(q.params.get('warnings')).toBe('cs.[{"rule":"R-FEED-36"}]');
		expect(owned(q)).toEqual(new Set([`eq.${OWNER}`]));
	});
	it('읽기 실패면 error', async () => {
		expect(
			(
				await listEstimatedFxDates(
					stub({ market_indicators: NO_COL, mcp_audit_log: { status: 500 } }).repo,
					['2026-12-09']
				)
			).error
		).not.toBeNull();
	});
	it('B5 재리뷰 L-R1-2: 한 창에 요약이 1,000행을 넘어도 쪽으로 이어 읽어 오류 없이 판정한다', async () => {
		const total = FX_NOTE_PAGE * 2 + 5;
		// 최신순: 앞쪽은 아무 날 표시 없는 요약, 가장 오래된 행(마지막 쪽)에 12-02 추정
		const all = Array.from({ length: total }, (_, i) => ({
			created_at: new Date(Date.UTC(2026, 11, 9) - i * 1000).toISOString(),
			result: 'ok',
			warnings:
				i === total - 1
					? note('2026-12-02', [{ k: 'usdkrw', q: 'estimated' }])
					: note('2026-12-05', [])
		}));
		const { repo, requests } = stub({
			market_indicators: NO_COL,
			mcp_audit_log: (p) => {
				const off = Number(p.get('offset') ?? 0);
				return all.slice(off, off + Number(p.get('limit') ?? FX_NOTE_PAGE));
			}
		});
		const r = await listEstimatedFxDates(repo, ['2026-12-02', '2026-12-05']);
		expect(r.error).toBeNull();
		expect([...r.data]).toEqual(['2026-12-02']);
		expect(memoReqs(requests)).toHaveLength(3);
	});
	it('B6 Nit: 쪽 읽기는 created_at 다음 id로 순서를 고정한다(같은 시각 행이 쪽 경계에서 빠지거나 겹치지 않음)', async () => {
		const { repo, requests } = stub({ market_indicators: NO_COL, mcp_audit_log: [] });
		await listEstimatedFxDates(repo, ['2026-12-02']);
		expect(memoReqs(requests).length).toBeGreaterThan(0);
		for (const q of memoReqs(requests))
			expect(q.params.get('order')).toBe('created_at.desc,id.asc');
	});
	it('이어 읽을 수 있는 쪽 수를 넘으면 error(추정 여부를 모르니 환산하지 않는다)', async () => {
		const page = Array.from({ length: FX_NOTE_PAGE }, () => ({
			created_at: '2026-12-09T09:00:00Z',
			result: 'ok',
			warnings: []
		}));
		const { repo, requests } = stub({ market_indicators: NO_COL, mcp_audit_log: () => page });
		expect((await listEstimatedFxDates(repo, ['2026-12-09'])).error).not.toBeNull();
		expect(memoReqs(requests)).toHaveLength(FX_NOTE_MAX_PAGES);
	});
	it('B5 재리뷰 L-R1-2: 매도일이 흩어져 있어도 창은 동시에 FX_NOTE_CONCURRENCY개까지만 읽는다', async () => {
		let live = 0;
		let peak = 0;
		const dates = Array.from({ length: 12 }, (_, i) =>
			new Date(Date.UTC(2024, 0, 1) + i * 60 * 86_400_000).toISOString().slice(0, 10)
		);
		const sbStub = stub({
			market_indicators: NO_COL,
			mcp_audit_log: async () => {
				live++;
				peak = Math.max(peak, live);
				await new Promise((r) => setTimeout(r, 5));
				live--;
				return [];
			}
		});
		await listEstimatedFxDates(sbStub.repo, dates);
		expect(memoReqs(sbStub.requests).length).toBe(12);
		expect(FX_NOTE_CONCURRENCY).toBe(4);
		expect(peak).toBeGreaterThan(1);
		expect(peak).toBeLessThanOrEqual(4);
	});
	it('날짜가 없으면 읽지 않는다', async () => {
		const { repo, requests } = stub({});
		expect((await listEstimatedFxDates(repo, [])).data.size).toBe(0);
		expect(requests).toHaveLength(0);
	});
	it('창: 매도일 하루 전부터 열흘 뒤까지, 겹치면 합치고 31일씩 자른다', () => {
		const w = noteWindows(['2026-12-09', '2026-12-01', '2026-03-01']);
		expect(w).toHaveLength(2);
		expect(new Date(w[1]![0]).toISOString()).toBe('2026-11-29T15:00:00.000Z');
		expect(new Date(w[1]![1]).toISOString()).toBe('2026-12-19T15:00:00.000Z');
		const long = noteWindows(
			Array.from({ length: 60 }, (_, i) =>
				new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
			)
		);
		for (const [a, b] of long) expect(b - a).toBeLessThanOrEqual(31 * 86_400_000);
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
