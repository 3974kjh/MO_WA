/**
 * B3-8 부동산 "이번 주 변화" 카드(순수 함수). 이미 읽은 단지·스냅샷·청약 행만으로 계산한다(추가 읽기·추측 없음).
 * 지난 7일(오늘 포함 전 7일, KST 날짜 비교)의 변화를 네 묶음으로 모은다. 자료가 없는 묶음은 비워 두고 화면이 숨긴다.
 * 1) 새로 잡힌 단지: re_complexes.created_at(KST 날짜)이 7일 안. 단, 그 전에 만들어진 단지가 하나도 없으면(첫 적재) 기준이 없어 비운다.
 * 2) 사라진 매물: 기존 회색 처리 규칙(isGone, last_seen_date < 완료일)이면서 마지막으로 본 날이 7일 안인 단지.
 *    마지막으로 본 날을 모르는 단지(null)는 '언제' 사라졌는지 알 수 없어 이 카드에는 넣지 않는다.
 * 3) 호가·시세 변화: 단지마다 가장 최근 기록 대 그보다 7일 안에서 가장 오래된 기록. 최저 호가가 양쪽에 있으면 호가, 아니면 실거래
 *    중앙값(둘 다 없으면 제외). |변화율| 큰 순 상위 MOVES_SHOWN곳. 기록이 3일치뿐이어도 그 기간(days)을 그대로 적는다.
 * 4) 곧 시작하는 청약: apply_start가 오늘~7일 뒤이고 없어진 공고가 아닌 것(시작일 빠른 순).
 * 금액은 만 원 정수 그대로. 상승 빨강·하락 파랑은 화면이 delta 부호로 정한다.
 */
import { goneNote, isGone, monthDay } from './stale';
import { dayNum } from './history';

export const WEEK_DAYS = 7;
export const NEW_SHOWN = 3;
export const GONE_SHOWN = 3;
export const MOVES_SHOWN = 5;
export const SUBS_SHOWN = 3;

export interface WeeklyComplexInput {
	id: string;
	name: string;
	sido: string | null;
	sigungu: string | null;
	created_at?: string | null;
	last_seen_date?: string | null;
}
export interface WeeklySnapshotInput {
	complex_id: string;
	as_of: string;
	med_price: number | null;
	ask_min?: number | null;
}
export interface WeeklySubInput {
	id: string;
	name: string;
	sido: string | null;
	sigungu: string | null;
	apply_start: string | null;
	last_seen_date?: string | null;
}

export interface WeeklyComplexRef {
	id: string;
	name: string;
	region: string;
}
export interface WeeklyGoneRef extends WeeklyComplexRef {
	note: string;
}
export interface WeeklyMove extends WeeklyComplexRef {
	kind: 'ask' | 'med';
	from: number;
	to: number;
	/** 만 원, 부호 있음 */
	delta: number;
	/** from 대비 %, 소수 1자리 */
	pct: number;
	/** 비교한 두 기록 사이 일수 */
	days: number;
}
export interface WeeklySub {
	id: string;
	name: string;
	region: string;
	/** '12월 12일' */
	startText: string;
	/** '오늘' | 'D-3' */
	whenText: string;
}

export interface WeeklyModel {
	/** 기준일(KST) */
	today: string;
	/** 7일 전 날짜 */
	since: string;
	added: WeeklyComplexRef[];
	addedMore: number;
	gone: WeeklyGoneRef[];
	goneMore: number;
	moves: WeeklyMove[];
	movesMore: number;
	subs: WeeklySub[];
	subsMore: number;
}

export function addDays(day: string, n: number): string {
	return new Date((dayNum(day) + n) * 86_400_000).toISOString().slice(0, 10);
}

/** 시각(UTC ISO)을 KST 날짜로. 해석 못 하면 null */
export function kstDateOf(ts: string | null | undefined): string | null {
	if (!ts) return null;
	const t = Date.parse(ts);
	return Number.isFinite(t) ? new Date(t + 9 * 3_600_000).toISOString().slice(0, 10) : null;
}

const region = (c: { sido: string | null; sigungu: string | null }) =>
	[c.sido, c.sigungu].filter(Boolean).join(' ');
const ref = (c: WeeklyComplexInput): WeeklyComplexRef => ({
	id: c.id,
	name: c.name,
	region: region(c)
});

export function weeklyIsEmpty(m: WeeklyModel | null): boolean {
	return !m || m.added.length + m.gone.length + m.moves.length + m.subs.length === 0;
}

export function buildWeekly(input: {
	today: string;
	complexes: readonly WeeklyComplexInput[];
	snapshots: readonly WeeklySnapshotInput[];
	/** 단지 목록 동기화 완료일 */
	syncAsOf: string | null;
	subs?: readonly WeeklySubInput[];
	/** 청약 목록 동기화 완료일 */
	subsSyncAsOf?: string | null;
}): WeeklyModel {
	const { today, complexes, snapshots, syncAsOf } = input;
	const since = addDays(today, -WEEK_DAYS);

	// 1) 새로 잡힌 단지(기준이 있을 때만)
	const created = complexes.map((c) => ({ c, d: kstDateOf(c.created_at) }));
	const hasBaseline = created.some((x) => x.d != null && x.d < since);
	const addedAll = hasBaseline
		? created
				.filter(
					(x) =>
						x.d != null && x.d >= since && x.d <= today && !isGone(x.c.last_seen_date, syncAsOf)
				)
				.sort((a, b) =>
					a.d! < b.d! ? 1 : a.d! > b.d! ? -1 : a.c.name.localeCompare(b.c.name, 'ko')
				)
				.map((x) => ref(x.c))
		: [];

	// 2) 사라진 매물(마지막으로 본 날이 7일 안)
	const goneAll = complexes
		.filter((c) => {
			if (!isGone(c.last_seen_date, syncAsOf) || !c.last_seen_date) return false;
			const d = c.last_seen_date.slice(0, 10);
			return d >= since && d <= today;
		})
		.sort((a, b) =>
			a.last_seen_date! < b.last_seen_date!
				? 1
				: a.last_seen_date! > b.last_seen_date!
					? -1
					: a.name.localeCompare(b.name, 'ko')
		)
		.map((c): WeeklyGoneRef => ({ ...ref(c), note: goneNote(c.last_seen_date) }));

	// 3) 호가·시세 변화
	const goneIds = new Set(
		complexes.filter((c) => isGone(c.last_seen_date, syncAsOf)).map((c) => c.id)
	);
	const byId = new Map(complexes.map((c) => [c.id, c]));
	const perComplex = new Map<string, WeeklySnapshotInput[]>();
	for (const s of snapshots) {
		if (!byId.has(s.complex_id) || goneIds.has(s.complex_id)) continue;
		const list = perComplex.get(s.complex_id);
		if (list) list.push(s);
		else perComplex.set(s.complex_id, [s]);
	}
	const movesAll: WeeklyMove[] = [];
	for (const [id, rows] of perComplex) {
		rows.sort((a, b) => (a.as_of < b.as_of ? -1 : a.as_of > b.as_of ? 1 : 0));
		const last = rows[rows.length - 1]!;
		if (last.as_of < since) continue; // 이번 주에 기록이 없는 단지
		const base = rows.find(
			(r) => r.as_of >= addDays(last.as_of, -WEEK_DAYS) && r.as_of < last.as_of
		);
		if (!base) continue;
		const pos = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
		let kind: 'ask' | 'med' = 'ask';
		let from = pos(base.ask_min);
		let to = pos(last.ask_min);
		if (from == null || to == null) {
			kind = 'med';
			from = pos(base.med_price);
			to = pos(last.med_price);
		}
		if (from == null || to == null || from === to) continue;
		const c = byId.get(id)!;
		movesAll.push({
			...ref(c),
			kind,
			from,
			to,
			delta: to - from,
			pct: Math.round(((to - from) / from) * 1000) / 10,
			days: dayNum(last.as_of) - dayNum(base.as_of)
		});
	}
	movesAll.sort(
		(a, b) =>
			Math.abs(b.pct) - Math.abs(a.pct) ||
			Math.abs(b.delta) - Math.abs(a.delta) ||
			a.name.localeCompare(b.name, 'ko')
	);

	// 4) 7일 안에 접수가 시작되는 청약
	const until = addDays(today, WEEK_DAYS);
	const subsAll = (input.subs ?? [])
		.filter((s) => {
			const d = s.apply_start?.slice(0, 10);
			return !!d && d >= today && d <= until && !isGone(s.last_seen_date, input.subsSyncAsOf);
		})
		.sort((a, b) =>
			a.apply_start! < b.apply_start!
				? -1
				: a.apply_start! > b.apply_start!
					? 1
					: a.name.localeCompare(b.name, 'ko')
		)
		.map((s): WeeklySub => {
			const d = s.apply_start!.slice(0, 10);
			const n = dayNum(d) - dayNum(today);
			return {
				id: s.id,
				name: s.name,
				region: region(s),
				startText: monthDay(d) ?? d,
				whenText: n === 0 ? '오늘' : `D-${n}`
			};
		});

	return {
		today,
		since,
		added: addedAll.slice(0, NEW_SHOWN),
		addedMore: Math.max(0, addedAll.length - NEW_SHOWN),
		gone: goneAll.slice(0, GONE_SHOWN),
		goneMore: Math.max(0, goneAll.length - GONE_SHOWN),
		moves: movesAll.slice(0, MOVES_SHOWN),
		movesMore: Math.max(0, movesAll.length - MOVES_SHOWN),
		subs: subsAll.slice(0, SUBS_SHOWN),
		subsMore: Math.max(0, subsAll.length - SUBS_SHOWN)
	};
}
