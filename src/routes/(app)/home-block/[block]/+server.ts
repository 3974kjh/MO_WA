import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forUser } from '$lib/server/repo';
import { requireUser } from '$lib/server/web/requireUser';
import { isHomeBlockName, loadHomeBlock } from '$lib/server/web/homeBlocks';

/**
 * 홈 카드 하나만 다시 읽기([다시 시도]). 읽기 전용 GET — 홈 load 전체를 다시 돌리지 않는다.
 * 인증은 hooks가 채운 locals(사용자 세션 RLS 클라이언트) 그대로. 오류 원문은 서버 로그에만,
 * 응답에는 홈 load와 같은 블록 모양(실패면 그 카드의 오류 상태)만 싣는다.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const user = requireUser(locals.user);
	if (!isHomeBlockName(params.block)) error(404, 'Not found');
	const block = await loadHomeBlock(forUser(locals.supabase, user.id), params.block);
	return json(block, { headers: { 'cache-control': 'private, no-store' } });
};
