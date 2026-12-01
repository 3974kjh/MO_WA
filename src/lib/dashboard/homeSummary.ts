/**
 * 홈 '오늘 요약'(묶음 5, PM 결정 ② · handoff §28-A A-1·A-2).
 * - 대표 브리핑(lead) = 받은 최근 목록 중 report_date가 가장 늦은 일간(slug와 무관). 주간은 쓰지 않는다.
 * - 지표 기준일은 브리핑 날짜와 다를 때만 `11/28(금) 종가 기준`(같으면 생략). 시각이 있으면 KST.
 */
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

/** 홈 요약의 날짜 글자(§28-A A-2·R1 nit): 모두 `M/D(요일)`. 날짜가 아니면 받은 값 그대로. */
export function homeDate(date: string): string {
	return shortBriefingDate(date.slice(0, 10)) ?? date;
}

const KST_MS = 9 * 3600 * 1000;
/** 시각이 있는 값 → KST 날짜(YYYY-MM-DD)와 HH:MM. 오프셋 없는·잘못된 값은 null(시각을 지어내지 않음). */
function kstParts(asOf: string): { day: string; hm: string } | null {
	if (!/(Z|[+-]\d{2}:?\d{2})$/.test(asOf.trim())) return null;
	const t = Date.parse(asOf);
	if (Number.isNaN(t)) return null;
	const iso = new Date(t + KST_MS).toISOString();
	return { day: iso.slice(0, 10), hm: iso.slice(11, 16) };
}

/** 지표 기준일 보조 문구. 기준일이 없거나 비교 날짜와 같은 날(KST)이면 null */
export function metricAsOfNote(
	asOf: string | null | undefined,
	refDate: string | null | undefined
): string | null {
	if (!asOf) return null;
	const ref = refDate?.slice(0, 10) ?? null;
	// 날짜만 있는 값(date 컬럼)은 `M/D(요일) 종가 기준`
	if (asOf.trim().length <= 10) {
		const day = asOf.slice(0, 10);
		if (ref && day === ref) return null;
		const d = shortBriefingDate(day);
		return d ? `${d} 종가 기준` : null;
	}
	// 시각이 있으면 `M/D(요일) HH:MM KST 기준`
	const k = kstParts(asOf);
	if (!k) return null;
	if (ref && k.day === ref) return null;
	const d = shortBriefingDate(k.day);
	return d ? `${d} ${k.hm} KST 기준` : null;
}
