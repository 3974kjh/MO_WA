/**
 * IP-1 `/principles` 버전 고르기(브라우저·서버 공용 순수 함수).
 *
 * 현행 = 보관 안 된 published 원칙 중 report_date가 가장 늦은 것(rules.md D8 "가장 최근 published").
 * 같은 날짜는 키(owner, kind, report_date, slug)가 유일해서 생기지 않지만, 순서를 고정하려고 updated_at 내림차순을 둘째 기준으로 둔다.
 * DB 정렬을 믿지 않고 여기서 다시 정렬한다.
 */
export type PrincipleVersionMeta = {
	id: string;
	title: string;
	report_date: string;
	version: number;
	summary: string | null;
	updated_at: string;
};

export type PrincipleVersionPick<T extends PrincipleVersionMeta = PrincipleVersionMeta> =
	| { kind: 'empty' }
	| { kind: 'not_found' }
	| {
			kind: 'ok';
			current: T;
			selected: T;
			isCurrent: boolean;
			/** 최신 → 과거. current 포함 */
			history: T[];
	  };

export function orderPrincipleVersions<T extends PrincipleVersionMeta>(rows: readonly T[]): T[] {
	return [...rows].sort((a, b) =>
		a.report_date !== b.report_date
			? a.report_date < b.report_date
				? 1
				: -1
			: Date.parse(b.updated_at) - Date.parse(a.updated_at)
	);
}

/** `date` = `?v=` 값(검증된 YYYY-MM-DD) 또는 null(현행) */
export function pickPrincipleVersion<T extends PrincipleVersionMeta>(
	rows: readonly T[],
	date: string | null
): PrincipleVersionPick<T> {
	const history = orderPrincipleVersions(rows);
	const current = history[0];
	if (!current) return { kind: 'empty' };
	const selected = date === null ? current : history.find((r) => r.report_date === date);
	if (!selected) return { kind: 'not_found' };
	return { kind: 'ok', current, selected, isCurrent: selected.id === current.id, history };
}
