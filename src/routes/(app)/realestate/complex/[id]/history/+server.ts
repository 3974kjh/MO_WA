import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { buildHistory } from '$lib/realestate/history';
import { forUser, getComplexHistory } from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'cache-control': 'private, no-store' } as const;

/**
 * B3-7 단지 한 곳의 일별 시세 이력(읽기 전용 GET). 단지를 열었을 때만 부르고(목록에는 싣지 않는다) 사용자 세션 RLS +
 * owner 조건으로 읽는다. 내 단지가 아니거나 보관된 단지·모양이 틀린 id는 404, 기록이 없으면 빈 이력(200).
 * 오류 원문은 서버 로그에만 남기고 응답에는 일반 문구만 싣는다.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const user = requireUser(locals.user);
	if (!UUID_RE.test(params.id)) error(404, 'Not found');
	const res = await getComplexHistory(forUser(locals.supabase, user.id), params.id);
	const msg = publicListError('realestate.complex.history', res.error, INFO_LOAD_ERROR);
	if (msg) return json({ error: msg }, { status: 500, headers: NO_STORE });
	if (!res.data) error(404, 'Not found');
	const model = buildHistory(res.data.rows, res.data.capped);
	return json({ id: params.id, ...model }, { headers: NO_STORE });
};
