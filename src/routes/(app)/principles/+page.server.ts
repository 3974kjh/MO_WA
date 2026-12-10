import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { isReportDate } from '$lib/routing/briefings';
import { forUser, getPrincipleBodies, listPrincipleVersions } from '$lib/server/repo';
import { loadPrincipleStats } from '$lib/server/principles/stats';
import {
	EMPTY_PRINCIPLES,
	REDIRECT_TO_CURRENT,
	buildPrinciplesView
} from '$lib/server/principles/view';
import { readBriefingBody } from '$lib/server/web/briefingBody';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';

/**
 * IP-1 `/principles?v=YYYY-MM-DD` 투자 원칙(읽기 전용, handoff §27 v1.7.11). DB 쓰기 0, 수정 액션 없음.
 * - 현행 = 가장 최근 published(report_date) 원칙. `?v=`는 지난 판(형식 밖·없는 날짜면 현행으로 303).
 * - 한 번의 응답에 선택 판 본문(저장 렌더 캐시, readBriefingBody — 렌더 0회) + 판 목록(메타만).
 * - 원문(body_md)은 현행·선택·직전·부록 후보(최대 5)만 한 번에 읽는다(getPrincipleBodies, review Info-1).
 * - 본문은 최상위 `## ` 경계로 절 조각(sec-n)으로 나눔(shape.ts, 새 태그 없음). 원문(body_md)은 계산에만 쓰고 싣지 않음.
 * - 지난 판: 현행과 다른 절 '바뀜'(공백 정규화 문자열 비교). 현행: 직전 판 대비 바뀐 절(머리 카드 링크).
 * - Q-P1: 투자 성향 분석이 현행에 없으면 그 절이 있는 가장 최근 판에서 잘라 부록으로(PROFILE_APPENDIX_ON_CURRENT).
 */
const HOME = '/principles';
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const v = url.searchParams.get('v');
	if (v !== null && !isReportDate(v)) redirect(303, HOME);
	const repo = forUser(locals.supabase, user.id);

	// 집계는 판 목록과 함께 읽는다(직렬로 기다리지 않음). 현행 화면에서만 싣는다.
	const statsP = v === null ? loadPrincipleStats(repo) : Promise.resolve(null);
	const { data, error: err } = await listPrincipleVersions(repo);
	if (err) {
		return {
			...EMPTY_PRINCIPLES,
			title: '투자 원칙',
			state: 'error' as const,
			error: publicListError('principles.versions', err, INFO_LOAD_ERROR)
		};
	}
	const view = await buildPrinciplesView(
		data,
		v,
		(row) => readBriefingBody(repo, row),
		async (ids) => {
			const { data: rows, error } = await getPrincipleBodies(repo, ids);
			if (error) throw error;
			return new Map(rows.map((r) => [r.id, r.body_md ?? '']));
		}
	);
	if (view === REDIRECT_TO_CURRENT) redirect(303, HOME);
	return { ...view, title: '투자 원칙', principleStats: await statsP };
};
