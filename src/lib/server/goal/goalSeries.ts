/**
 * /goal 과거 시계열: DB 행 → 화면용 GoalSeries(값 + 출처 요약 + 오늘(KST) 기준 판단 보류).
 * load(기준 지수·환율)와 GET /goal/series/[key](고른 보유 종목 하나)가 같이 쓴다.
 * 원본 source 객체·전체 해시·품질 상세는 싣지 않는다.
 */
import type { ReturnSeriesListRow } from '$lib/server/repo';
import { assessHold } from '$lib/goal/returnSeries';
import type { GoalSeries } from '$lib/goal/sim/plan';

export function toGoalSeries(s: ReturnSeriesListRow, asOf: string): GoalSeries {
	return {
		series_key: s.series_key,
		name: s.name,
		asset_class: s.asset_class,
		currency: s.currency,
		basis: s.basis,
		dividends_included: s.dividends_included,
		first_month: s.first_month,
		last_month: s.last_month,
		levels: s.levels,
		fetchedAt: s.fetched_at,
		primary: s.source?.primary ?? '',
		crossCheck: s.source?.cross_check ?? null,
		krxRegularClose: s.source?.krx_regular_close === true,
		sha8: s.sha256.slice(0, 8),
		hold: assessHold(s, asOf)
	};
}
