import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forUser, getComplexRationale } from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'cache-control': 'private, no-store' } as const;

/**
 * re-rationale 단지 한 곳의 점수 근거(읽기 전용 GET). 시트를 열었을 때만 부르고(목록에는 싣지 않는다) 사용자 세션 RLS + owner 조건으로
 * 단지 1행 + 최근 점수 스냅샷 2행(+ 리포트 존재 확인)을 읽는다. 내 단지가 아니거나 보관된 단지·모양이 틀린 id는 404.
 * rationale 칸이 아직 없으면(마이그레이션 전) 200 + pending:true. 오류 원문은 서버 로그에만 남기고 응답에는 일반 문구만 싣는다.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const user = locals.user;
	if (!user?.id) return json({ message: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	if (!UUID_RE.test(params.id))
		return json({ message: 'Not found' }, { status: 404, headers: NO_STORE });
	const res = await getComplexRationale(forUser(locals.supabase, user.id), params.id);
	const msg = publicListError('realestate.complex.rationale', res.error, INFO_LOAD_ERROR);
	if (msg) return json({ error: msg }, { status: 500, headers: NO_STORE });
	if (!res.data) return json({ message: 'Not found' }, { status: 404, headers: NO_STORE });
	return json(res.data, { headers: NO_STORE });
};
