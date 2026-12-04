import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { isReportDate, isReportSlug } from '$lib/routing/briefings';
import { parseDetailMode } from '$lib/routing/listQuery';
import { forUser, getReBriefMeta } from '$lib/server/repo';
import { readBriefingBody } from '$lib/server/web/briefingBody';
import { requireUser } from '$lib/server/web/requireUser';

/**
 * `/realestate/briefs/[date]/[slug]?mode=` 부동산 브리핑 상세(읽기 전용).
 * - kind=realestate_brief만, 보관 제외. 같은 날 slug가 여러 개일 수 있어(daily·sudogwon-brief 등) slug까지 맞춘다.
 * - 본문은 렌더하지 않는다: 상세 모드에서만 저장된 렌더 캐시를 브리핑 상세와 같은 함수(readBriefingBody)로 읽는다.
 * - 모바일 '뒤로'는 부동산 오늘 브리핑 탭(경로에서 한 칸 떼면 없는 주소가 된다).
 */
export const load: PageServerLoad = async ({ locals, params, url }) => {
	const user = requireUser(locals.user);
	if (!isReportDate(params.date) || !isReportSlug(params.slug)) error(404, 'Not found');
	const repo = forUser(locals.supabase, user.id);
	const { data, error: err } = await getReBriefMeta(repo, params.date, params.slug);
	if (err) error(503, '잠시 후 다시 시도해 주세요.');
	if (!data) error(404, 'Not found');
	const mode = parseDetailMode(url.searchParams);
	return {
		title: '부동산 브리핑',
		backHref: '/realestate?tab=brief',
		mode,
		briefing: data,
		path: `/realestate/briefs/${data.report_date}/${data.slug}`,
		body: mode === 'detail' ? await readBriefingBody(repo, data) : null
	};
};
