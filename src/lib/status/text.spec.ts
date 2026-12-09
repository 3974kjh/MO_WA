import { describe, expect, it } from 'vitest';
import type { HomeStatusBlock, StatusLine } from './model';
import { dateTimeText, lineDetails, marksText, summaryText, timeText } from './text';

const line = (o: Partial<StatusLine> = {}): StatusLine => ({
	key: 'feed',
	state: 'arrived',
	at: null,
	last: null,
	counts: null,
	marks: [],
	notes: [],
	alerts: null,
	issues: [],
	inProgress: false,
	...o
});

describe('시각', () => {
	it('KST로 보인다(UTC가 아니라)', () => {
		expect(timeText('2026-12-09T09:21:00Z')).toBe('18:21');
		expect(timeText('2026-12-09T15:05:00Z')).toBe('00:05');
		expect(dateTimeText('2026-12-09T09:21:00Z')).toBe('12/9 18:21');
	});
	it('없거나 깨진 값은 빈 문자열', () => {
		expect(timeText(null)).toBe('');
		expect(timeText('nope')).toBe('');
		expect(dateTimeText('nope')).toBe('');
	});
});

describe('marksText', () => {
	it('대체값과 추정값을 나눠 쓰고 출처는 한 번만', () => {
		expect(
			marksText([
				{ k: 'GOOGL', q: 'fallback', s: 'yahoo_chart' },
				{ k: 'QBTS', q: 'fallback', s: 'yahoo_chart' },
				{ k: 'SGOV', q: 'estimated' }
			])
		).toEqual(['대체값 GOOGL·QBTS (출처 yahoo_chart)', '추정값 SGOV']);
		expect(marksText([])).toEqual([]);
	});
});

describe('lineDetails', () => {
	it('B4: 오늘 알림 n건은 대체값 뒤·메모 앞, 모르면(옛 요약) 안 보인다', () => {
		expect(
			lineDetails(line({ marks: [{ k: 'GOOGL', q: 'fallback' }], notes: ['메모'], alerts: 2 }))
		).toEqual(['대체값 GOOGL', '오늘 알림 2건', '메모: 메모']);
		expect(lineDetails(line({ alerts: 0 }))).toEqual(['오늘 알림 0건']);
		expect(lineDetails(line({ alerts: null }))).toEqual([]);
	});
	it('시세: 건수 · 대체값 · 메모 순', () => {
		expect(
			lineDetails(
				line({
					counts: { done: 7, total: 8 },
					marks: [{ k: 'GOOGL', q: 'fallback', s: 'y' }],
					notes: ['Yahoo 4일째 실패']
				})
			)
		).toEqual(['가격 7/8종목', '대체값 GOOGL (출처 y)', '메모: Yahoo 4일째 실패']);
	});
	it('실패 이유: 거부·오류·미완료·자산 기록', () => {
		expect(
			lineDetails(
				line({ state: 'failed', issues: [{ kind: 'rejected', n: 2, rules: ['R-FEED-07'] }] })
			)
		).toEqual(['피드가 거부됐어요 2건 (R-FEED-07)']);
		expect(
			lineDetails(line({ key: 'realestate', issues: [{ kind: 'incomplete', n: 1, rules: [] }] }))
		).toEqual(['시작했지만 완료 표시가 없어요']);
		expect(
			lineDetails(line({ issues: [{ kind: 'snapshot', n: 1, rules: ['R-FEED-35'] }] }))
		).toEqual(['자산 기록은 실패했어요 (R-FEED-35)']);
		expect(lineDetails(line({ issues: [{ kind: 'error', n: 1, rules: [] }] }))).toEqual([
			'호출 오류 1건'
		]);
	});
	it('부동산: 완료 수 · 진행 중, 오늘 것이 없으면 마지막 도착', () => {
		expect(
			lineDetails(
				line({
					key: 'realestate',
					state: 'waiting',
					counts: { done: 1, total: 2 },
					inProgress: true
				})
			)
		).toEqual(['1/2 완료', '동기화가 진행 중이에요']);
		expect(lineDetails(line({ state: 'late', last: '2026-12-08T09:00:00Z' }))).toEqual([
			'마지막 도착 12/8 18:00'
		]);
		// 오늘 도착했으면 마지막 도착은 보이지 않는다
		expect(lineDetails(line({ at: '2026-12-09T09:00:00Z', last: '2026-12-08T09:00:00Z' }))).toEqual(
			[]
		);
	});
});

describe('summaryText', () => {
	const block = (
		lines: Partial<StatusLine>[],
		marked = 0,
		total = lines.length,
		arrived = 0
	): HomeStatusBlock => ({
		today: '2026-12-09',
		lines: lines.map((l) => line(l)),
		summary: { arrived, total, tone: 'ok', marked },
		statusError: null
	});
	it('도착 수만', () => {
		expect(summaryText(block([{}, {}, {}], 0, 3, 3))).toBe('오늘 데이터 3/3 도착');
	});
	it('가장 나쁜 줄(실패 > 늦음)과 대체값·추정값 수를 따로 덧붙인다', () => {
		const marks = [
			{ k: 'GOOGL', q: 'fallback' as const },
			{ k: 'QBTS', q: 'fallback' as const },
			{ k: 'SGOV', q: 'estimated' as const }
		];
		expect(
			summaryText(
				block(
					[
						{ key: 'briefing', state: 'late' },
						{ key: 'feed', state: 'failed', marks }
					],
					3,
					3,
					1
				)
			)
		).toBe('오늘 데이터 1/3 도착 · 시세 피드 실패 · 대체값 2 · 추정값 1');
		expect(
			summaryText(block([{ key: 'feed', marks: [{ k: 'SGOV', q: 'estimated' }] }], 1, 1, 1))
		).toBe('오늘 데이터 1/1 도착 · 추정값 1');
		expect(summaryText(block([{ key: 'realestate', state: 'late' }], 0, 3, 2))).toBe(
			'오늘 데이터 2/3 도착 · 부동산 동기화 늦음'
		);
	});
	it('예정이 없으면 그 사실만', () => {
		expect(summaryText(block([{ state: 'none' }], 0, 0, 0))).toBe(
			'오늘 도착 예정인 데이터가 없어요'
		);
	});
});
