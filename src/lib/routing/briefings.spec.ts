import { describe, expect, it } from 'vitest';
import {
	adjacentBriefings,
	briefingDetailPath,
	clipText,
	compareBriefingDesc,
	dateParts,
	formatBriefingDate,
	formatBriefingPeriod,
	graphemes,
	groupByMonth,
	headlineText,
	isReportDate,
	isReportSlug,
	pickBySlug,
	pickDailyForDate,
	shortBriefingDate
} from './briefings';

describe('FE-04 브리핑 경로 도우미', () => {
	it('isReportDate: 실제 달력 날짜만', () => {
		expect(isReportDate('2026-11-20')).toBe(true);
		expect(isReportDate('2026-02-29')).toBe(false);
		expect(isReportDate('2028-02-29')).toBe(true);
		expect(isReportDate('2026-13-01')).toBe(false);
		expect(isReportDate('2026-11-20x')).toBe(false);
		expect(isReportDate('../logout')).toBe(false);
	});
	it('dateParts·formatBriefingDate: 요일은 달력 날짜 기준', () => {
		expect(dateParts('2026-11-20')).toEqual({ day: 20, month: 11, weekday: '금' });
		expect(formatBriefingDate('2026-11-22')).toBe('11월 22일(일)');
	});
	it('headline: 있으면 그대로, 없으면 요약 첫 줄(요약 출처 표시), 둘 다 없으면 사용자 문구', () => {
		expect(headlineText(' 코스피 급락 ')).toEqual({
			text: '코스피 급락',
			source: 'headline',
			missing: false
		});
		expect(headlineText(null, '\n  첫 줄 요약  \n둘째 줄')).toEqual({
			text: '첫 줄 요약',
			source: 'summary',
			missing: true
		});
		expect(headlineText('   ', null)).toEqual({
			text: '요약이 아직 없어요',
			source: 'none',
			missing: true
		});
		// 개발어 문구는 어떤 경우에도 나오지 않는다
		for (const v of [headlineText(null), headlineText('', ''), headlineText(null, ' \n ')])
			expect(v.text).not.toMatch(/headline|미입력/);
	});
	it('요약 대체는 120자(말줄임표 포함) 안으로 — 한글·이모지도 글자 단위', () => {
		const long = '가'.repeat(130);
		const v = headlineText(null, long);
		expect(Array.from(v.text)).toHaveLength(120);
		expect(v.text.endsWith('…')).toBe(true);
		expect(headlineText(null, '가'.repeat(120)).text).toBe('가'.repeat(120));
		expect(Array.from(clipText('😀'.repeat(200), 10))).toHaveLength(10);
		expect(clipText('짧다 ')).toBe('짧다');
	});
	it('자르기는 보이는 글자 단위: ZWJ 이모지·국기·NFD 한글이 반쪽으로 남지 않는다(r1 L-3)', () => {
		const family = '👨‍👩‍👧‍👦'; // ZWJ 7 코드 포인트
		const flag = '🇰🇷'; // 지역 표시 2개
		const nfd = '한'.normalize('NFD'); // 자모 3개
		expect(graphemes(family + flag + nfd)).toEqual([family, flag, nfd]);
		const clipped = clipText(family.repeat(5), 3);
		expect(clipped).toBe(`${family}${family}…`);
		expect(clipText(flag.repeat(4), 3)).toBe(`${flag}${flag}…`);
		const nfdText = '한글요약'.normalize('NFD').repeat(3);
		const c = clipText(nfdText, 5);
		expect(c).toBe(`${'한글요약'.normalize('NFD')}…`);
		expect(c.normalize('NFC')).toBe('한글요약…');
		// 120 글자 한도도 grapheme 기준
		expect(graphemes(headlineText(null, family.repeat(130)).text)).toHaveLength(120);
	});
	it('Intl.Segmenter가 없으면 코드 포인트로(서로게이트 쌍은 안 깨짐)', () => {
		expect(graphemes('😀😀a', null)).toEqual(['😀', '😀', 'a']);
		expect(clipText('😀'.repeat(5), 3, null)).toBe('😀😀…');
	});
	it('짧은 날짜·주간 기간(§28-A): M/D(요일), en dash 공백 없음', () => {
		expect(shortBriefingDate('2026-11-28')).toBe('11/28(토)');
		expect(shortBriefingDate('bad')).toBeNull();
		expect(formatBriefingPeriod('2026-11-23', '2026-11-29')).toBe('11/23(월)–11/29(일)');
		expect(formatBriefingPeriod(null, '2026-11-29')).toBeNull();
	});
	it('상세 경로: 일간 daily는 예전 주소, 날짜형 slug·주간은 /[date]/[slug]', () => {
		expect(
			briefingDetailPath({ kind: 'daily_brief', slug: 'daily', report_date: '2026-11-20' })
		).toBe('/briefings/2026-11-20');
		expect(
			briefingDetailPath({
				kind: 'daily_brief',
				slug: 'daily-2026-11-30',
				report_date: '2026-11-30'
			})
		).toBe('/briefings/2026-11-30/daily-2026-11-30');
		expect(
			briefingDetailPath({ kind: 'weekly_report', slug: 'weekly', report_date: '2026-11-22' })
		).toBe('/briefings/2026-11-22/weekly');
		expect(
			briefingDetailPath({
				kind: 'weekly_report',
				slug: 'weekly-2026-w48',
				report_date: '2026-11-29'
			})
		).toBe('/briefings/2026-11-29/weekly-2026-w48');
	});
	it('상세 경로: 다른 종류·날짜 아님·slug 형식 밖이면 null', () => {
		expect(
			briefingDetailPath({ kind: 'equity_analysis', slug: 'googl', report_date: '2026-11-20' })
		).toBeNull();
		expect(
			briefingDetailPath({ kind: 'daily_brief', slug: 'daily', report_date: '2026-02-30' })
		).toBeNull();
		for (const slug of ['', 'Daily', '../x', 'a--b', '-a', 'a'.repeat(81), null])
			expect(
				briefingDetailPath({ kind: 'daily_brief', slug, report_date: '2026-11-20' })
			).toBeNull();
		expect(isReportSlug('a'.repeat(80))).toBe(true);
	});
	it('예전 주소 폴백: daily 먼저, 없으면 가장 최근에 고친 일간, 주간은 안 고름', () => {
		const r = (slug: string, updated_at: string | null, kind = 'daily_brief') => ({
			kind,
			slug,
			updated_at
		});
		expect(
			pickDailyForDate([
				r('daily-2026-11-30', '2026-11-30T09:00:00Z'),
				r('daily', '2026-11-01T00:00:00Z')
			])?.slug
		).toBe('daily');
		expect(
			pickDailyForDate([
				r('daily-a', '2026-11-30T08:00:00Z'),
				r('daily-b', '2026-11-30T09:00:00Z'),
				r('weekly', '2026-12-01T00:00:00Z', 'weekly_report')
			])?.slug
		).toBe('daily-b');
		// 시각이 같으면 결정적으로 같은 것을 고른다
		const tie = [r('daily-a', null), r('daily-b', null)];
		expect(pickDailyForDate(tie)?.slug).toBe(pickDailyForDate(tie.toReversed())?.slug);
		expect(pickDailyForDate([r('weekly', null, 'weekly_report')])).toBeNull();
		expect(pickDailyForDate([])).toBeNull();
	});
	it('[slug] 주소: 같은 날 같은 slug가 일간·주간 둘 다면 일간', () => {
		const rows = [
			{ kind: 'weekly_report', slug: 'x' },
			{ kind: 'daily_brief', slug: 'x' }
		];
		expect(pickBySlug(rows, 'x')?.kind).toBe('daily_brief');
		expect(pickBySlug(rows, 'y')).toBeNull();
	});
	it('이전·다음: 같은 종류끼리, 목록 순서(날짜↓·slug↑), 자기 자신 제외', () => {
		const d = (report_date: string, slug = 'daily', kind = 'daily_brief') => ({
			kind,
			slug,
			report_date
		});
		const cur = d('2026-11-25');
		const cands = [
			d('2026-11-30', 'daily-2026-11-30'),
			d('2026-11-29', 'weekly-2026-w48', 'weekly_report'),
			d('2026-11-25'),
			d('2026-11-24'),
			d('2026-11-23')
		];
		const { prev, next } = adjacentBriefings(cur, cands);
		expect(prev?.report_date).toBe('2026-11-24');
		expect(next?.slug).toBe('daily-2026-11-30'); // 주간(11-29)은 건너뜀
		// 같은 날짜 두 건: slug 순서로 이어진다
		const a = d('2026-11-30', 'daily');
		const b = d('2026-11-30', 'daily-2026-11-30');
		expect(adjacentBriefings(a, [a, b]).prev).toEqual(b);
		expect(adjacentBriefings(b, [a, b]).next).toEqual(a);
		// 끝: 없는 쪽은 null
		expect(adjacentBriefings(d('2026-11-30', 'daily-2026-11-30'), cands).next).toBeNull();
		expect(adjacentBriefings(d('2026-11-23'), cands).prev).toBeNull();
		// 주간은 주간끼리
		const w = d('2026-11-29', 'weekly-2026-w48', 'weekly_report');
		const wk = adjacentBriefings(w, [...cands, d('2026-11-22', 'weekly', 'weekly_report')]);
		expect(wk.prev?.slug).toBe('weekly');
		expect(wk.next).toBeNull();
		expect(compareBriefingDesc(d('2026-11-30'), d('2026-11-29'))).toBeLessThan(0);
	});
	it('groupByMonth: 순서를 지키며 월로 묶는다', () => {
		const g = groupByMonth([
			{ report_date: '2026-11-20' },
			{ report_date: '2026-11-03' },
			{ report_date: '2026-10-31' }
		]);
		expect(g.map((x) => [x.month, x.label, x.items.length])).toEqual([
			['2026-11', '2026년 11월', 2],
			['2026-10', '2026년 10월', 1]
		]);
	});
});
