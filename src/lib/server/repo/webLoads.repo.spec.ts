/**
 * FE-10 Low-3: 목록 repo가 count 쿼리와 page 쿼리 둘 다에 owner와 같은 필터를 붙이는지,
 * 실제 supabase-js(postgrest-js) 클라이언트가 만든 HTTP 요청 URL로 확인한다.
 * 네트워크·운영 DB는 쓰지 않는다(fetch를 가로채 요청만 기록하고 고정 응답을 돌려준다).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	getBriefingMeta,
	listBriefingNeighbors,
	listBriefingsWithKospi,
	listInstrumentLabels,
	listInstrumentMeta,
	listJournalPage,
	listOpenProposalRefs,
	listPortfolioPositionDetails,
	ATTENTION_NEEDED_LIMIT,
	listAttentionNeeded,
	listPositionCards,
	loadDashboardValuation,
	countHomeQueue,
	countPendingProposals,
	HOME_QUEUE_COUNT_ROWS,
	listPrincipleHistory,
	listPrincipleQueue,
	listProposalHistory,
	listQueueProposals,
	PRINCIPLE_BODY_PREVIEW_MAX
} from './webLoads.repo';
import { getLatestIndicator, listIndicatorSeries } from './market.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';

type Req = { method: string; table: string; params: URLSearchParams; prefer: string | null };

function stubClient(
	rows: Record<string, unknown[]> = {},
	failTables: string[] = [],
	/** 이 테이블의 count=exact GET에 PostgREST처럼 416(PGRST103, 쪽 범위가 전체를 넘음)을 준다. */
	rangeFail: string[] = [],
	/** content-range의 전체 건수를 이 값으로(행 상한에 걸려 잘린 응답 흉내). */
	totals: Record<string, number> = {}
) {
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
		const prefer = new Headers(init?.headers).get('prefer') ?? '';
		if (method === 'GET' && rangeFail.includes(table) && prefer.includes('count=exact')) {
			return new Response(
				JSON.stringify({ code: 'PGRST103', message: 'Requested range not satisfiable' }),
				{ status: 416, headers: { 'content-type': 'application/json', 'content-range': '*/3' } }
			);
		}
		const body = rows[table] ?? [];
		return new Response(method === 'HEAD' ? null : JSON.stringify(body), {
			status: 200,
			headers: {
				'content-type': 'application/json',
				'content-range': `0-${Math.max(body.length - 1, 0)}/${totals[table] ?? body.length}`
			}
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}

/** owner·필터 관련 파라미터만 추린다(select·order·limit 등 페이지 전용 키는 뺀다). */
function filterParams(p: URLSearchParams): [string, string][] {
	const skip = new Set(['select', 'order', 'limit', 'offset']);
	return [...p.entries()].filter(([k]) => !skip.has(k)).sort(([a], [b]) => a.localeCompare(b));
}

/** owner_id 조건은 이 owner의 eq만 있어야 한다(fromRepo 강제 + withOwnerFilter로 두 번 붙어도 같은 값). */
function expectOwnerOnly(p: URLSearchParams) {
	const v = p.getAll('owner_id');
	expect(v.length).toBeGreaterThan(0);
	expect(new Set(v)).toEqual(new Set([`eq.${OWNER}`]));
}

const page = { page: 1, pageSize: 20, offset: 0, limit: 20 };

describe('FE-10 listBriefingsWithKospi: count·page 요청 모두 같은 owner·필터', () => {
	it('건수는 목록 요청 하나에 count=exact로 같이 받는다(건수 전용 요청 없음)', async () => {
		const { repo, requests } = stubClient({ reports: [] });
		const { data, error } = await listBriefingsWithKospi(repo, page, { q: 'FOMC' });
		expect(error).toBeNull();
		expect(data.total).toBe(0);
		const reports = requests.filter((r) => r.table === 'reports');
		expect(reports.map((r) => r.method)).toEqual(['GET']);
		expect(reports[0].prefer).toContain('count=exact');
		expectOwnerOnly(reports[0].params);
	});

	it('쪽 범위가 전체를 넘으면(416) 같은 필터로 건수만 다시 세어 빈 쪽 + 실제 건수', async () => {
		// 건수 HEAD는 0이 아닌 실제 건수(37)를 준다 — 대체 경로가 그 값을 그대로 싣는지 본다.
		const { repo, requests } = stubClient({}, [], ['reports'], { reports: 37 });
		const { data, error } = await listBriefingsWithKospi(
			repo,
			{ page: 9, pageSize: 20, offset: 160, limit: 20 },
			{ q: 'FOMC' }
		);
		expect(error).toBeNull();
		expect(data.items).toEqual([]);
		expect(data.total).toBe(37);
		expect(requests.filter((r) => r.table === 'reports').map((r) => r.method)).toEqual([
			'GET',
			'HEAD'
		]);
	});

	it('q·tag·month가 목록 요청과 (416일 때) 건수 요청에 같은 모양으로 붙는다', async () => {
		const { repo, requests } = stubClient({}, [], ['reports']);
		const { error } = await listBriefingsWithKospi(repo, page, {
			q: 'FOMC',
			tag: '52주 저가',
			month: '2026-11'
		});
		expect(error).toBeNull();
		const reports = requests.filter((r) => r.table === 'reports');
		expect(reports.map((r) => r.method)).toEqual(['GET', 'HEAD']);
		const [list, count] = reports;
		expect(filterParams(count.params)).toEqual(filterParams(list.params));
		expectOwnerOnly(count.params);
		expectOwnerOnly(list.params);
		expect(list.params.get('or')).toBe(
			'(search_tsv.wfts(simple)."FOMC",title.ilike."%FOMC%",headline.ilike."%FOMC%")'
		);
		// Low-2: 원소를 큰따옴표로 감싼 배열 리터럴(공백이 있어도 원소 하나).
		expect(list.params.get('tags')).toBe('cs.{"52주 저가"}');
		expect(list.params.getAll('report_date')).toEqual(['gte.2026-11-01', 'lt.2026-12-01']);
		expect(list.params.get('archived_at')).toBe('is.null');
	});

	it('허용 밖 tag는 두 요청 어디에도 실리지 않는다', async () => {
		for (const tag of ['a,b', 'a}', 'x"y', '{a}', 'a\\b']) {
			const { repo, requests } = stubClient({}, [], ['reports']);
			await listBriefingsWithKospi(repo, page, { q: '', tag, month: '' });
			const reports = requests.filter((r) => r.table === 'reports');
			expect(reports).toHaveLength(2);
			for (const r of reports) {
				expect(r.params.has('tags')).toBe(false);
				expectOwnerOnly(r.params);
			}
		}
	});

	it('or() 주입 시도가 owner 조건을 바꾸지 못한다', async () => {
		const { repo, requests } = stubClient();
		await listBriefingsWithKospi(repo, page, {
			q: 'x),owner_id.neq.(y',
			tag: '',
			month: ''
		});
		for (const r of requests.filter((x) => x.table === 'reports')) {
			expectOwnerOnly(r.params);
			expect(r.params.getAll('or')).toHaveLength(1);
			expect(r.params.get('or')).toBe(
				'(search_tsv.wfts(simple)."x owner id.neq. y",title.ilike."%x owner id.neq. y%",headline.ilike."%x owner id.neq. y%")'
			);
		}
	});

	it('kospi 보조 조회에도 owner가 붙는다', async () => {
		const { repo, requests } = stubClient({
			reports: [
				{
					id: 'r1',
					kind: 'daily_brief',
					headline: 'h',
					title: 't',
					report_date: '2026-11-20',
					tags: []
				}
			]
		});
		const { data } = await listBriefingsWithKospi(repo, page, undefined);
		expect(data.items).toHaveLength(1);
		const mi = requests.find((r) => r.table === 'market_indicators');
		if (!mi) throw new Error('market_indicators 요청이 없다');
		expectOwnerOnly(mi.params);
	});
});

describe('FE-10 listJournalPage: count·page 요청 모두 같은 owner·필터', () => {
	it('정상이면 목록 요청 하나(count=exact)로 건수까지 받는다', async () => {
		const { repo, requests } = stubClient({ journal_entries: [] });
		const { error } = await listJournalPage(repo, { page: 1, pageSize: 30, offset: 0, limit: 30 });
		expect(error).toBeNull();
		const journal = requests.filter((r) => r.table === 'journal_entries');
		expect(journal.map((r) => r.method)).toEqual(['GET']);
		expect(journal[0].prefer).toContain('count=exact');
	});

	it('type·ticker·q가 목록 요청과 (416일 때) 건수 요청에 같은 모양으로 붙는다', async () => {
		const { repo, requests } = stubClient({}, [], ['journal_entries'], { journal_entries: 42 });
		const { data, error } = await listJournalPage(
			repo,
			{ page: 1, pageSize: 30, offset: 0, limit: 30 },
			{ type: 'buy', ticker: 'NVDA', q: '추가' }
		);
		expect(error).toBeNull();
		expect(data.total).toBe(42);
		const journal = requests.filter((r) => r.table === 'journal_entries');
		expect(journal.map((r) => r.method)).toEqual(['GET', 'HEAD']);
		const [list, count] = journal;
		expect(filterParams(count.params)).toEqual(filterParams(list.params));
		for (const r of journal) {
			expectOwnerOnly(r.params);
			expect(r.params.get('kind')).toBe('eq.buy');
			expect(r.params.get('tickers')).toBe('cs.{NVDA}');
			expect(r.params.get('or')).toBe(
				'(search_tsv.wfts(simple)."추가",title.ilike."%추가%",memo_md.ilike."%추가%",review_md.ilike."%추가%")'
			);
			expect(r.params.get('archived_at')).toBe('is.null');
		}
	});
});

describe('FE-06 L-2 listJournalPage: 명시 컬럼', () => {
	it('page 요청 select가 리터럴 컬럼 목록이고(*·search_tsv 없음) owner 필터를 유지한다', async () => {
		const { repo, requests } = stubClient();
		await listJournalPage(repo, { page: 1, pageSize: 30, offset: 0, limit: 30 }, {});
		const page = requests.find((r) => r.table === 'journal_entries' && r.method === 'GET');
		if (!page) throw new Error('journal_entries GET 요청이 없다');
		expect(page.params.get('select')).toBe(
			'id,entry_date,kind,state,title,tickers,instrument_id,price,qty,avg_price,breakeven,currency,memo_md,source_url,report_id,source_bot_id'
		);
		expect(page.params.get('select')).not.toContain('*');
		expect(page.params.get('select')).not.toContain('search_tsv');
		expectOwnerOnly(page.params);
		expect(page.params.get('archived_at')).toBe('is.null');
	});
});

describe('FE-03 홈 보조 load', () => {
	it('listIndicatorSeries: owner·key 조건, 최신 N개를 오름차순으로, 숫자 아닌 값은 뺀다', async () => {
		const { repo, requests } = stubClient({
			market_indicators: [
				{ as_of: '2026-11-20', value: '11.5' },
				{ as_of: '2026-11-19', value: null },
				{ as_of: '2026-11-18', value: 10 }
			]
		});
		const { data, error } = await listIndicatorSeries(repo, 'kospi', 500);
		expect(error).toBeNull();
		expect(data).toEqual([
			{ as_of: '2026-11-18', value: 10 },
			{ as_of: '2026-11-20', value: 11.5 }
		]);
		const [r] = requests;
		expectOwnerOnly(r.params);
		expect(r.params.get('key')).toBe('eq.kospi');
		expect(r.params.get('order')).toBe('as_of.desc');
		expect(r.params.get('limit')).toBe('60');
	});

	it('listInstrumentLabels: id 중복 제거, owner 조건, 빈 목록이면 요청 없음', async () => {
		const empty = stubClient();
		expect(await listInstrumentLabels(empty.repo, [])).toEqual({ data: [], error: null });
		expect(empty.requests).toHaveLength(0);

		const { repo, requests } = stubClient({
			instruments: [{ id: 'a', name: '가', ticker: 'A' }]
		});
		const { data } = await listInstrumentLabels(repo, ['a', 'a', 'b']);
		expect(data).toEqual([{ id: 'a', name: '가', ticker: 'A' }]);
		expect(requests).toHaveLength(1);
		expectOwnerOnly(requests[0].params);
		expect(requests[0].params.get('id')).toBe('in.(a,b)');
		expect(requests[0].params.get('select')).toBe('id,name,ticker,asset_type');
	});
});

describe('FE-07 변경 요청 보조 load', () => {
	it('listProposalHistory: 종결 상태만, count·page 같은 owner·필터, 결정 시각 최신순', async () => {
		const { repo, requests } = stubClient({
			position_proposals: [
				{
					id: 'h1',
					display_id: 'P-0003',
					change_type: 'set_qty_avg',
					status: 'approved',
					proposed_by_type: 'user',
					proposed_by: null,
					proposed_values: { qty: 2 },
					applied_values: { qty: 2 },
					current_values: null,
					reason_md: '이유',
					decision_note: '메모',
					evidence: [],
					base_version: 1,
					position_id: null,
					instrument_id: 'i1',
					created_at: '2026-11-21T00:00:00Z',
					expires_at: '2026-11-28T00:00:00Z',
					held_at: null,
					decided_at: '2026-11-21T01:00:00Z'
				}
			]
		});
		const { data, error } = await listProposalHistory(repo, page);
		expect(error).toBeNull();
		expect(data.items).toHaveLength(1);
		expect(data.items[0]).toMatchObject({
			reason_md: '이유',
			decision_note: '메모',
			proposer_name: '나'
		});
		const pp = requests.filter((r) => r.table === 'position_proposals');
		expect(pp.map((r) => r.method)).toEqual(['GET']);
		const [list] = pp;
		expect(list.prefer).toContain('count=exact');
		for (const r of pp) {
			expectOwnerOnly(r.params);
			expect(r.params.get('status')).toBe(
				'in.(approved,rejected,superseded,cancelled,expired,conflict)'
			);
		}
		expect(list.params.get('order')).toBe('decided_at.desc.nullslast,created_at.desc');
		expect(requests.every((r) => r.method === 'GET' || r.method === 'HEAD')).toBe(true);
	});

	it('listInstrumentMeta: asset_type 포함, owner 조건, 빈 목록이면 요청 없음', async () => {
		const empty = stubClient();
		expect(await listInstrumentMeta(empty.repo, [])).toEqual({ data: [], error: null });
		expect(empty.requests).toHaveLength(0);
		const { repo, requests } = stubClient({
			instruments: [{ id: 'a', name: '가', ticker: 'A', asset_type: 'etf' }]
		});
		const { data } = await listInstrumentMeta(repo, ['a', 'a']);
		expect(data).toEqual([{ id: 'a', name: '가', ticker: 'A', asset_type: 'etf' }]);
		expectOwnerOnly(requests[0].params);
		expect(requests[0].params.get('select')).toBe('id,name,ticker,asset_type');
	});

	it('listPrincipleQueue: pending·on_hold만, owner 조건, 본문은 앞부분만', async () => {
		const long = '가'.repeat(PRINCIPLE_BODY_PREVIEW_MAX + 5);
		const { repo, requests } = stubClient({
			principle_proposals: [
				{
					id: 'r1',
					display_id: 'R-0002',
					status: 'pending',
					clause_ref: null,
					proposed_body_md: long,
					reason_md: '이유',
					decision_note: null,
					proposed_by_type: 'user',
					proposed_by: null,
					evidence: [{ kind: 'user_statement', label: '내 판단' }],
					attention_started_at: null,
					acknowledged_at: null,
					base_version: 3,
					created_at: '2026-11-21T00:00:00Z',
					held_at: null,
					decided_at: null
				}
			]
		});
		const { data, error } = await listPrincipleQueue(repo, page);
		expect(error).toBeNull();
		expect(data.total).toBe(1);
		expect(data.items[0]).toMatchObject({
			display_id: 'R-0002',
			body_truncated: true,
			reason_md: '이유',
			proposer_name: '나'
		});
		expect([...data.items[0].body_preview]).toHaveLength(PRINCIPLE_BODY_PREVIEW_MAX);
		const pr = requests.filter((r) => r.table === 'principle_proposals');
		expect(pr.map((r) => r.method)).toEqual(['GET']);
		expect(pr[0].prefer).toContain('count=exact');
		for (const r of pr) {
			expectOwnerOnly(r.params);
			expect(r.params.get('status')).toBe('in.(pending,on_hold)');
		}
		expect(requests.every((r) => r.method === 'GET' || r.method === 'HEAD')).toBe(true);
	});

	it('listPrincipleHistory: 종결 상태, 결정 시각 최신순, owner 조건', async () => {
		const { repo, requests } = stubClient({ principle_proposals: [] });
		const { data, error } = await listPrincipleHistory(repo, page);
		expect(error).toBeNull();
		expect(data.items).toEqual([]);
		const pr = requests.filter((r) => r.table === 'principle_proposals');
		for (const r of pr) {
			expectOwnerOnly(r.params);
			expect(r.params.get('status')).toBe(
				'in.(approved,rejected,superseded,cancelled,expired,conflict)'
			);
		}
		expect(pr.map((r) => r.method)).toEqual(['GET']);
		expect(pr[0].params.get('order')).toBe('decided_at.desc.nullslast,created_at.desc');
	});

	it('변경 요청·원칙 목록도 쪽 범위가 넘으면(416) 같은 필터로 건수만 다시 센다', async () => {
		const { repo, requests } = stubClient({}, [], ['position_proposals', 'principle_proposals'], {
			position_proposals: 23,
			principle_proposals: 11
		});
		const far = { page: 9, pageSize: 20, offset: 160, limit: 20 };
		const [q, h, pq] = await Promise.all([
			listQueueProposals(repo, far),
			listProposalHistory(repo, far),
			listPrincipleQueue(repo, far)
		]);
		for (const r of [q, h, pq]) {
			expect(r.error).toBeNull();
			expect(r.data.items).toEqual([]);
		}
		// 빈 쪽이어도 건수는 HEAD가 센 실제 값
		expect(q.data.total).toBe(23);
		expect(h.data.total).toBe(23);
		expect(pq.data.total).toBe(11);
		const heads = requests.filter((r) => r.method === 'HEAD');
		expect(heads).toHaveLength(3);
		for (const head of heads) {
			expectOwnerOnly(head.params);
			const get = requests.find(
				(r) =>
					r.method === 'GET' &&
					r.table === head.table &&
					r.params.get('status') === head.params.get('status')
			);
			expect(get).toBeDefined();
			expect(filterParams(head.params)).toEqual(filterParams(get!.params));
		}
	});

	it('listAttentionNeeded: 원칙은 같은 매퍼(앞 2000자 평문·잘림·조항), 명시 컬럼, owner 조건', async () => {
		const long = '나'.repeat(PRINCIPLE_BODY_PREVIEW_MAX + 1);
		const { repo, requests } = stubClient({
			position_proposals: [],
			principle_proposals: [
				{
					id: 'ra',
					display_id: 'R-0005',
					status: 'conflict',
					clause_ref: '1-3',
					proposed_body_md: long,
					reason_md: '확인 이유',
					decision_note: null,
					proposed_by_type: 'user',
					proposed_by: null,
					evidence: [],
					attention_started_at: '2026-11-21T00:00:00Z',
					acknowledged_at: null,
					base_version: 2,
					created_at: '2026-11-20T00:00:00Z',
					held_at: null,
					decided_at: '2026-11-21T00:00:00Z'
				}
			]
		});
		const { data, error } = await listAttentionNeeded(repo, new Date('2026-11-22T00:00:00Z'));
		expect(error).toBeNull();
		expect(data.principles).toHaveLength(1);
		const p = data.principles[0];
		expect(p).toMatchObject({
			display_id: 'R-0005',
			status: 'conflict',
			clause_ref: '1-3',
			body_truncated: true,
			reason_md: '확인 이유',
			proposer_name: '나'
		});
		expect([...p.body_preview]).toHaveLength(PRINCIPLE_BODY_PREVIEW_MAX);
		const pr = requests.filter((r) => r.table === 'principle_proposals' && r.method === 'GET');
		expect(pr).toHaveLength(1);
		expectOwnerOnly(pr[0].params);
		expect(pr[0].params.get('select')).not.toBe('*');
		expect(pr[0].params.get('select')).toContain('proposed_body_md');
		expect(pr[0].params.get('select')).toContain('clause_ref');
		expect(requests.every((r) => r.method === 'GET' || r.method === 'HEAD')).toBe(true);
	});
});

describe('FE-07 Low-3 확인 필요 목록 건수 상한', () => {
	it('포지션·원칙 두 쿼리 모두 같은 상한(50)을 limit으로 건다', async () => {
		expect(ATTENTION_NEEDED_LIMIT).toBe(50);
		const { repo, requests } = stubClient({ position_proposals: [], principle_proposals: [] });
		const { error } = await listAttentionNeeded(repo, new Date('2026-11-22T00:00:00Z'));
		expect(error).toBeNull();
		for (const table of ['position_proposals', 'principle_proposals']) {
			const get = requests.filter((r) => r.table === table && r.method === 'GET');
			expect(get).toHaveLength(1);
			expect(get[0].params.get('limit')).toBe(String(ATTENTION_NEEDED_LIMIT));
			expect(get[0].params.get('order')).toBe('attention_started_at.desc');
			expectOwnerOnly(get[0].params);
		}
	});
});

describe('FE-07 확인 필요 실제 건수 조회', () => {
	const now = new Date('2026-11-22T00:00:00Z');
	const strip = (p: URLSearchParams) =>
		[...p.entries()].filter(([k]) => !['select', 'order', 'limit'].includes(k)).sort();

	it('건수는 두 목록 요청(count=exact, 상한과 무관한 전체 건수)으로 같이 받아 합계를 돌려준다', async () => {
		const { repo, requests } = stubClient({
			position_proposals: [{ id: 'x' }],
			principle_proposals: []
		});
		const { data, countError, error } = await listAttentionNeeded(repo, now);
		expect(error).toBeNull();
		expect(countError).toBeNull();
		expect(data.total).toBe(1);
		expect(requests.filter((r) => r.method === 'HEAD')).toHaveLength(0);
		for (const table of ['position_proposals', 'principle_proposals']) {
			const get = requests.filter((r) => r.table === table && r.method === 'GET');
			expect(get).toHaveLength(1);
			expect(get[0].prefer).toContain('count=exact');
			expect(strip(get[0].params).length).toBeGreaterThan(0);
			expectOwnerOnly(get[0].params);
		}
	});

	it('건수 헤더가 없으면 목록은 정상, total은 null(지어내지 않음)', async () => {
		const sb = createClient('http://stub.local', 'stub-anon-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: (async () =>
					new Response('[]', {
						status: 200,
						headers: { 'content-type': 'application/json' }
					})) as typeof fetch
			}
		});
		const { data, error } = await listAttentionNeeded(forUser(sb as never, OWNER), now);
		expect(error).toBeNull();
		expect(data.total).toBeNull();
		expect(data.positions).toEqual([]);
	});
});

describe('FE-07 Low-4 변경 요청 조회 select 컬럼 명시', () => {
	const EXPECTED =
		'id,display_id,change_type,status,calc_note,reason_md,decision_note,proposed_by_type,proposed_by,evidence,attention_started_at,acknowledged_at,base_version,proposed_values,applied_values,current_values,position_id,instrument_id,created_at,expires_at,held_at,decided_at';
	const page = { page: 1, pageSize: 20, offset: 0, limit: 20 };

	async function listSelect(
		run: (repo: ReturnType<typeof stubClient>['repo']) => Promise<unknown>
	) {
		const { repo, requests } = stubClient({ position_proposals: [] });
		await run(repo);
		const get = requests.filter((r) => r.table === 'position_proposals' && r.method === 'GET');
		expect(get).toHaveLength(1);
		return get[0].params.get('select');
	}

	it('listQueueProposals·listProposalHistory·listAttentionNeeded는 같은 명시 컬럼만 요청한다(* 아님)', async () => {
		const q = await listSelect((r) => listQueueProposals(r, page));
		const h = await listSelect((r) => listProposalHistory(r, page));
		const a = await listSelect((r) => listAttentionNeeded(r, new Date('2026-11-22T00:00:00Z')));
		for (const sel of [q, h, a]) {
			expect(sel).not.toBe('*');
			expect(sel).toBe(EXPECTED);
		}
	});

	it('쓰지 않는 컬럼(owner_id·client_ref·proposed_by_user 등)은 가져오지 않는다', async () => {
		const sel = await listSelect((r) => listQueueProposals(r, page));
		const cols = (sel ?? '').split(',');
		for (const c of [
			'owner_id',
			'display_no',
			'proposed_by_user',
			'client_ref',
			'decided_by',
			'result_position_id',
			'acknowledged_by',
			'updated_at'
		]) {
			expect(cols).not.toContain(c);
		}
	});
});

describe('홈 countHomeQueue: 첫 응답용 확인 대기 건수(합·pending)', () => {
	const st = (...statuses: string[]) => statuses.map((status) => ({ status }));

	it('표마다 status만 읽는 GET 1번(owner + pending·on_hold, 상한) — 합은 count, pending은 행에서', async () => {
		const { repo, requests } = stubClient({
			position_proposals: st('pending', 'on_hold', 'pending'),
			principle_proposals: st('on_hold', 'pending')
		});
		const { data, error } = await countHomeQueue(repo);
		expect(error).toBeNull();
		expect(data).toEqual({ total: 5, pending: 3 });
		expect(requests.map((r) => `${r.method} ${r.table}`).sort()).toEqual([
			'GET position_proposals',
			'GET principle_proposals'
		]);
		for (const r of requests) {
			expectOwnerOnly(r.params);
			expect(r.params.get('select')).toBe('status');
			expect(r.params.get('status')).toBe('in.(pending,on_hold)');
			expect(r.params.get('limit')).toBe(String(HOME_QUEUE_COUNT_ROWS));
			expect(r.prefer).toContain('count=exact');
		}
	});

	it('행이 상한에 걸려 잘렸으면 pending만 HEAD로 정확히 다시 센다', async () => {
		const { repo, requests } = stubClient(
			{ position_proposals: st('pending', 'on_hold'), principle_proposals: [] },
			[],
			[],
			{ position_proposals: 500 }
		);
		const { data, error } = await countHomeQueue(repo);
		expect(error).toBeNull();
		expect(data?.total).toBe(500);
		expect(requests.filter((r) => r.method === 'HEAD').map((r) => r.params.get('status'))).toEqual([
			'eq.pending',
			'eq.pending'
		]);
	});

	it('경계: 정확히 상한(200)행이면 HEAD 없음, 201건(200행만 옴)이면 HEAD로 다시 세고 합 201', async () => {
		const rows200 = st(...Array.from({ length: HOME_QUEUE_COUNT_ROWS }, () => 'pending'));
		expect(HOME_QUEUE_COUNT_ROWS).toBe(200);
		const at = stubClient({ position_proposals: rows200, principle_proposals: [] });
		const atRes = await countHomeQueue(at.repo);
		expect(atRes.error).toBeNull();
		expect(atRes.data).toEqual({ total: 200, pending: 200 });
		expect(at.requests.filter((r) => r.method === 'HEAD')).toHaveLength(0);

		const over = stubClient({ position_proposals: rows200, principle_proposals: [] }, [], [], {
			position_proposals: HOME_QUEUE_COUNT_ROWS + 1
		});
		const overRes = await countHomeQueue(over.repo);
		expect(overRes.error).toBeNull();
		expect(overRes.data?.total).toBe(201);
		const heads = over.requests.filter((r) => r.method === 'HEAD');
		expect(heads.map((r) => r.params.get('status'))).toEqual(['eq.pending', 'eq.pending']);
		for (const h of heads) expectOwnerOnly(h.params);
		// 스텁 HEAD는 그 표의 전체 건수를 돌려준다(포지션 201 + 원칙 0)
		expect(overRes.data?.pending).toBe(201);
	});

	it('한 표라도 못 읽으면 data null + error(원문은 호출 쪽이 로그에만)', async () => {
		const { repo } = stubClient({ position_proposals: st('pending') }, ['principle_proposals']);
		const { data, error } = await countHomeQueue(repo);
		expect(data).toBeNull();
		expect(error).not.toBeNull();
	});
});

describe('FE-07 countPendingProposals: nav 대기 건수 = pending 포지션 + pending 원칙', () => {
	const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `x${i}` }));

	it('두 테이블을 owner + status=eq.pending 으로, HEAD count로만 조회한다(on_hold 제외)', async () => {
		const { repo, requests } = stubClient({
			position_proposals: rows(2),
			principle_proposals: rows(3)
		});
		await countPendingProposals(repo);
		expect(requests.map((r) => r.table).sort()).toEqual([
			'position_proposals',
			'principle_proposals'
		]);
		for (const r of requests) {
			expect(r.method).toBe('HEAD');
			expectOwnerOnly(r.params);
			expect(r.params.get('status')).toBe('eq.pending');
			expect(r.params.get('status')).not.toContain('on_hold');
			expect(r.params.get('status')).not.toContain('in.(');
			// 건수는 Prefer: count=exact 헤더로 요청한다(HEAD + 본문 없음)
			expect(r.prefer).toContain('count=exact');
		}
	});

	it('반환값은 두 테이블 count의 합이다(원칙 쿼리를 빼면 실패하도록 서로 다른 count)', async () => {
		const { repo } = stubClient({ position_proposals: rows(2), principle_proposals: rows(3) });
		const { data, error } = await countPendingProposals(repo);
		expect(error).toBeNull();
		expect(data).toBe(5);
		expect(data).not.toBe(2);
	});

	it('원칙 테이블만 pending이 있어도 센다', async () => {
		const { repo } = stubClient({ principle_proposals: rows(4) });
		expect((await countPendingProposals(repo)).data).toBe(4);
	});

	it('한쪽 쿼리가 오류면 과소 집계하지 않고 data 0 + error', async () => {
		for (const failing of ['position_proposals', 'principle_proposals']) {
			const { repo } = stubClient({ position_proposals: rows(2), principle_proposals: rows(3) }, [
				failing
			]);
			const { data, error } = await countPendingProposals(repo);
			expect(data).toBe(0);
			expect(error).not.toBeNull();
		}
	});

	it('(d) 양쪽 쿼리가 모두 오류여도 data 0 + error(던지지 않음)', async () => {
		const { repo } = stubClient({ position_proposals: rows(2), principle_proposals: rows(3) }, [
			'position_proposals',
			'principle_proposals'
		]);
		const { data, error } = await countPendingProposals(repo);
		expect(data).toBe(0);
		expect(error).not.toBeNull();
	});

	it('(e) 두 테이블 모두 0건이면 data 0 + error 없음(오류와 구분)', async () => {
		const { repo, requests } = stubClient({ position_proposals: [], principle_proposals: [] });
		const { data, error } = await countPendingProposals(repo);
		expect(error).toBeNull();
		expect(data).toBe(0);
		expect(requests).toHaveLength(2);
	});

	it('(f) 건수 응답 헤더가 없어도 NaN 없이 data 0(홈 pill은 0이면 숨김), error 없음', async () => {
		const noRange = async () => new Response(null, { status: 200 });
		const sb = createClient('http://stub.local', 'stub-anon-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: { fetch: noRange as typeof fetch }
		});
		const { data, error } = await countPendingProposals(forUser(sb as never, OWNER));
		expect(error).toBeNull();
		expect(data).toBe(0);
		expect(Number.isNaN(data)).toBe(false);
	});
});

describe('FE-05 포트폴리오 읽기 로더', () => {
	it('listPortfolioPositionDetails: GET 한 번, owner·보관 제외·3상태, 시장은 embed', async () => {
		const { repo, requests } = stubClient({
			positions: [
				{
					id: 'p',
					instrument_id: 'i',
					status: 'closed',
					currency: 'KRW',
					qty: 0,
					avg_price: 10,
					breakeven: null,
					memo: '메모',
					trigger_price: null,
					trigger_direction: 'up?',
					watch_only: null,
					closed_at: null,
					instruments: { market: 'KRX' }
				}
			]
		});
		const { data, error } = await listPortfolioPositionDetails(repo);
		expect(error).toBeNull();
		expect(data[0]).toMatchObject({
			id: 'p',
			market: 'KRX',
			trigger_direction: 'below',
			watch_only: false
		});
		expect(data[0]).not.toHaveProperty('instruments');
		expect(requests).toHaveLength(1);
		expect(requests[0].method).toBe('GET');
		expectOwnerOnly(requests[0].params);
		expect(requests[0].params.get('archived_at')).toBe('is.null');
		expect(requests[0].params.get('status')).toBe('in.(holding,planned,closed)');
		expect(requests[0].params.get('select')).toContain('instruments(market)');
		expect(requests[0].params.get('select')).not.toContain('closed_at');
	});

	it('listOpenProposalRefs: position_id 있는 pending·on_hold, 보류 = 포지션 on_hold + 원칙 on_hold', async () => {
		const { repo, requests } = stubClient({
			position_proposals: [
				{ position_id: 'a', status: 'pending' },
				{ position_id: 'b', status: 'on_hold' },
				{ position_id: null, status: 'on_hold' }
			],
			principle_proposals: [{ id: 'r1' }, { id: 'r2' }]
		});
		const { data, error } = await listOpenProposalRefs(repo);
		expect(error).toBeNull();
		expect(data.positions).toEqual([
			{ position_id: 'a', status: 'pending' },
			{ position_id: 'b', status: 'on_hold' }
		]);
		expect(data.holdCount).toBe(4);
		expect(requests.every((r) => r.method === 'GET' || r.method === 'HEAD')).toBe(true);
		for (const r of requests) expectOwnerOnly(r.params);
	});

	const refRows = {
		position_proposals: [
			{ position_id: 'a', status: 'pending' },
			{ position_id: 'b', status: 'on_hold' }
		],
		principle_proposals: [{ id: 'r1' }, { id: 'r2' }]
	};

	it('listOpenProposalRefs: 원칙 쪽만 실패하면 포지션 ref는 그대로, 원칙 쪽은 빈 값(전체 오류 아님)', async () => {
		const { repo, requests } = stubClient(refRows, ['principle_proposals']);
		const { data, error, partialError } = await listOpenProposalRefs(repo);
		expect(error).toBeNull();
		expect(partialError).not.toBeNull();
		expect(data.positions).toEqual([
			{ position_id: 'a', status: 'pending' },
			{ position_id: 'b', status: 'on_hold' }
		]);
		expect(data.holdCount).toBe(1);
		for (const r of requests) expectOwnerOnly(r.params);
	});

	it('listOpenProposalRefs: 포지션 쪽만 실패하면 원칙 보류 건수는 그대로, 포지션 쪽은 빈 값', async () => {
		const { repo, requests } = stubClient(refRows, ['position_proposals']);
		const { data, error, partialError } = await listOpenProposalRefs(repo);
		expect(error).toBeNull();
		expect(partialError).not.toBeNull();
		expect(data.positions).toEqual([]);
		expect(data.holdCount).toBe(2);
		for (const r of requests) expectOwnerOnly(r.params);
	});

	it('listOpenProposalRefs: 양쪽 모두 실패하면 빈 값 + 전체 오류', async () => {
		const { repo } = stubClient(refRows, ['position_proposals', 'principle_proposals']);
		const { data, error } = await listOpenProposalRefs(repo);
		expect(error).not.toBeNull();
		expect(data).toEqual({ positions: [], holdCount: 0 });
	});

	it('listOpenProposalRefs: 모두 성공이면 partialError 없음(null)', async () => {
		const { repo } = stubClient(refRows);
		const { error, partialError } = await listOpenProposalRefs(repo);
		expect(error).toBeNull();
		expect(partialError).toBeNull();
	});
});

describe('FE-03 Low-2 홈 평가금액: 이미 읽은 가격·환율을 다시 읽지 않는다', () => {
	const posRow = (
		id: string,
		ins: string,
		currency: string,
		qty: number | null,
		status = 'holding'
	) => ({
		id,
		instrument_id: ins,
		status,
		currency,
		qty,
		avg_price: 1,
		approval_version: 1,
		trigger_price: null,
		trigger_direction: 'below',
		watch_only: false,
		archived_at: null
	});
	const rows = {
		positions: [
			posRow('p1', 'i1', 'KRW', 10),
			posRow('p2', 'i2', 'USD', 2),
			posRow('p3', 'i3', 'KRW', 5), // 가격 없음 → 제외 건수 쪽
			posRow('p4', 'i1', 'KRW', 1, 'planned')
		],
		// 같은 종목의 오래된 행이 뒤에 있어도 최신(as_of desc 첫 행)만 쓴다.
		price_snapshots: [
			{ instrument_id: 'i1', close: 100, currency: 'KRW', as_of: '2026-11-20' },
			{ instrument_id: 'i2', close: 50, currency: 'USD', as_of: '2026-11-20' },
			{ instrument_id: 'i1', close: 90, currency: 'KRW', as_of: '2026-11-19' }
		],
		market_indicators: [{ key: 'usdkrw', value: 1400, change_pct: null, as_of: '2026-11-20' }]
	};
	const count = (reqs: Req[], table: string) =>
		reqs.filter((r) => r.table === table && r.method === 'GET').length;

	it('카드+이미 읽은 환율을 넘기면 price_snapshots·market_indicators를 더 읽지 않고 결과가 같다', async () => {
		// 기준: 아무것도 넘기지 않은 경로(카드 읽기 + 환율 읽기)
		const base = stubClient(rows);
		const expected = await loadDashboardValuation(base.repo);

		const { repo, requests } = stubClient(rows);
		const cards = await listPositionCards(repo);
		const fx = await getLatestIndicator(repo, 'usdkrw');
		const before = {
			prices: count(requests, 'price_snapshots'),
			fx: count(requests, 'market_indicators')
		};
		expect(before).toEqual({ prices: 1, fx: 1 });

		const got = await loadDashboardValuation(repo, cards.data, fx);
		expect(count(requests, 'price_snapshots')).toBe(before.prices);
		expect(count(requests, 'market_indicators')).toBe(before.fx);
		expect(got).toEqual(expected);
		expect(got.data).toEqual({
			totalKrw: 10 * 100 + 2 * 50 * 1400,
			usdkrw: 1400,
			usdkrwAsOf: '2026-11-20',
			positions: [
				{
					id: 'p1',
					qty: 10,
					currency: 'KRW',
					latestClose: 100,
					latestAsOf: '2026-11-20',
					valueKrw: 1000
				},
				{
					id: 'p2',
					qty: 2,
					currency: 'USD',
					latestClose: 50,
					latestAsOf: '2026-11-20',
					valueKrw: 140000
				},
				{ id: 'p3', qty: 5, currency: 'KRW', latestClose: null, latestAsOf: null, valueKrw: null }
			]
		});
	});

	it('카드만 넘기면 가격은 다시 읽지 않고 환율만 한 번 읽는다', async () => {
		const { repo, requests } = stubClient(rows);
		const cards = await listPositionCards(repo);
		const pricesBefore = count(requests, 'price_snapshots');
		const got = await loadDashboardValuation(repo, cards.data);
		expect(count(requests, 'price_snapshots')).toBe(pricesBefore);
		expect(count(requests, 'market_indicators')).toBe(1);
		expect(got.data?.totalKrw).toBe(141000);
	});

	it('환율이 없으면(null) 달러 종목 평가금액은 비고 원화만 합산한다', async () => {
		const { repo } = stubClient({ ...rows, market_indicators: [] });
		const cards = await listPositionCards(repo);
		const got = await loadDashboardValuation(repo, cards.data, { data: null, error: null });
		expect(got.data).toMatchObject({ totalKrw: 1000, usdkrw: null, usdkrwAsOf: null });
		expect(got.data?.positions.find((p) => p.id === 'p2')?.valueKrw).toBeNull();
	});

	it('넘겨받은 환율 조회 오류는 그대로 오류로 돌려준다', async () => {
		const { repo } = stubClient(rows);
		const cards = await listPositionCards(repo);
		const err = new Error('fx boom');
		const got = await loadDashboardValuation(repo, cards.data, { data: null, error: err });
		expect(got).toEqual({ data: null, error: err });
	});
});

describe('목록 조회: count·page와 보강 조회는 같이 보낸다', () => {
	const DELAY = 40;
	const botId = '11111111-1111-4111-8111-111111111111';
	const posId = '22222222-2222-4222-8222-222222222222';

	function delayedClient() {
		const starts: Array<{ table: string; method: string; at: number }> = [];
		const t0 = Date.now();
		const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
			const method = (init?.method ?? 'GET').toUpperCase();
			const table = url.pathname.replace(/^\/rest\/v1\//, '');
			starts.push({ table, method, at: Date.now() - t0 });
			await new Promise((r) => setTimeout(r, DELAY));
			const proposal = {
				id: 'q1',
				display_id: 'P-0001',
				change_type: 'set_qty',
				status: 'pending',
				calc_note: null,
				reason_md: null,
				decision_note: null,
				proposed_by_type: 'bot',
				proposed_by: botId,
				evidence: [],
				attention_started_at: null,
				acknowledged_at: null,
				base_version: 1,
				proposed_values: {},
				applied_values: null,
				current_values: null,
				position_id: posId,
				instrument_id: 'i1',
				created_at: '2026-11-20T00:00:00Z',
				expires_at: '2026-12-20T00:00:00Z',
				held_at: null,
				decided_at: null
			};
			const bodies: Record<string, unknown[]> = {
				position_proposals: [proposal],
				bot_clients: [{ id: botId, name: '시세봇' }],
				positions: [{ id: posId, approval_version: 2 }]
			};
			const body = bodies[table] ?? [];
			return new Response(method === 'HEAD' ? null : JSON.stringify(body), {
				status: 200,
				headers: {
					'content-type': 'application/json',
					'content-range': '0-0/1'
				}
			});
		};
		const sb = createClient('http://stub.local', 'stub-anon-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: { fetch: fetchStub as typeof fetch }
		});
		return { repo: forUser(sb as never, OWNER), starts };
	}

	it('listQueueProposals: 건수와 목록은 요청 하나로, 봇 이름과 버전도 한 번에', async () => {
		const { repo, starts } = delayedClient();
		const { data, error } = await listQueueProposals(repo, page);
		expect(error).toBeNull();
		expect(data.items).toHaveLength(1);
		expect(data.total).toBe(1);
		expect(data.items[0]?.proposer_name).toBe('시세봇');
		const wave1 = starts.filter((s) => s.table === 'position_proposals');
		expect(wave1.map((s) => s.method)).toEqual(['GET']);
		const bot = starts.find((s) => s.table === 'bot_clients');
		const ver = starts.find((s) => s.table === 'positions');
		if (!bot || !ver) throw new Error('보강 조회가 없다');
		expect(Math.abs(bot.at - ver.at)).toBeLessThan(DELAY / 2);
		expect(Math.min(bot.at, ver.at)).toBeGreaterThan(wave1[0].at);
	});
});

describe('홈 속도: 포지션 카드에 종목 이름을 같이 붙인다(종목 이름 전용 요청 없음)', () => {
	const pos = (id: string, ins: string, instruments: unknown) => ({
		id,
		instrument_id: ins,
		status: 'holding',
		currency: 'KRW',
		qty: 1,
		avg_price: 1,
		approval_version: 1,
		trigger_price: null,
		trigger_direction: 'below',
		watch_only: false,
		archived_at: null,
		instruments
	});

	it('positions select에 instruments(id,name,ticker,asset_type) 임베드, 결과 label로 싣는다', async () => {
		const { repo, requests } = stubClient({
			positions: [
				pos('p1', 'i1', { id: 'i1', name: '삼성전자', ticker: '005930', asset_type: 'stock' }),
				// 타입 생성기·목처럼 배열로 와도 첫 행을 쓴다
				pos('p2', 'i2', [{ id: 'i2', name: 'SGOV', ticker: 'SGOV', asset_type: 'etf' }]),
				// 종목을 못 읽으면(null) 이름도 null — 지어내지 않는다
				pos('p3', 'i3', null)
			],
			price_snapshots: []
		});
		const { data, error } = await listPositionCards(repo);
		expect(error).toBeNull();
		expect(data.map((c) => c.label)).toEqual([
			{ id: 'i1', name: '삼성전자', ticker: '005930', asset_type: 'stock' },
			{ id: 'i2', name: 'SGOV', ticker: 'SGOV', asset_type: 'etf' },
			null
		]);
		const p = requests.find((r) => r.table === 'positions');
		expect(p?.params.get('select')).toContain('instruments(id,name,ticker,asset_type)');
		expectOwnerOnly(p!.params);
		expect(requests.filter((r) => r.table === 'instruments')).toHaveLength(0);
	});
});

describe('묶음 5 getBriefingMeta·listBriefingNeighbors', () => {
	it('예전 주소(slug 없음): 그날 일간만 읽고 daily를 먼저 고른다', async () => {
		const { repo, requests } = stubClient({
			reports: [
				{
					id: 'b',
					kind: 'daily_brief',
					slug: 'daily-2026-11-20',
					updated_at: '2026-11-21T00:00:00Z',
					tags: null
				},
				{
					id: 'a',
					kind: 'daily_brief',
					slug: 'daily',
					updated_at: '2026-11-20T00:00:00Z',
					tags: null
				}
			],
			report_sources: []
		});
		const { data } = await getBriefingMeta(repo, '2026-11-20', null);
		expect(data?.id).toBe('a');
		expect(data?.tags).toEqual([]);
		const p = requests[0].params;
		expectOwnerOnly(p);
		expect(p.get('kind')).toBe('in.(daily_brief)');
		expect(p.get('slug')).toBeNull();
		expect(p.get('report_date')).toBe('eq.2026-11-20');
		expect(p.get('select')).not.toContain('body');
		expect(requests[1].table).toBe('report_sources');
		expect(requests[1].params.get('report_id')).toBe('eq.a');
	});
	it('예전 주소: daily가 없으면 그날 가장 최근에 고친 일간', async () => {
		const { repo } = stubClient({
			reports: [
				{ id: 'x', kind: 'daily_brief', slug: 'daily-a', updated_at: '2026-11-20T01:00:00Z' },
				{ id: 'y', kind: 'daily_brief', slug: 'daily-b', updated_at: '2026-11-20T09:00:00Z' }
			]
		});
		expect((await getBriefingMeta(repo, '2026-11-20', null)).data?.id).toBe('y');
	});
	it('[slug] 주소: 일간·주간에서 그 slug만, 없으면 null(404)', async () => {
		const { repo, requests } = stubClient({ reports: [] });
		const { data, error } = await getBriefingMeta(repo, '2026-11-29', 'weekly-2026-w48');
		expect(data).toBeNull();
		expect(error).toBeNull();
		const p = requests[0].params;
		expect(p.get('kind')).toBe('in.(daily_brief,weekly_report)');
		expect(p.get('slug')).toBe('eq.weekly-2026-w48');
		expect(requests).toHaveLength(1);
	});
	it('이웃: 같은 종류만, 앞뒤 두 번 읽고 owner·보관 제외', async () => {
		const { repo, requests } = stubClient({
			reports: [{ kind: 'weekly_report', slug: 'weekly', report_date: '2026-11-22', title: 't' }]
		});
		const { data, error } = await listBriefingNeighbors(repo, 'weekly_report', '2026-11-29');
		expect(error).toBeNull();
		expect(data).toHaveLength(2);
		expect(requests).toHaveLength(2);
		for (const r of requests) {
			expectOwnerOnly(r.params);
			expect(r.params.get('kind')).toBe('eq.weekly_report');
			expect(r.params.get('archived_at')).toBe('is.null');
			expect(r.params.get('select')).toBe('kind,slug,report_date,title');
		}
		const dates = requests.map((r) => r.params.get('report_date')).sort();
		expect(dates).toEqual(['gte.2026-11-29', 'lte.2026-11-29']);
	});
	it('이웃 읽기 실패는 빈 목록 + 오류', async () => {
		const { repo } = stubClient({}, ['reports']);
		const { data, error } = await listBriefingNeighbors(repo, 'daily_brief', '2026-11-29');
		expect(data).toEqual([]);
		expect(error).not.toBeNull();
	});
});
