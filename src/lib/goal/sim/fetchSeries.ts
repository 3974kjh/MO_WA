/**
 * G8 L-3: 고른 보유 종목의 과거 시계열 하나를 받는다(GET /goal/series/[key]). 실패·없음은 null → 화면은 지수로 대체.
 */
import type { GoalSeries } from './plan';

export async function fetchGoalSeries(key: string): Promise<GoalSeries | null> {
	try {
		const res = await fetch('/goal/series/' + encodeURIComponent(key), {
			headers: { accept: 'application/json' }
		});
		if (!res.ok) return null;
		const body = (await res.json()) as { series?: GoalSeries };
		return body.series && body.series.series_key === key ? body.series : null;
	} catch {
		return null;
	}
}
