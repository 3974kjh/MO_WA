import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forUser, listReturnSeries } from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { SERIES_KEY_RE } from '$lib/goal/returnSeries';
import { kstDateOf } from '$lib/goal/math';
import { toGoalSeries } from '$lib/server/goal/goalSeries';

const NO_STORE = { 'cache-control': 'private, no-store' } as const;

/**
 * G8 L-3: /goal에서 보유 종목을 고를 때만 그 종목의 과거 시계열 하나를 받는다(페이지 HTML에는 싣지 않는다).
 * 사용자 세션 RLS + owner 조건, 읽기 전용. 표가 없으면(마이그레이션 전) 404 → 화면은 지수로 대체.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const user = locals.user;
	if (!user?.id) return json({ message: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	const key = params.key;
	if (!SERIES_KEY_RE.test(key))
		return json({ message: 'Not found' }, { status: 404, headers: NO_STORE });
	const res = await listReturnSeries(forUser(locals.supabase, user.id), { keys: [key], limit: 1 });
	if (res.missing) return json({ message: 'Not found' }, { status: 404, headers: NO_STORE });
	const msg = publicListError('goal.series', res.error, INFO_LOAD_ERROR);
	if (msg) return json({ error: msg }, { status: 500, headers: NO_STORE });
	const row = res.data[0];
	if (!row) return json({ message: 'Not found' }, { status: 404, headers: NO_STORE });
	return json({ series: toGoalSeries(row, kstDateOf(new Date())) }, { headers: NO_STORE });
};
