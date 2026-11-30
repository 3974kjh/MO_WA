/**
 * 홈 '오늘 요약'(묶음 5, PM 결정 ② · handoff §28-A A-1·A-2).
 * - 대표 브리핑(lead) = 받은 최근 목록 중 report_date가 가장 늦은 일간(slug와 무관). 주간은 쓰지 않는다.
 * - 지표 기준일은 브리핑 날짜와 다를 때만 `11/28(금) 종가 기준`(같으면 생략). 시각이 있으면 KST.
 */
import { formatAsOf } from '$lib/format/datetime';
import { shortBriefingDate } from '$lib/routing/briefings';

export function pickHomeLead<T extends { kind: string; report_date: string }>(
	items: readonly T[],
	kind: string
): T | undefined {
	let best: T | undefined;
	for (const it of items) {
		if (it.kind !== kind) continue;
		if (!best || it.report_date > best.report_date) best = it;
	}
	return best;
}

/** 지표 기준일 보조 문구. 기준일이 없거나 비교 날짜와 같은 날이면 null */
export function metricAsOfNote(
	asOf: string | null | undefined,
	refDate: string | null | undefined
): string | null {
	if (!asOf) return null;
	const day = asOf.slice(0, 10);
	if (refDate && day === refDate.slice(0, 10)) return null;
	// 날짜만 있는 값(date 컬럼)은 날짜만, 시각이 있으면 formatAsOf(KST 표기)
	if (asOf.length > 10) {
		const shown = formatAsOf(asOf);
		return shown ? `${shown} 기준` : null;
	}
	const d = shortBriefingDate(day);
	return d ? `${d} 종가 기준` : null;
}
