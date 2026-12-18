/**
 * re-deal-type 저장소: 마이그레이션 전(deal_type 칸 없음)·후(있음) 요청 모양을 실제 supabase-js 요청으로 확인(네트워크 없음).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { listReComplexesForMap } from './realestate.repo';
import {
	countReSeen,
	findExistingRe,
	probeDealTypeColumn,
	recordReSyncRun,
	upsertReRows
} from './realestateSync.repo';
import { getReJeonseCriteria } from './reJeonseCriteria.repo';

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
		return new Response(r.status === 204 ? null : JSON.stringify(r.body), {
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
const ok = (body: unknown): Reply => ({ status: 200, body });
const NO_DEAL = {
	status: 400,
	body: { code: '42703', message: 'column re_complexes.deal_type does not exist' }
};
const NO_TARGET = {
	status: 400,
	body: {
		code: '42P10',
		message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
	}
};
const sel = (r: Req) => r.params.get('select') ?? '';

describe('probeDealTypeColumn', () => {
	it('칸이 없으면 present=false, 있으면 true', async () => {
		const a = stub(() => NO_DEAL);
		expect(await probeDealTypeColumn(a.repo)).toEqual({ present: false, error: null });
		const b = stub(() => ok([{ deal_type: 'sale' }]));
		expect(await probeDealTypeColumn(b.repo)).toEqual({ present: true, error: null });
	});
});

describe('화면 읽기 listReComplexesForMap', () => {
	it('마이그레이션 전: deal_type 요청이 실패하면 예전 열로 다시 읽고 전부 매매', async () => {
		const { repo, requests } = stub((r) =>
			sel(r).includes('deal_type') ? NO_DEAL : ok([{ id: 'c1', name: 'A' }])
		);
		const res = await listReComplexesForMap(repo);
		expect(res.error).toBeNull();
		expect(requests).toHaveLength(2);
		expect(res.data[0].deal_type).toBe('sale');
	});
	it('마이그레이션 후: 매매·전세 행을 deal_type 과 함께 읽는다', async () => {
		const { repo } = stub(() =>
			ok([
				{ id: 'c1', name: 'A', deal_type: 'sale' },
				{ id: 'c2', name: 'A', deal_type: 'jeonse' }
			])
		);
		const res = await listReComplexesForMap(repo);
		expect(res.data.map((r) => r.deal_type)).toEqual(['sale', 'jeonse']);
	});
});

describe('findExistingRe', () => {
	it('칸이 있으면 요청한 거래유형 행만 돌려준다(매매·전세 공존)', async () => {
		const { repo, requests } = stub(() =>
			ok([
				{ id: 's', external_source: 'zigbang', external_id: '1', deal_type: 'sale' },
				{ id: 'j', external_source: 'zigbang', external_id: '1', deal_type: 'jeonse' }
			])
		);
		const res = await findExistingRe(repo, 'complexes', ['1'], 'jeonse', true);
		expect(sel(requests[0])).toContain('deal_type');
		expect(res.rows.map((r) => r.id)).toEqual(['j']);
	});
	it('칸이 없으면 deal_type 을 읽지 않는다(예전 요청 그대로)', async () => {
		const { repo, requests } = stub(() => ok([]));
		await findExistingRe(repo, 'complexes', ['1']);
		expect(sel(requests[0])).not.toContain('deal_type');
	});
	// 리뷰 L1: 확인 뒤 칸이 사라진 경우(롤백) 예전 열로 다시 읽는 폴백은 매매에만
	it('롤백 경합: 매매는 예전 열로 다시 읽어 기존 행을 돌려준다', async () => {
		const { repo, requests } = stub((r) =>
			sel(r).includes('deal_type')
				? NO_DEAL
				: ok([{ id: 's', external_source: 'zigbang', external_id: '1' }])
		);
		const res = await findExistingRe(repo, 'complexes', ['1'], 'sale', true);
		expect(requests).toHaveLength(2);
		expect(res.missing).toBe(false);
		expect(res.rows.map((r) => r.id)).toEqual(['s']);
	});
	it('롤백 경합: 전세는 다시 읽지 않고 missing(매매 기존 행을 돌려주지 않음)', async () => {
		const { repo, requests } = stub((r) =>
			sel(r).includes('deal_type')
				? NO_DEAL
				: ok([{ id: 's', external_source: 'zigbang', external_id: '1' }])
		);
		const res = await findExistingRe(repo, 'complexes', ['1'], 'jeonse', true);
		expect(requests).toHaveLength(1);
		expect(res).toEqual({ rows: [], missing: true, error: null });
	});
});

describe('upsertReRows 충돌 키', () => {
	const row = { external_source: 'zigbang', external_id: '1', name: 'A', sido: '서울특별시' };
	it('마이그레이션 전(기본): 예전 키, deal_type 안 보냄', async () => {
		const { repo, requests } = stub(() => ok([{ id: 'x' }]));
		const res = await upsertReRows(repo, 'complexes', [row]);
		expect(res.error).toBeNull();
		expect(requests[0].params.get('on_conflict')).toBe('owner_id,external_source,external_id');
		expect(requests[0].body).not.toContain('deal_type');
	});
	it('마이그레이션 후: 새 키 + deal_type', async () => {
		const { repo, requests } = stub(() => ok([{ id: 'x' }]));
		await upsertReRows(repo, 'complexes', [row], { deal: 'jeonse', dealColumn: true });
		expect(requests[0].params.get('on_conflict')).toBe(
			'owner_id,external_source,external_id,deal_type'
		);
		expect(JSON.parse(requests[0].body ?? '[]')[0].deal_type).toBe('jeonse');
	});
	it('확인 뒤 마이그레이션이 끼어 옛 키가 사라지면(42P10) 매매는 새 키로 한 번 더', async () => {
		const { repo, requests } = stub((_r, n) => (n === 1 ? NO_TARGET : ok([{ id: 'x' }])));
		const res = await upsertReRows(repo, 'complexes', [row], { deal: 'sale', dealColumn: false });
		expect(res.error).toBeNull();
		expect(requests).toHaveLength(2);
		expect(requests[1].params.get('on_conflict')).toBe(
			'owner_id,external_source,external_id,deal_type'
		);
	});
	it('확인 뒤 롤백이 끼어 새 키가 사라지면(42P10) 매매는 옛 키로 한 번 더', async () => {
		const { repo, requests } = stub((_r, n) => (n === 1 ? NO_TARGET : ok([{ id: 'x' }])));
		const res = await upsertReRows(repo, 'complexes', [row], { deal: 'sale', dealColumn: true });
		expect(res.error).toBeNull();
		expect(requests[1].params.get('on_conflict')).toBe('owner_id,external_source,external_id');
		expect(requests[1].body).not.toContain('deal_type');
	});
	it('청약 upsert 는 그대로', async () => {
		const { repo, requests } = stub(() => ok([{ id: 'x' }]));
		await upsertReRows(repo, 'subscriptions', [{ external_id: 'S', name: 'n' }]);
		expect(requests[0].params.get('on_conflict')).toBe('owner_id,external_id');
	});
});

describe('countReSeen · recordReSyncRun', () => {
	it('칸이 있으면 거래유형별로 센다', async () => {
		const { repo } = stub(() =>
			ok([
				{ id: 'a', last_seen_date: '2026-12-18', deal_type: 'sale' },
				{ id: 'b', last_seen_date: '2026-12-17', deal_type: 'sale' },
				{ id: 'c', last_seen_date: '2026-12-18', deal_type: 'jeonse' }
			])
		);
		const s = await countReSeen(repo, 'complexes', '2026-12-18', {
			deal: 'sale',
			dealColumn: true
		});
		expect(s.data).toEqual({ active: 2, seen: 1, gone: 1 });
		const j = await countReSeen(repo, 'complexes', '2026-12-18', {
			deal: 'jeonse',
			dealColumn: true
		});
		expect(j.data).toEqual({ active: 1, seen: 1, gone: 0 });
	});
	it('전세 완료 기록은 category=complexes_jeonse', async () => {
		const { repo, requests } = stub(() => ({ status: 201, body: null }));
		await recordReSyncRun(repo, 'complexes_jeonse', '2026-12-18', 3);
		expect(requests[0].body).toContain('complexes_jeonse');
	});
});

describe('전세 기준 re_jeonse_criteria', () => {
	it('저장된 값이 없으면 null(기본값 사용), 키가 re_jeonse_criteria', async () => {
		const { repo, requests } = stub(() => ok(null));
		const res = await getReJeonseCriteria(repo);
		expect(res.data).toBeNull();
		expect(requests[0].params.get('key')).toBe('eq.re_jeonse_criteria');
	});
	it('저장된 값을 읽는다', async () => {
		const { repo } = stub(() =>
			ok({
				value: {
					version: 1,
					max_deposit_man: 35000,
					regions: [{ sido: '서울특별시', sigungu: [] }],
					updated_by: 'web'
				}
			})
		);
		const res = await getReJeonseCriteria(repo);
		expect(res.data?.max_deposit_man).toBe(35000);
		expect(res.data?.min_households).toBeNull();
	});
});
