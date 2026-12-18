/**
 * t520u '그날 기준 없어진 매물' 판별(순수). 지우지 않고 날짜로만 가른다.
 * - 항목마다 봇이 마지막으로 찾은 날 `last_seen_date`, 카테고리(관심 단지·청약)마다 봇이 '그날 전체 목록'을 다 올렸다고 표시한
 *   가장 최근 완료일 `runAsOf`(re_sync_runs.as_of).
 * - 없어짐 = 완료일이 있고, 항목의 last_seen이 그보다 이전이거나 아직 없을 때. 완료 기록이 없으면 아무것도 없어진 게 아니다.
 *   (일부만 올라온 날·실패한 날은 완료 표시가 없어 전체가 없어진 것처럼 보이지 않는다.)
 * - 다시 나타나면 last_seen이 완료일과 같아져 자동으로 되돌아온다.
 */
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** 'YYYY-MM-DD…' → 'n월 n일'(앞 0 없음). 형식 밖이면 null */
export function monthDay(date: string | null | undefined): string | null {
	const m = typeof date === 'string' ? DAY_RE.exec(date) : null;
	return m ? `${Number(m[2])}월 ${Number(m[3])}일` : null;
}

/** 'n월 n일 기준'(완료일이 없으면 빈 문자열) */
export function asOfLabel(runAsOf: string | null | undefined): string {
	const d = monthDay(runAsOf);
	return d ? `${d} 기준` : '';
}

export function isGone(lastSeen: string | null | undefined, runAsOf: string | null | undefined) {
	if (!runAsOf || !DAY_RE.test(runAsOf)) return false;
	if (!lastSeen || !DAY_RE.test(lastSeen)) return true;
	return lastSeen.slice(0, 10) < runAsOf.slice(0, 10);
}

/** 없어진 항목에 작게 붙이는 문구: 'n월 n일까지 확인' 또는(기록 없음) '확인 기록 없음' */
export function goneNote(lastSeen: string | null | undefined): string {
	const d = monthDay(lastSeen);
	return d ? `${d}까지 확인` : '확인 기록 없음';
}

/** 오류가 '열·테이블이 아직 없음'(마이그레이션 전)인지 — PostgREST 42703/42P01/PGRST204/PGRST205 */
export function isMissingSchemaError(
	err: { code?: string | null; message?: string | null } | null
) {
	if (!err) return false;
	const c = err.code ?? '';
	if (c === '42703' || c === '42P01' || c === 'PGRST204' || c === 'PGRST205') return true;
	return (
		/last_seen_date|re_sync_runs|rationale|deal_type/.test(err.message ?? '') &&
		/column|relation|table|schema cache/i.test(err.message ?? '')
	);
}
