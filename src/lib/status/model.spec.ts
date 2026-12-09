import { describe, expect, it } from 'vitest';
import {
	DATA_STATUS_RULES,
	judgeBriefing,
	judgeFeed,
	judgeRealestate,
	judgeStatus,
	kstDay,
	kstMinutes,
	parseFeedNote,
	summarize,
	type FeedAuditInput,
	type ReAuditInput,
	type StatusInput
} from './model';

const T = (hm: string, day = '2026-12-09') => Date.parse(`${day}T${hm}:00+09:00`);
const iso = (hm: string, day = '2026-12-09') => new Date(T(hm, day)).toISOString();

const note = (o: Partial<Record<string, unknown>> = {}) =>
	JSON.stringify({
		v: 1,
		feed_date: '2026-12-09',
		feed_id: 'fm-20261209-1',
		prices: 8,
		inds: 5,
		fb: [],
		notes: [],
		...o
	});

function feedOk(
	hm: string,
	over: Partial<Record<string, unknown>> | null = {},
	day = '2026-12-09'
) {
	const warnings: unknown[] = [{ rule: 'R-FEED-30', message: 'dry_run=false ok=true insert=13' }];
	if (over)
		warnings.push({
			rule: 'R-FEED-36',
			field: 'quality',
			message: note({ feed_date: day, ...over })
		});
	return {
		created_at: iso(hm, day),
		result: 'ok',
		error_code: null,
		rule_ids: [],
		warnings
	} satisfies FeedAuditInput;
}
const feedDry = (hm: string): FeedAuditInput => ({
	created_at: iso(hm),
	result: 'ok',
	error_code: null,
	rule_ids: [],
	warnings: [{ rule: 'R-FEED-30', message: 'dry_run=true ok=true insert=13' }]
});
const feedErr = (hm: string, rules: string[] = ['R-FEED-07']): FeedAuditInput => ({
	created_at: iso(hm),
	result: 'error',
	error_code: 'VALIDATION',
	rule_ids: rules,
	warnings: []
});

const base = (over: Partial<StatusInput> = {}): StatusInput => ({
	now: T('12:00'),
	scheduled: true,
	brief: null,
	feed: [],
	reRuns: [],
	reAudit: [],
	...over
});

describe('시간 도우미', () => {
	it('KST 날짜·분 (UTC 자정 전후)', () => {
		expect(kstDay(Date.parse('2026-12-09T15:00:00Z'))).toBe('2026-12-10');
		expect(kstDay(Date.parse('2026-12-09T14:59:00Z'))).toBe('2026-12-09');
		expect(kstMinutes(Date.parse('2026-12-09T11:05:00Z'))).toBe(20 * 60 + 5);
	});
	it('늦음 기준은 상수 한 곳에 모여 있다', () => {
		expect(DATA_STATUS_RULES.briefing.lateAtKst).toBe('20:00');
		expect(DATA_STATUS_RULES.feed.lateAtKst).toBe('20:00');
		expect(DATA_STATUS_RULES.realestate.lateAtKst).toBe('10:00');
	});
});

describe('브리핑', () => {
	const brief = { report_date: '2026-12-09', created_at: iso('18:10') };
	it('오늘 날짜 브리핑이 있으면 도착(시각 포함)', () => {
		expect(judgeBriefing(base({ brief }))).toMatchObject({ state: 'arrived', at: iso('18:10') });
	});
	it('없으면 20:00 전엔 대기, 그 시각부터 늦음', () => {
		expect(judgeBriefing(base({ now: T('19:59') })).state).toBe('waiting');
		expect(judgeBriefing(base({ now: T('20:00') })).state).toBe('late');
		expect(judgeBriefing(base({ now: T('23:30') })).state).toBe('late');
	});
	it('어제 브리핑은 오늘 것이 아니다(마지막 도착으로만 보임)', () => {
		const old = { report_date: '2026-12-08', created_at: iso('18:00', '2026-12-08') };
		expect(judgeBriefing(base({ brief: old, now: T('21:00') }))).toMatchObject({
			state: 'late',
			at: null,
			last: old.created_at
		});
	});
	it('주말·휴장일은 예정 없음, 그래도 도착했으면 도착', () => {
		expect(judgeBriefing(base({ scheduled: false, now: T('21:00') })).state).toBe('none');
		expect(judgeBriefing(base({ scheduled: false, brief })).state).toBe('arrived');
	});
});

describe('시세 피드', () => {
	it('오늘 도착: 시각·건수, 표시 칸이 없으면 대체값 없음(옛 클라이언트)', () => {
		const l = judgeFeed(base({ feed: [feedOk('17:50')] }));
		expect(l).toMatchObject({
			state: 'arrived',
			at: iso('17:50'),
			counts: { done: 8, total: 8 },
			marks: [],
			notes: []
		});
	});
	it('R-FEED-36 요약이 없는 옛 성공 행은 호출한 날로 판정하고 건수는 모른다', () => {
		const l = judgeFeed(base({ feed: [feedOk('17:50', null)] }));
		expect(l).toMatchObject({ state: 'arrived', counts: null, marks: [] });
	});
	it('dry_run 성공은 도착이 아니다', () => {
		expect(judgeFeed(base({ feed: [feedDry('17:00')], now: T('18:00') })).state).toBe('waiting');
	});
	it('가격이 기대 종목 수보다 적으면 일부', () => {
		const l = judgeFeed(base({ feed: [feedOk('17:50', { prices: 7 })] }));
		expect(l).toMatchObject({ state: 'partial', counts: { done: 7, total: 8 } });
	});
	it('대체값·추정값·메모가 요약에서 그대로 나온다', () => {
		const fb = [
			{ k: 'GOOGL', q: 'fallback', s: 'yahoo_chart' },
			{ k: 'SGOV', q: 'estimated' }
		];
		const l = judgeFeed(base({ feed: [feedOk('17:50', { fb, notes: ['사정'] })] }));
		expect(l.marks).toEqual(fb);
		expect(l.notes).toEqual(['사정']);
	});
	it('자산 기록 실패(R-FEED-35)는 도착으로 보이되 이슈로 남는다', () => {
		const row = feedOk('17:50');
		(row.warnings as unknown[]).push({ rule: 'R-FEED-35', message: 'portfolio snapshot ...' });
		const l = judgeFeed(base({ feed: [row] }));
		expect(l.state).toBe('arrived');
		expect(l.issues).toEqual([{ kind: 'snapshot', n: 1, rules: ['R-FEED-35'] }]);
	});
	it('오늘 거부된 호출만 있으면 실패(규칙 번호·건수), 시각과 무관하게', () => {
		const l = judgeFeed(
			base({
				feed: [feedErr('09:00', ['R-FEED-07']), feedErr('09:05', ['R-FEED-08'])],
				now: T('09:30')
			})
		);
		expect(l.state).toBe('failed');
		expect(l.issues).toHaveLength(1);
		expect(l.issues[0]).toMatchObject({ kind: 'rejected', n: 2 });
		expect([...l.issues[0]!.rules].sort()).toEqual(['R-FEED-07', 'R-FEED-08']);
	});
	it('거부 뒤 성공하면 도착(실패는 지워진다)', () => {
		const l = judgeFeed(base({ feed: [feedErr('17:00'), feedOk('17:20')] }));
		expect(l.state).toBe('arrived');
		expect(l.issues).toEqual([]);
	});
	it('아무것도 없으면 20:00 전엔 대기, 그 시각부터 늦음', () => {
		expect(judgeFeed(base({ now: T('19:59') })).state).toBe('waiting');
		expect(judgeFeed(base({ now: T('20:00') })).state).toBe('late');
	});
	it('주말·휴장일은 예정 없음(마지막 도착을 알려 준다), 호출이 왔으면 도착', () => {
		const fri = feedOk('17:40', {}, '2026-12-04');
		const none = judgeFeed(base({ scheduled: false, now: T('21:00', '2026-12-05'), feed: [fri] }));
		expect(none).toMatchObject({ state: 'none', last: fri.created_at });
		const sat = feedOk('10:00', { feed_date: '2026-12-05' }, '2026-12-05');
		expect(
			judgeFeed(base({ scheduled: false, now: T('21:00', '2026-12-05'), feed: [sat] })).state
		).toBe('arrived');
	});
	it('어제 날짜(feed_date) 피드가 오늘 새벽에 와도 오늘 도착이 아니다', () => {
		const yest = feedOk('02:00', { feed_date: '2026-12-08' }, '2026-12-09');
		expect(judgeFeed(base({ feed: [yest], now: T('09:00') })).state).toBe('waiting');
	});
	it('자정 넘어 호출된 오늘 날짜 피드(UTC로는 전날)도 오늘로 센다', () => {
		const late = feedOk('00:30', { feed_date: '2026-12-09' }, '2026-12-09');
		expect(judgeFeed(base({ feed: [late], now: T('08:00') })).state).toBe('arrived');
	});
});

describe('부동산 동기화', () => {
	const run = (category: string, as_of = '2026-12-09', hm = '09:20') => ({
		category,
		as_of,
		completed_at: iso(hm, as_of)
	});
	const audit = (
		tool: string,
		hm: string,
		result = 'ok',
		wrote = 1,
		rules: string[] = []
	): ReAuditInput => ({
		created_at: iso(hm),
		tool,
		result,
		rule_ids: rules,
		wrote
	});

	it('두 category가 오늘 완료면 도착(가장 늦은 완료 시각)', () => {
		const l = judgeRealestate(
			base({
				reRuns: [run('complexes', undefined, '09:10'), run('subscriptions', undefined, '09:25')]
			})
		);
		expect(l).toMatchObject({ state: 'arrived', at: iso('09:25'), counts: { done: 2, total: 2 } });
	});
	it('하나만 끝났으면 10:00 전엔 대기, 이후엔 늦음(건수 1/2)', () => {
		const reRuns = [run('complexes')];
		expect(judgeRealestate(base({ reRuns, now: T('09:59') }))).toMatchObject({
			state: 'waiting',
			counts: { done: 1, total: 2 }
		});
		expect(judgeRealestate(base({ reRuns, now: T('10:00') })).state).toBe('late');
	});
	it('어제 완료 기록만 있으면 오늘 것이 아니다(마지막 도착)', () => {
		const l = judgeRealestate(
			base({
				reRuns: [run('complexes', '2026-12-08'), run('subscriptions', '2026-12-08')],
				now: T('10:30')
			})
		);
		expect(l).toMatchObject({ state: 'late', at: null });
		expect(l.last).toBe(iso('09:20', '2026-12-08'));
	});
	it('주말·휴장일은 예정 없음', () => {
		expect(judgeRealestate(base({ scheduled: false, now: T('11:00') })).state).toBe('none');
	});
	it('오늘 도구 오류가 마지막이면 실패(규칙 번호)', () => {
		const l = judgeRealestate(
			base({
				now: T('09:40'),
				reAudit: [audit('complete_re_sync', '09:30', 'error', 0, ['R-RE-03'])]
			})
		);
		expect(l.state).toBe('failed');
		expect(l.issues).toEqual([{ kind: 'error', n: 1, rules: ['R-RE-03'] }]);
	});
	it('오류 뒤에 다시 쓰기가 이어지면 진행 중(대기/늦음), 완료 표시가 없다', () => {
		const l = judgeRealestate(
			base({
				now: T('09:40'),
				reAudit: [
					audit('complete_re_sync', '09:30', 'error', 0),
					audit('upsert_re_complexes', '09:35')
				]
			})
		);
		expect(l).toMatchObject({ state: 'waiting', inProgress: true });
	});
	it('쓰기를 시작했는데 60분 넘게 완료 표시가 없으면 실패(미완료)', () => {
		const reAudit = [audit('upsert_re_complexes', '09:00')];
		expect(judgeRealestate(base({ now: T('09:59'), reAudit }))).toMatchObject({
			state: 'waiting',
			inProgress: true
		});
		const l = judgeRealestate(base({ now: T('10:01'), reAudit }));
		expect(l.state).toBe('failed');
		expect(l.issues).toEqual([{ kind: 'incomplete', n: 1, rules: [] }]);
	});
	it('dry_run(쓴 것 없음)은 시작으로 세지 않는다', () => {
		const l = judgeRealestate(
			base({ now: T('11:00'), reAudit: [audit('upsert_re_complexes', '08:00', 'ok', 0)] })
		);
		expect(l).toMatchObject({ state: 'late', inProgress: false });
	});
	it('다른 도구·다른 날 기록은 무시', () => {
		const other: ReAuditInput = {
			...audit('upsert_re_market_stats', '09:00', 'error', 0),
			tool: 'upsert_re_market_stats'
		};
		const yday = {
			...audit('upsert_re_complexes', '09:00', 'error', 0),
			created_at: iso('09:00', '2026-12-08')
		};
		expect(judgeRealestate(base({ now: T('10:30'), reAudit: [other, yday] })).state).toBe('late');
	});
});

describe('전체 요약', () => {
	it('예정 없는 줄은 분모에서 빠진다(주말)', () => {
		const b = judgeStatus(base({ scheduled: false, now: T('12:00', '2026-12-12') }));
		expect(b.lines.map((l) => l.state)).toEqual(['none', 'none', 'none']);
		expect(b.summary).toEqual({ arrived: 0, total: 0, tone: 'ok', marked: 0 });
	});
	it('가장 나쁜 상태가 톤이 된다: 실패 > 늦음 > 대기 > 정상', () => {
		const mk = (states: string[]) =>
			summarize(states.map((s) => ({ ...judgeBriefing(base()), state: s }) as never)).tone;
		expect(mk(['arrived', 'waiting', 'late', 'failed'])).toBe('failed');
		expect(mk(['arrived', 'waiting', 'late'])).toBe('late');
		expect(mk(['arrived', 'waiting'])).toBe('waiting');
		expect(mk(['arrived', 'partial'])).toBe('waiting');
		expect(mk(['arrived', 'arrived'])).toBe('ok');
	});
	it('도착 수와 대체값 수', () => {
		const b = judgeStatus(
			base({
				now: T('20:30'),
				brief: { report_date: '2026-12-09', created_at: iso('18:00') },
				feed: [
					feedOk('17:50', {
						fb: [
							{ k: 'GOOGL', q: 'fallback', s: 'y' },
							{ k: 'QBTS', q: 'fallback' }
						]
					})
				],
				reRuns: [{ category: 'complexes', as_of: '2026-12-09', completed_at: iso('09:10') }]
			})
		);
		expect(b.summary).toEqual({ arrived: 2, total: 3, tone: 'late', marked: 2 });
		expect(b.today).toBe('2026-12-09');
	});
});

describe('parseFeedNote', () => {
	it('깨졌거나 버전이 다르면 null, 알 수 없는 값은 걸러낸다', () => {
		expect(parseFeedNote(null)).toBeNull();
		expect(parseFeedNote([{ rule: 'R-FEED-36', message: '{oops' }])).toBeNull();
		expect(
			parseFeedNote([{ rule: 'R-FEED-36', message: JSON.stringify({ v: 2, feed_date: 'x' }) }])
		).toBeNull();
		const n = parseFeedNote([
			{
				rule: 'R-FEED-36',
				message: JSON.stringify({
					v: 1,
					feed_date: '2026-12-09',
					prices: 3,
					inds: 1,
					fb: [{ k: 'A', q: 'fallback' }, { k: 'B', q: 'bogus' }, 5],
					notes: ['ok', 3]
				})
			}
		]);
		expect(n).toEqual({
			feed_date: '2026-12-09',
			prices: 3,
			inds: 1,
			fb: [{ k: 'A', q: 'fallback' }],
			notes: ['ok'],
			al: null
		});
	});
	it('B4: 오늘 알림 수(al)는 0 이상 정수만 읽고, 이상한 값은 null', () => {
		const al = (v: unknown) => parseFeedNote([{ rule: 'R-FEED-36', message: note({ al: v }) }])!.al;
		expect(al(2)).toBe(2);
		expect(al(0)).toBe(0);
		expect(al(-1)).toBeNull();
		expect(al(1.5)).toBeNull();
		expect(al('3')).toBeNull();
		expect(al(undefined)).toBeNull();
	});
});

describe('B4 — 시세 줄의 오늘 알림 수', () => {
	it('오늘 가장 최근 성공 피드의 al을 쓴다(옛 요약은 null)', () => {
		expect(
			judgeFeed(base({ feed: [feedOk('17:50', { al: 1 }), feedOk('18:20', { al: 3 })] })).alerts
		).toBe(3);
		expect(judgeFeed(base({ feed: [feedOk('17:50')] })).alerts).toBeNull();
		expect(judgeFeed(base({ feed: [] })).alerts).toBeNull();
	});
});
