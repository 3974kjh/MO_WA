/**
 * PPMB-48 커스텀 달력의 날짜 계산(외부 라이브러리 없음). 날짜는 모두 'YYYY-MM-DD' 문자열(Asia/Seoul 달력 날짜)이고,
 * 계산은 UTC 자정 Date로만 해서 기기 시간대와 무관하다. 한국은 일광 절약 시간이 없어 +9시간이면 KST 날짜가 된다.
 */
export type DayRange = { from: string; to: string };

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const KST_MS = 9 * 3600 * 1000;
const WEEK = ['일', '월', '화', '수', '목', '금', '토'] as const;
export const WEEKDAYS = WEEK;

function toUtc(day: string): Date | null {
	const m = DAY_RE.exec(day);
	if (!m) return null;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.getUTCDate() === Number(m[3]) ? d : null;
}
function fromUtc(d: Date): string {
	return d.toISOString().slice(0, 10);
}
/** 실제 있는 달력 날짜인지 */
export function isDay(s: string): boolean {
	return toUtc(s) !== null;
}
/** 지금 KST 날짜 */
export function todayKst(now: number = Date.now()): string {
	return new Date(now + KST_MS).toISOString().slice(0, 10);
}
/** 날짜 + n일 */
export function addDays(day: string, n: number): string {
	const d = toUtc(day);
	if (!d) return day;
	d.setUTCDate(d.getUTCDate() + n);
	return fromUtc(d);
}
/** 'YYYY-MM' + n달 */
export function addMonths(month: string, n: number): string {
	const y = Number(month.slice(0, 4));
	const m = Number(month.slice(5, 7)) - 1 + n;
	const d = new Date(Date.UTC(y, m, 1));
	return fromUtc(d).slice(0, 7);
}
/** 같은 날짜의 n달 전/후(그 달에 없는 날은 그 달 마지막 날) */
export function shiftMonthsClamped(day: string, n: number): string {
	const target = addMonths(day.slice(0, 7), n);
	const last = daysInMonth(target);
	const dd = Math.min(Number(day.slice(8, 10)), last);
	return `${target}-${String(dd).padStart(2, '0')}`;
}
export function daysInMonth(month: string): number {
	const y = Number(month.slice(0, 4));
	const m = Number(month.slice(5, 7));
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
/** 요일(0=일) */
export function weekday(day: string): number {
	return toUtc(day)?.getUTCDay() ?? 0;
}

/** 'YYYY-MM' 달력 칸: 일요일 시작 6주(42칸). 앞뒤 달 날짜는 inMonth=false */
export function monthGrid(month: string): { day: string; inMonth: boolean }[] {
	const first = `${month}-01`;
	const start = addDays(first, -weekday(first));
	const out: { day: string; inMonth: boolean }[] = [];
	for (let i = 0; i < 42; i++) {
		const day = addDays(start, i);
		out.push({ day, inMonth: day.slice(0, 7) === month });
	}
	return out;
}

/** '2026.10.01' */
export function dotDate(day: string): string {
	return day.replaceAll('-', '.');
}
/** 요약 표기: 하루 '2026.11.25 (수)', 범위 '2026.10.01–10.31'(해가 다르면 끝도 연도까지) */
export function rangeLabel(from: string, to: string): string {
	if (!from) return '';
	if (!to || to === from) return `${dotDate(from)} (${WEEK[weekday(from)]})`;
	const end = to.slice(0, 4) === from.slice(0, 4) ? dotDate(to).slice(5) : dotDate(to);
	return `${dotDate(from)}–${end}`;
}
/** 화면 읽기용: '2026년 10월 1일부터 10월 31일까지' */
export function rangeSpoken(from: string, to: string): string {
	const sp = (d: string, withYear = true) =>
		`${withYear ? `${Number(d.slice(0, 4))}년 ` : ''}${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
	if (!from) return '';
	if (!to || to === from) return `${sp(from)} ${WEEK[weekday(from)]}요일`;
	return `${sp(from)}부터 ${sp(to, to.slice(0, 4) !== from.slice(0, 4))}까지`;
}
export function monthTitle(month: string): string {
	return `${Number(month.slice(0, 4))}년 ${Number(month.slice(5, 7))}월`;
}

/**
 * 범위 고르기 한 번: 처음 누르면 시작(=하루), 시작만 있을 때 같은 날 이후를 누르면 끝,
 * 시작보다 앞을 누르거나 이미 범위가 있으면 새로 시작.
 */
export function pickRange(cur: DayRange | null, day: string): DayRange {
	if (!cur || !cur.from || cur.to !== cur.from) return { from: day, to: day };
	if (day < cur.from) return { from: day, to: day };
	return { from: cur.from, to: day };
}

export type QuickRange = { id: string; label: string; range: DayRange | null };
/** 빠른 범위(오늘 기준 KST). range=null은 '전체 기간'(필터 없음) */
export function quickRanges(today: string): QuickRange[] {
	return [
		{ id: 'all', label: '전체 기간', range: null },
		{ id: 'today', label: '오늘', range: { from: today, to: today } },
		{ id: '7d', label: '최근 7일', range: { from: addDays(today, -6), to: today } },
		{ id: 'month', label: '이번 달', range: { from: `${today.slice(0, 7)}-01`, to: today } },
		{
			id: '1m',
			label: '지난 1개월',
			range: { from: addDays(shiftMonthsClamped(today, -1), 1), to: today }
		},
		{
			id: '3m',
			label: '3개월',
			range: { from: addDays(shiftMonthsClamped(today, -3), 1), to: today }
		}
	];
}
