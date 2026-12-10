/** B7 복기 repo의 실제 PostgREST 요청 모양(네트워크 없음): owner 필터 · 세 칸만 쓰기 · 칸 없음 감지. */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import { updateJournalEntry } from './journal.repo';
import {
	getJournalReviewRow,
	isReviewSchemaMissing,
	listConfirmedPrincipleChecks,
	listPrincipleCheckRows,
	PRINCIPLE_STATS_CAP,
	saveJournalReview
} from './journalReview.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const ID = '11111111-1111-4111-8111-111111111111';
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
const MISSING = {
	status: 400,
	body: { code: '42703', message: 'column journal_entries.review_md does not exist' }
};

describe('B7 journalReview.repo', () => {
	it('칸 없음 감지: 42703·PGRST204·메시지, 그 밖은 아님', () => {
		expect(isReviewSchemaMissing({ code: '42703' })).toBe(true);
		expect(isReviewSchemaMissing({ code: 'PGRST204' })).toBe(true);
		expect(
			isReviewSchemaMissing({
				code: 'X',
				message: "Could not find the 'principle_checks' column in the schema cache"
			})
		).toBe(true);
		expect(isReviewSchemaMissing({ code: '42501', message: 'permission denied' })).toBe(false);
		expect(isReviewSchemaMissing(null)).toBe(false);
	});
	it('읽기: 내 행·보관 안 됨·복기 칸만', async () => {
		const { repo, requests } = stub({ status: 200, body: { id: ID, review_md: 'a' } });
		const r = await getJournalReviewRow(repo, ID);
		expect(r.data).toMatchObject({ id: ID });
		const q = requests[0];
		expect(q.method).toBe('GET');
		expect(q.params.get('owner_id')).toBe(`eq.${OWNER}`);
		expect(q.params.get('archived_at')).toBe('is.null');
		expect(q.params.get('select')?.replace(/\s/g, '')).toBe(
			'id,review_md,reviewed_at,principle_checks,source_bot_id'
		);
	});
	it('저장: PATCH 본문은 세 칸뿐, 내 행·보관 안 됨', async () => {
		const { repo, requests } = stub({ status: 200, body: { id: ID } });
		await saveJournalReview(repo, ID, {
			review_md: 'a',
			principle_checks: { 'TR-12-STOP-LINE': 'broken' },
			reviewed_at: '2026-12-10T00:00:00.000Z'
		});
		const q = requests[0];
		expect(q.method).toBe('PATCH');
		expect(Object.keys(JSON.parse(q.body!)).sort()).toEqual([
			'principle_checks',
			'review_md',
			'reviewed_at'
		]);
		expect(q.params.get('owner_id')).toBe(`eq.${OWNER}`);
		expect(q.params.get('id')).toBe(`eq.${ID}`);
		expect(q.params.get('archived_at')).toBe('is.null');
	});
	it('집계: 확정만·since 이후·id 순·상한+1로 잘림 감지', async () => {
		const rows = Array.from({ length: PRINCIPLE_STATS_CAP + 1 }, () => ({ principle_checks: {} }));
		const { repo, requests } = stub({ status: 200, body: rows });
		const r = await listConfirmedPrincipleChecks(repo, '2026-09-11');
		expect(r.truncated).toBe(true);
		expect(r.data).toHaveLength(PRINCIPLE_STATS_CAP);
		const q = requests[0];
		expect(q.params.get('reviewed_at')).toBe('not.is.null');
		expect(q.params.get('entry_date')).toBe('gte.2026-09-11');
		expect(q.params.get('order')).toBe('entry_date.desc,id.asc');
		expect(q.params.get('limit')).toBe(String(PRINCIPLE_STATS_CAP + 1));
		expect(q.params.get('owner_id')).toBe(`eq.${OWNER}`);
	});
	it('B11 Nit-4: 상한 경계 — 정확히 900건이면 잘림 아님(전부 반환), 901건째가 오면 잘림(900건만)', async () => {
		const mk = (n: number) =>
			Array.from({ length: n }, (_, i) => ({
				entry_date: '2026-12-01',
				reviewed_at: '2026-12-01T00:00:00Z',
				principle_checks: { i }
			}));
		for (const fn of [
			(repo: Parameters<typeof listPrincipleCheckRows>[0]) =>
				listConfirmedPrincipleChecks(repo, '2026-09-11'),
			(repo: Parameters<typeof listPrincipleCheckRows>[0]) => listPrincipleCheckRows(repo)
		]) {
			const exact = await fn(stub({ status: 200, body: mk(PRINCIPLE_STATS_CAP) }).repo);
			expect(exact.truncated).toBe(false);
			expect(exact.data).toHaveLength(PRINCIPLE_STATS_CAP);
			const over = await fn(stub({ status: 200, body: mk(PRINCIPLE_STATS_CAP + 1) }).repo);
			expect(over.truncated).toBe(true);
			expect(over.data).toHaveLength(PRINCIPLE_STATS_CAP);
			const short = await fn(stub({ status: 200, body: mk(PRINCIPLE_STATS_CAP - 1) }).repo);
			expect(short.truncated).toBe(false);
		}
	});
	it('마이그레이션 전이면 세 함수 모두 missing(오류 아님)', async () => {
		const { repo } = stub(MISSING);
		expect((await getJournalReviewRow(repo, ID)).missing).toBe(true);
		expect(
			(
				await saveJournalReview(repo, ID, {
					review_md: null,
					principle_checks: {},
					reviewed_at: null
				})
			).missing
		).toBe(true);
		const l = await listConfirmedPrincipleChecks(repo, '2026-09-11');
		expect([l.missing, l.error]).toEqual([true, null]);
	});

	it('R1 M-1: 봇 복기 쓰기(unconfirmedOnly)는 같은 문장에 reviewed_at is null을 건다, 0행이면 data null(오류 아님)', async () => {
		const { repo, requests } = stub({ status: 200, body: null });
		const r = await updateJournalEntry(repo, ID, { review_md: '초안' } as never, {
			unconfirmedOnly: true
		});
		expect(r.error).toBeNull();
		expect(r.data).toBeNull();
		const q = requests[0];
		expect(q.method).toBe('PATCH');
		expect(q.params.get('reviewed_at')).toBe('is.null');
		expect(q.params.get('id')).toBe(`eq.${ID}`);
		expect(q.params.get('owner_id')).toBe(`eq.${OWNER}`);
	});
	it('R1 M-1: 복기를 건드리지 않는 수정에는 reviewed_at 조건이 없다(마이그레이션 전에도 그대로 동작)', async () => {
		const { repo, requests } = stub({ status: 200, body: { id: ID } });
		await updateJournalEntry(repo, ID, { title: 't' } as never);
		expect(requests[0].params.has('reviewed_at')).toBe(false);
	});
});
