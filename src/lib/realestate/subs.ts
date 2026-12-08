/**
 * t520u 청약 탭 화면 모델(순수). `re_subscriptions` 행 → 목록 항목.
 * - 상태: 접수 중 · 접수 예정(D-n) · 접수 마감 · 일정 미정(날짜 없음). 날짜는 KST 달력 날짜끼리 비교한다.
 * - 정렬: 접수 중 → 접수 예정(가까운 순) → 마감(최근 순) → 일정 미정, **없어진 공고는 항상 맨 아래**.
 * - 링크는 https만 쓴다(그 밖은 숨김).
 */
import { goneNote, isGone, monthDay } from './stale';

export interface SubRow {
	id: string;
	external_id: string;
	name: string;
	sido: string | null;
	sigungu: string | null;
	households: number | null;
	apply_start: string | null;
	apply_end: string | null;
	announce_date: string | null;
	price_range: string | null;
	link: string | null;
	last_seen_date?: string | null;
}

export type SubPhase = 'open' | 'soon' | 'closed' | 'tbd';

export interface SubItem {
	id: string;
	name: string;
	region: string;
	households: number | null;
	/** '12월 9일 ~ 12월 12일' (한쪽만 있으면 그쪽만, 없으면 null) */
	period: string | null;
	announce: string | null;
	priceRange: string | null;
	link: string | null;
	phase: SubPhase;
	/** '접수 중' · 'D-3' · '접수 마감' · '일정 미정' */
	phaseText: string;
	gone: boolean;
	goneNote: string | null;
}

const PHASE_ORDER: Record<SubPhase, number> = { open: 0, soon: 1, closed: 2, tbd: 3 };

function dayNum(d: string): number {
	const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
	return Date.UTC(y, m - 1, dd) / 86_400_000;
}

export function subPhase(
	row: Pick<SubRow, 'apply_start' | 'apply_end'>,
	today: string
): { phase: SubPhase; text: string } {
	const { apply_start: s, apply_end: e } = row;
	if (!s && !e) return { phase: 'tbd', text: '일정 미정' };
	const t = dayNum(today);
	if (s && dayNum(s) > t) return { phase: 'soon', text: `D-${dayNum(s) - t}` };
	if (e && dayNum(e) < t) return { phase: 'closed', text: '접수 마감' };
	return { phase: 'open', text: '접수 중' };
}

const safeLink = (v: string | null) => (v && /^https:\/\//i.test(v) ? v : null);

export interface SubsModel {
	items: SubItem[];
	goneCount: number;
	/** 청약 동기화 완료 기준일(없으면 null) */
	syncAsOf: string | null;
}

export function buildSubsModel(
	rows: readonly SubRow[],
	syncAsOf: string | null,
	todayKst: string
): SubsModel {
	const items = rows.map((r) => {
		const { phase, text } = subPhase(r, todayKst);
		const a = monthDay(r.apply_start);
		const b = monthDay(r.apply_end);
		const gone = isGone(r.last_seen_date, syncAsOf);
		return {
			item: {
				id: r.id,
				name: r.name,
				region: [r.sido, r.sigungu].filter(Boolean).join(' '),
				households: r.households,
				period: a && b ? `${a} ~ ${b}` : (a ?? b),
				announce: monthDay(r.announce_date),
				priceRange: r.price_range,
				link: safeLink(r.link),
				phase,
				phaseText: text,
				gone,
				goneNote: gone ? goneNote(r.last_seen_date) : null
			} satisfies SubItem,
			start: r.apply_start ?? '',
			end: r.apply_end ?? ''
		};
	});
	items.sort((x, y) => {
		const a = x.item;
		const b = y.item;
		if (a.gone !== b.gone) return a.gone ? 1 : -1;
		if (a.phase !== b.phase) return PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase];
		if (a.phase === 'soon') return x.start.localeCompare(y.start);
		if (a.phase === 'closed') return y.end.localeCompare(x.end);
		if (a.phase === 'open') return x.end.localeCompare(y.end);
		return a.name.localeCompare(b.name, 'ko');
	});
	const out = items.map((x) => x.item);
	return { items: out, goneCount: out.filter((i) => i.gone).length, syncAsOf };
}
