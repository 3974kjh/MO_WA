import type { PageServerLoad } from './$types';
import { loadBriefingDetail } from '$lib/server/web/briefingDetail';

/**
 * 묶음 5(PM 결정 ①) 브리핑 상세 `/briefings/[date]/[slug]?mode=` — 날짜형 slug(`daily-2026-11-30`)·주간(`weekly`,
 * `weekly-2026-w48`)도 같은 화면. 공통 load는 briefingDetail.ts.
 */
export const load: PageServerLoad = (event) => loadBriefingDetail(event);
