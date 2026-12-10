import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import { forUser, getJournalReviewRow, saveJournalReview } from '$lib/server/repo';
import { isJournalId } from '$lib/server/web/journalPage';
import {
	checkPrincipleChecks,
	checkReviewMd,
	toJournalReview,
	type ReviewIssue
} from '$lib/journal/review';

/**
 * B7 매매 복기·원칙 체크(일지 한 건). 로그인 사용자 세션(RLS, owner 정책)으로만 읽고 쓴다.
 * - GET: 복기 읽기. 칸이 아직 없으면(마이그레이션 전) `{ ok:false, reason:'not_ready' }` — 화면은 '준비 중'.
 * - POST: 사용자 저장 = 확정. reviewed_at은 서버가 찍는다(내용이 모두 비면 null). 'broken'(어김)은 여기(사용자)에서만 된다.
 *   JSON 본문이라 SvelteKit 폼 CSRF 검사가 안 걸리므로 Origin을 직접 확인한다(같은 사이트만).
 * - 다른 칸(매매·메모)과 보유 기록은 건드리지 않는다. 응답·로그에 DB 원문을 싣지 않는다. 캐시 안 함.
 */
const NO_STORE = { 'cache-control': 'private, no-store' };
/** 4,000자(한글 3바이트) + 체크 7개 + 여유 */
const MAX_BODY = 16_384;

const reply = (body: Record<string, unknown>, status = 200) =>
	json(body, { status, headers: NO_STORE });

const logErr = (op: string, e: unknown) =>
	console.warn(
		JSON.stringify({ evt: 'journal_review_err', op, code: (e as { code?: string }).code ?? null })
	);

export const GET: RequestHandler = async ({ locals, params }) => {
	const user = requireUser(locals.user);
	if (!isJournalId(params.id)) return reply({ ok: false, reason: 'invalid' }, 400);
	const r = await getJournalReviewRow(forUser(locals.supabase, user.id), params.id);
	if (r.missing) return reply({ ok: false, reason: 'not_ready' });
	if (r.error) {
		logErr('get', r.error);
		return reply({ ok: false, reason: 'error' }, 503);
	}
	if (!r.data) return reply({ ok: false, reason: 'not_found' }, 404);
	return reply({ ok: true, review: toJournalReview(r.data) });
};

export const POST: RequestHandler = async ({ request, locals, params, url }) => {
	const user = requireUser(locals.user);
	const origin = request.headers.get('origin');
	if (origin === null || origin !== url.origin)
		return reply({ ok: false, reason: 'forbidden' }, 403);
	if (!isJournalId(params.id)) return reply({ ok: false, reason: 'invalid' }, 400);
	if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY)
		return reply({ ok: false, reason: 'too_large' }, 413);
	const text = await request.text();
	if (text.length > MAX_BODY) return reply({ ok: false, reason: 'too_large' }, 413);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return reply({ ok: false, reason: 'bad_json' }, 400);
	}
	const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
	const md = checkReviewMd(b.review_md ?? null);
	const pc = checkPrincipleChecks(b.principle_checks ?? {}, 'user');
	const issues: ReviewIssue[] = [...(md.ok ? [] : md.issues), ...(pc.ok ? [] : pc.issues)];
	if (!md.ok || !pc.ok) return reply({ ok: false, reason: 'invalid', issues }, 400);
	const empty = md.value === null && Object.keys(pc.value).length === 0;
	const repo = forUser(locals.supabase, user.id);
	const w = await saveJournalReview(repo, params.id, {
		review_md: md.value,
		principle_checks: pc.value,
		reviewed_at: empty ? null : new Date().toISOString()
	});
	if (w.missing) return reply({ ok: false, reason: 'not_ready' }, 503);
	if (w.error) {
		logErr('save', w.error);
		return reply({ ok: false, reason: 'error' }, 503);
	}
	if (!w.data) return reply({ ok: false, reason: 'not_found' }, 404);
	return reply({ ok: true, review: toJournalReview(w.data) });
};
