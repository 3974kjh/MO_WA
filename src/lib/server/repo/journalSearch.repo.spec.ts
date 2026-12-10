/**
 * B11 일지 검색이 복기 본문(review_md)도 본다. DB 변경 없음: 기존 or()에 부분 일치 하나를 더한다.
 * 복기 칸이 아직 없는 DB(마이그레이션 전)면 복기 검색만 빼고 한 번 다시 묻는다(화면 오류 없음).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { listJournalKinds } from './journalWeb.repo';
import { listJournalPage } from './webLoads.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; or: string | null; owner: string | null };
type Ans = { status: number; body: unknown };

function stub(answer: (or: string | null, method: string) => Ans) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const or = url.searchParams.get('or');
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			or,
			owner: url.searchParams.get('owner_id')
		});
		const a = answer(or, (init?.method ?? 'GET').toUpperCase());
		return new Response(JSON.stringify(a.body), {
			status: a.status,
			headers: { 'content-type': 'application/json', 'content-range': '0-0/1' }
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}
const MISSING = {
	status: 400,
	body: { code: '42703', message: 'column journal_entries.review_md does not exist' }
};
const ok = (body: unknown = []) => ({ status: 200, body });
const PAGE = { page: 1, pageSize: 30, offset: 0, limit: 30 };

describe('B11 일지 검색 — 복기 본문', () => {
	it('검색어가 있으면 목록 요청 하나에 review_md 부분 일치가 붙는다(owner 그대로)', async () => {
		const { repo, requests } = stub(() => ok([{ id: 'a' }]));
		const r = await listJournalPage(repo, PAGE, { q: '손절' });
		expect(r.error).toBeNull();
		expect(requests).toHaveLength(1);
		expect(requests[0]!.or).toContain('review_md.ilike."%손절%"');
		expect(requests[0]!.owner).toBe(`eq.${OWNER}`);
	});

	it('복기 칸이 없는 DB면 review_md만 빼고 한 번 다시 묻는다(목록·칩 건수 모두)', async () => {
		const ans = (or: string | null) => (or?.includes('review_md') ? MISSING : ok([{ id: 'a' }]));
		const p = stub(ans);
		const page = await listJournalPage(p.repo, PAGE, { q: '손절' });
		expect(page.error).toBeNull();
		expect(page.data.items).toHaveLength(1);
		expect(p.requests.map((r) => r.or?.includes('review_md'))).toEqual([true, false]);
		expect(p.requests[1]!.or).toContain('memo_md.ilike."%손절%"');

		const k = stub((or) => (or?.includes('review_md') ? MISSING : ok([{ kind: 'buy' }])));
		const kinds = await listJournalKinds(k.repo, { q: '손절' });
		expect(kinds).toEqual({ data: ['buy'], error: null, truncated: false });
		expect(k.requests.map((r) => r.or?.includes('review_md'))).toEqual([true, false]);
	});

	it('다른 DB 오류는 다시 묻지 않고 그대로 오류, 검색어가 없으면 or()도 재시도도 없다', async () => {
		const boom = stub(() => ({ status: 500, body: { code: 'XX000', message: 'boom' } }));
		const r = await listJournalPage(boom.repo, PAGE, { q: '손절' });
		expect(r.error).not.toBeNull();
		expect(boom.requests).toHaveLength(1);

		// B11 Nit-5: 칩 건수용 종류 목록도 다른 오류(500)에서는 다시 묻지 않는다
		const boomKinds = stub(() => ({ status: 500, body: { code: 'XX000', message: 'boom' } }));
		const kr = await listJournalKinds(boomKinds.repo, { q: '손절' });
		expect(kr.error).not.toBeNull();
		expect(kr.data).toEqual([]);
		expect(boomKinds.requests).toHaveLength(1);

		const none = stub(() => ok());
		await listJournalPage(none.repo, PAGE, {});
		await listJournalKinds(none.repo, {});
		expect(none.requests.map((x) => x.or)).toEqual([null, null]);
	});

	it('B11 Nit-6: 다시 묻는 중 쪽 범위가 넘쳐(416) 건수를 따로 셀 때도 그 건수 요청에 review_md가 없다', async () => {
		const p = stub((or, method) => {
			if (or?.includes('review_md')) return MISSING;
			if (method === 'GET')
				return {
					status: 416,
					body: { code: 'PGRST103', message: 'Requested range not satisfiable' }
				};
			return ok();
		});
		const r = await listJournalPage(
			p.repo,
			{ page: 9, pageSize: 30, offset: 240, limit: 30 },
			{ q: '손절' }
		);
		expect(r.error).toBeNull();
		expect(p.requests.map((x) => `${x.method}:${x.or?.includes('review_md')}`)).toEqual([
			'GET:true', // 처음: 복기 칸 없음 오류
			'GET:false', // 다시(복기 검색 뺌): 쪽 범위 초과
			'HEAD:false' // 건수 따로: 복기 검색 없이
		]);
		expect(p.requests[2]!.or).toContain('memo_md.ilike."%손절%"');
	});
});
