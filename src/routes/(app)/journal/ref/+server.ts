import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import { isRefInstrumentId, loadJournalRef } from '$lib/server/web/journalRef';

/**
 * PPMB-49 일지 쓰기 참고 자료(읽기 전용 GET). 종목을 고를 때만 화면이 부른다.
 * 인증은 hooks가 채운 locals(사용자 세션 RLS) — 로그인 없으면 401. 형식 밖 id는 DB를 읽지 않고 404.
 * 오류 원문은 서버 로그에만. 캐시하지 않는다(방금 쓴 일지가 바로 보이게 — 같은 창 안에서는 화면이 기억).
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const user = requireUser(locals.user);
	const id = url.searchParams.get('i');
	if (!isRefInstrumentId(id)) error(404, 'Not found');
	const r = await loadJournalRef({ supabase: locals.supabase, user }, id);
	if (r.status === 'not_found') error(404, 'Not found');
	if (r.status === 'error') error(503, '잠시 후 다시 시도해 주세요.');
	return json(r.ref, { headers: { 'cache-control': 'private, no-store' } });
};
