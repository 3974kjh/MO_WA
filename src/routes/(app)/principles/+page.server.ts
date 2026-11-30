import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { pickPrincipleVersion } from '$lib/principles/versions';
import { isReportDate } from '$lib/routing/briefings';
import { forUser, listPrincipleVersions } from '$lib/server/repo';
import { readBriefingBody } from '$lib/server/web/briefingBody';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';

/**
 * IP-1 `/principles?v=YYYY-MM-DD` 투자 원칙(읽기 전용, 수정 UI 없음).
 * - 현행 = 가장 최근 published(report_date) 원칙. `?v=`가 있으면 그 개정본을 보인다(없는 날짜 404, 형식 밖 404).
 * - 본문은 렌더하지 않는다: 리포트 상세와 같은 저장 렌더 캐시 경로(readBriefingBody, READ_RERENDER=false).
 *   캐시가 없으면 평문 대체, 읽기 실패면 null(준비 중 문구).
 * - 개정은 principle_proposals 승인으로만(R-PERM-15) → 확인 대기 목록(/portfolio#queue) 링크만 둔다.
 * - DB 쓰기 0. 버전 목록 오류는 화면 오류 상태로(원문 노출 없음).
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const v = url.searchParams.get('v');
	if (v !== null && !isReportDate(v)) error(404, 'Not found');
	const repo = forUser(locals.supabase, user.id);
	const base = { title: '투자 원칙' };

	const { data, error: err } = await listPrincipleVersions(repo);
	if (err) {
		return {
			...base,
			error: publicListError('principles.versions', err, INFO_LOAD_ERROR),
			current: null,
			selected: null,
			isCurrent: true,
			history: [],
			body: null
		};
	}
	const pick = pickPrincipleVersion(data, v);
	if (pick.kind === 'not_found') error(404, 'Not found');
	if (pick.kind === 'empty') {
		if (v !== null) error(404, 'Not found');
		return {
			...base,
			error: null,
			current: null,
			selected: null,
			isCurrent: true,
			history: [],
			body: null
		};
	}
	return {
		...base,
		error: null,
		current: pick.current,
		selected: pick.selected,
		isCurrent: pick.isCurrent,
		history: pick.history,
		body: await readBriefingBody(repo, pick.selected)
	};
};
