import type { PageServerLoad } from './$types';
import { requireUser } from '$lib/server/web/requireUser';
import { GOAL_TITLE } from '$lib/components/goal/copy';

/**
 * 목표 전략 `/goal` (G1 뼈대, 계획서 goal-strategy-plan.md). 로그인만 확인하고 DB는 읽지도 쓰지도 않는다.
 * 계산(필요 수익률·확률)은 다음 번들에서 브라우저가 한다(Workers CPU 10ms).
 */
export const load: PageServerLoad = async ({ locals }) => {
	requireUser(locals.user);
	return { title: GOAL_TITLE };
};
