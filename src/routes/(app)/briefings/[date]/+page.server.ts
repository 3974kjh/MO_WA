import type { PageServerLoad } from './$types';
import { loadBriefingDetail } from '$lib/server/web/briefingDetail';

/**
 * FE-04 브리핑 상세(예전 주소) `/briefings/[date]?mode=` (summary 기본, URL에서 생략).
 * 그날 일간 중 slug `daily`를 먼저, 없으면 가장 최근에 고친 일간(묶음 5, PM 결정 ①). 공통 load는 briefingDetail.ts.
 */
export const load: PageServerLoad = (event) => loadBriefingDetail(event);
