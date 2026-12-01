import { error } from '@sveltejs/kit';
import { parseDetailMode } from '$lib/routing/listQuery';
import {
	adjacentBriefings,
	briefingDetailPath,
	isReportDate,
	isReportSlug,
	type BriefingPath
} from '$lib/routing/briefings';
import { forUser, getBriefingMeta, listBriefingNeighbors } from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { readBriefingBody } from '$lib/server/web/briefingBody';

export type BriefingNeighborLink = { path: BriefingPath; report_date: string; title: string };

type DetailEvent = {
	locals: App.Locals;
	params: { date: string; slug?: string };
	url: URL;
};

/**
 * FE-04 브리핑 상세 load(묶음 5): `/briefings/[date]`(slug 없음 — daily 우선, 없으면 그날 최근 일간)와
 * `/briefings/[date]/[slug]`(일간·주간, 날짜형 slug 그대로)가 함께 쓴다.
 * 이 load는 **본문을 렌더하지 않는다**(렌더러·캐시 렌더 함수를 import·호출하지 않음). 상세 모드에서만 저장된 렌더 캐시
 * (body_blocks·toc, service_role RPC만 씀)를 읽어 키·형태·목차 검사를 통과하면 `body`로 넘긴다. 아니면 null(준비 중 문구).
 * 이전·다음(같은 종류끼리, §28-A A-4)은 실패해도 상세는 보인다(이웃만 비움, 원문은 서버 로그).
 */
export async function loadBriefingDetail(event: DetailEvent) {
	const { locals, params, url } = event;
	const user = requireUser(locals.user);
	if (!isReportDate(params.date)) error(404, 'Not found');
	const slug = params.slug ?? null;
	if (slug !== null && !isReportSlug(slug)) error(404, 'Not found');
	const repo = forUser(locals.supabase, user.id);
	const { data, error: err } = await getBriefingMeta(repo, params.date, slug);
	if (err) error(503, '잠시 후 다시 시도해 주세요.');
	if (!data) error(404, 'Not found');
	const mode = parseDetailMode(url.searchParams);
	const [body, neighbors] = await Promise.all([
		mode === 'detail' ? readBriefingBody(repo, data) : Promise.resolve(null),
		listBriefingNeighbors(repo, data.kind, data.report_date)
	]);
	publicListError('briefing.neighbors', neighbors.error, INFO_LOAD_ERROR);
	const adj = adjacentBriefings(data, neighbors.data);
	const link = (r: typeof adj.prev): BriefingNeighborLink | null => {
		const path = r ? briefingDetailPath(r) : null;
		return r && path ? { path, report_date: r.report_date, title: r.title } : null;
	};
	return {
		title: '브리핑',
		/** 모바일 상단 '뒤로'는 항상 목록(경로에서 slug만 떼면 /briefings/<date>가 되어 주간 404·다른 보고서) */
		backHref: '/briefings',
		mode,
		briefing: data,
		/** 이 리포트 자신의 정식 경로(요약·상세 전환이 같은 주소에 쿼리만 붙인다) */
		path: briefingDetailPath(data),
		prev: link(adj.prev),
		next: link(adj.next),
		body
	};
}

export type BriefingDetailData = Awaited<ReturnType<typeof loadBriefingDetail>>;
