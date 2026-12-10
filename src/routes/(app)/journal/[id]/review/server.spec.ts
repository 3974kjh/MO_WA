/**
 * B7 /journal/[id]/review: 사용자 세션으로만 읽고 쓴다 · 같은 사이트 Origin만 저장 · 사용자는 '어김'을 고를 수 있다 ·
 * reviewed_at은 서버가 찍는다 · 마이그레이션 전이면 not_ready · DB 원문 미노출 · no-store. repo는 목(운영 DB 없음).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const ID = '11111111-1111-4111-8111-111111111111';
const RAW = { code: '42501', message: 'permission denied for table journal_entries' };

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ tag: 'repo' })),
	getJournalReviewRow: vi.fn<AnyFn>(),
	saveJournalReview: vi.fn<AnyFn>()
}));
vi.mock('$lib/server/repo', () => repo);

import { GET, POST } from './+server';

const ev = (o: {
	id?: string;
	user?: unknown;
	body?: unknown;
	origin?: string | null;
	raw?: string;
}) => {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	if (o.origin !== null) headers.origin = o.origin ?? 'http://x';
	return {
		params: { id: o.id ?? ID },
		locals: { user: o.user === undefined ? { id: 'u1' } : o.user, supabase: { tag: 'session' } },
		url: new URL(`http://x/journal/${o.id ?? ID}/review`),
		request: new Request(`http://x/journal/${o.id ?? ID}/review`, {
			method: 'POST',
			headers,
			body: o.raw ?? JSON.stringify(o.body ?? {})
		})
	};
};
const get = (o: Parameters<typeof ev>[0] = {}) =>
	(GET as unknown as (e: unknown) => Promise<Response>)(ev(o));
const post = (o: Parameters<typeof ev>[0]) =>
	(POST as unknown as (e: unknown) => Promise<Response>)(ev(o));
const row = (o: Record<string, unknown> = {}) => ({
	id: ID,
	review_md: null,
	reviewed_at: null,
	principle_checks: {},
	source_bot_id: null,
	...o
});

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	repo.saveJournalReview.mockImplementation(async (_r, _id, p) => ({
		data: row(p as Record<string, unknown>),
		error: null
	}));
});
afterEach(() => {
	warn.mockRestore();
	vi.clearAllMocks();
});

describe('GET /journal/[id]/review', () => {
	it('로그인 안 했으면 401', async () => {
		await expect(get({ user: null })).rejects.toMatchObject({ status: 401 });
		expect(repo.forUser).not.toHaveBeenCalled();
	});
	it('복기를 읽어 정리해 준다(모르는 조항은 버림, 봇이 쓴 일지면 by_bot)', async () => {
		repo.getJournalReviewRow.mockResolvedValue({
			data: row({
				review_md: '초안',
				principle_checks: { 'TR-12-STOP-LINE': 'kept', 'TR-99': 'broken' },
				source_bot_id: 'b1'
			}),
			error: null
		});
		const r = await get();
		expect(r.status).toBe(200);
		expect(r.headers.get('cache-control')).toBe('private, no-store');
		expect(await r.json()).toEqual({
			ok: true,
			review: {
				id: ID,
				review_md: '초안',
				reviewed_at: null,
				principle_checks: { 'TR-12-STOP-LINE': 'kept' },
				by_bot: true
			}
		});
		expect(repo.forUser).toHaveBeenCalledWith({ tag: 'session' }, 'u1');
	});
	it('마이그레이션 전 not_ready(200) · 없음 404 · 오류 503(원문 없음) · 잘못된 id 400', async () => {
		repo.getJournalReviewRow.mockResolvedValueOnce({ data: null, error: null, missing: true });
		expect(await (await get()).json()).toEqual({ ok: false, reason: 'not_ready' });
		repo.getJournalReviewRow.mockResolvedValueOnce({ data: null, error: null });
		expect((await get()).status).toBe(404);
		repo.getJournalReviewRow.mockResolvedValueOnce({ data: null, error: RAW });
		const e = await get();
		expect(e.status).toBe(503);
		expect(JSON.stringify(await e.json())).not.toContain('permission');
		expect(JSON.stringify(warn.mock.calls)).not.toContain('permission');
		expect((await get({ id: 'nope' })).status).toBe(400);
	});
});

describe('POST /journal/[id]/review', () => {
	it('다른 사이트·Origin 없음은 403(쓰기 없음)', async () => {
		for (const origin of ['http://evil', null]) {
			const r = await post({ origin, body: { review_md: 'x' } });
			expect(r.status).toBe(403);
		}
		expect(repo.saveJournalReview).not.toHaveBeenCalled();
	});
	it("사용자 저장 = 확정: '어김' 허용, reviewed_at은 서버 시각, 글은 다듬는다", async () => {
		const r = await post({
			body: {
				review_md: '  손절을 미뤘다  ',
				principle_checks: { 'TR-12-STOP-LINE': 'broken', 'TR-08-PLAN-FIELDS': 'kept' },
				reviewed_at: '1999-01-01T00:00:00Z',
				memo_md: '건드리면 안 됨'
			}
		});
		expect(r.status).toBe(200);
		const [, id, patch] = repo.saveJournalReview.mock.calls[0] as [
			unknown,
			string,
			Record<string, unknown>
		];
		expect(id).toBe(ID);
		expect(Object.keys(patch).sort()).toEqual(['principle_checks', 'review_md', 'reviewed_at']);
		expect(patch.review_md).toBe('손절을 미뤘다');
		expect(patch.principle_checks).toEqual({
			'TR-08-PLAN-FIELDS': 'kept',
			'TR-12-STOP-LINE': 'broken'
		});
		expect(patch.reviewed_at).not.toBe('1999-01-01T00:00:00Z');
		expect(Math.abs(Date.parse(String(patch.reviewed_at)) - Date.now())).toBeLessThan(5000);
	});
	it('모두 비우면 reviewed_at null(복기 없음으로 되돌림)', async () => {
		await post({ body: { review_md: '   ', principle_checks: {} } });
		const patch = (repo.saveJournalReview.mock.calls[0] as unknown[])[2] as Record<string, unknown>;
		expect(patch).toEqual({ review_md: null, principle_checks: {}, reviewed_at: null });
	});
	it('모르는 조항·값·긴 글·깨진 JSON·큰 본문은 400/413(쓰기 없음)', async () => {
		const bad = [
			{ principle_checks: { 'TR-99-NOPE': 'kept' } },
			{ principle_checks: { 'TR-12-STOP-LINE': 'maybe' } },
			{ principle_checks: ['TR-12-STOP-LINE'] },
			{ review_md: 'x'.repeat(4001) },
			{ review_md: 5 }
		];
		for (const body of bad) {
			const r = await post({ body });
			expect(r.status, JSON.stringify(body).slice(0, 60)).toBe(400);
			const j = (await r.json()) as { issues: { rule: string }[] };
			expect(j.issues.length).toBeGreaterThan(0);
		}
		expect((await post({ raw: '{bad' })).status).toBe(400);
		expect((await post({ raw: JSON.stringify({ review_md: 'x'.repeat(20000) }) })).status).toBe(
			413
		);
		expect(repo.saveJournalReview).not.toHaveBeenCalled();
	});
	it('마이그레이션 전 503 not_ready · 없음 404 · 오류 503(원문 없음)', async () => {
		repo.saveJournalReview.mockResolvedValueOnce({ data: null, error: null, missing: true });
		const a = await post({ body: { review_md: 'x' } });
		expect([a.status, ((await a.json()) as { reason: string }).reason]).toEqual([503, 'not_ready']);
		repo.saveJournalReview.mockResolvedValueOnce({ data: null, error: null });
		expect((await post({ body: { review_md: 'x' } })).status).toBe(404);
		repo.saveJournalReview.mockResolvedValueOnce({ data: null, error: RAW });
		const c = await post({ body: { review_md: 'x' } });
		expect(c.status).toBe(503);
		expect(JSON.stringify(await c.json())).not.toContain('permission');
	});
});
