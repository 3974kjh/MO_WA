/**
 * B2 오늘 데이터 도착 현황판 — 판정(순수 함수). 서버(homeBlocks)가 읽은 기존 기록만 입력으로 받는다:
 * reports(일간 브리핑), mcp_audit_log(시세 피드·부동산 도구 호출), re_sync_runs(부동산 동기화 완료).
 * 새 테이블·DB 열 없음. 날짜·시각은 모두 KST(UTC+9, 서머타임 없음).
 */

/** 늦음 기준과 정책(나중에 바꾸기 쉽게 여기 한 곳에만 둔다). 시각은 KST 24시간 'HH:MM'. */
export const DATA_STATUS_RULES = {
	briefing: {
		/** 이 시각이 지나도 오늘 브리핑이 없으면 '늦음' */
		lateAtKst: '20:00',
		/** true면 주말·KRX 휴장일에는 브리핑도 '예정 없음'(도착했으면 도착으로 보인다) */
		skipNonTradingDays: true
	},
	feed: {
		/** 이 시각이 지나도 오늘 시세 피드가 없으면 '늦음'. 주말·KRX 휴장일은 '예정 없음' */
		lateAtKst: '20:00',
		/** 한 번에 오는 가격 종목 수(FEED_TICKERS) — 이보다 적게 도착하면 '일부' */
		expectedPrices: 8
	},
	realestate: {
		/** 평일(KRX 영업일) 이 시각이 지나도 오늘 동기화가 끝나지 않았으면 '늦음' */
		lateAtKst: '10:00',
		/** 동기화를 시작했는데(쓰기 성공) 마지막 쓰기 뒤 이 분이 지나도 완료 표시가 없으면 '실패(미완료)' */
		incompleteAfterMin: 60,
		/** 완료 표시가 필요한 category 수(complexes·subscriptions) */
		categories: 2
	}
} as const;

export type StatusKey = 'briefing' | 'feed' | 'realestate';
/**
 * arrived 도착 · partial 일부(시세 가격이 기대 종목 수보다 적음) · waiting 아직(기준 시각 전)
 * late 늦음 · failed 실패 · none 예정 없음(주말·휴장)
 */
export type StatusState = 'arrived' | 'partial' | 'waiting' | 'late' | 'failed' | 'none';

export type QualityMark = { k: string; q: 'fallback' | 'estimated'; s?: string };

export type StatusIssue = {
	/** rejected 피드 거부 · error 도구 오류 · incomplete 동기화 미완료 · snapshot 자산 기록 실패 */
	kind: 'rejected' | 'error' | 'incomplete' | 'snapshot';
	n: number;
	/** 관련 규칙 번호(최대 5개, 예: R-FEED-07) */
	rules: string[];
};

export type StatusLine = {
	key: StatusKey;
	state: StatusState;
	/** 오늘 도착(완료)한 시각(ISO). 없으면 null */
	at: string | null;
	/** 오늘 것이 없을 때 가장 최근에 도착한 시각(ISO). 안내용 */
	last: string | null;
	/** 건수(시세: 가격 종목 수 / 부동산: 완료한 category 수). 모르면 null */
	counts: { done: number; total: number } | null;
	/** 시세 피드의 대체·추정 표시 항목(없으면 빈 배열) */
	marks: QualityMark[];
	/** 시세 피드의 사정 메모 */
	notes: string[];
	/** B4: 오늘 피드 뒤 나간 감시가·목표가 알림 수. 옛 요약(al 없음)이면 null */
	alerts: number | null;
	issues: StatusIssue[];
	/** 부동산: 동기화가 시작됐지만 아직 끝나지 않음 */
	inProgress: boolean;
};

export type StatusSummary = {
	/** 예정된 줄 중 도착(arrived·partial)한 수 */
	arrived: number;
	/** 오늘 예정된 줄 수(none 제외) */
	total: number;
	/** 가장 나쁜 상태: failed > late > waiting > ok */
	tone: 'ok' | 'waiting' | 'late' | 'failed';
	/** 대체·추정으로 표시된 항목 수 */
	marked: number;
};

export type HomeStatusBlock = {
	/** 판정 기준 날짜(KST) */
	today: string;
	lines: StatusLine[];
	summary: StatusSummary;
	statusError: string | null;
};

/* ---------------------------------- 입력 ---------------------------------- */

export type BriefInput = { report_date: string; created_at: string } | null;

export type AuditWarning = { rule?: unknown; message?: unknown };

export type FeedAuditInput = {
	created_at: string;
	result: string;
	error_code: string | null;
	rule_ids: readonly string[];
	warnings: unknown;
};

export type ReRunInput = { category: string; as_of: string; completed_at: string };

export type ReAuditInput = {
	created_at: string;
	tool: string;
	result: string;
	rule_ids: readonly string[];
	/** affected_ids 배열 길이(0이면 dry_run·검사만) */
	wrote: number;
};

export type StatusInput = {
	now: number;
	/** 오늘이 KRX 영업일(주말·휴장 아님)인지 — 호출부가 marketCalendar로 계산 */
	scheduled: boolean;
	brief: BriefInput;
	feed: readonly FeedAuditInput[];
	reRuns: readonly ReRunInput[];
	reAudit: readonly ReAuditInput[];
};

/* ---------------------------------- 시간 ---------------------------------- */

const KST_MS = 9 * 3600_000;

export function kstDay(ms: number): string {
	return new Date(ms + KST_MS).toISOString().slice(0, 10);
}

/** KST 자정부터 지난 분 */
export function kstMinutes(ms: number): number {
	const d = new Date(ms + KST_MS);
	return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function parseHm(hm: string): number {
	const [h = '0', m = '0'] = hm.split(':');
	return Number(h) * 60 + Number(m);
}

const toMs = (iso: string): number => Date.parse(iso);

/* ---------------------------------- 피드 요약 읽기 ---------------------------------- */

export type FeedNote = {
	feed_date: string;
	prices: number;
	inds: number;
	fb: QualityMark[];
	notes: string[];
	/** B4 오늘 알림 수(없으면 null) */
	al: number | null;
};

/** warnings에서 R-FEED-36 요약(JSON)을 읽는다. 없거나 깨졌으면 null(옛 행). */
export function parseFeedNote(warnings: unknown): FeedNote | null {
	if (!Array.isArray(warnings)) return null;
	for (const w of warnings as AuditWarning[]) {
		if (!w || w.rule !== 'R-FEED-36' || typeof w.message !== 'string') continue;
		try {
			const j = JSON.parse(w.message) as Partial<FeedNote> & { v?: number };
			if (j.v !== 1 || typeof j.feed_date !== 'string') return null;
			const fb = Array.isArray(j.fb)
				? j.fb.filter(
						(m): m is QualityMark =>
							!!m &&
							typeof m.k === 'string' &&
							(m.q === 'fallback' || m.q === 'estimated') &&
							(m.s === undefined || typeof m.s === 'string')
					)
				: [];
			const notes = Array.isArray(j.notes) ? j.notes.filter((n) => typeof n === 'string') : [];
			return {
				feed_date: j.feed_date,
				prices: typeof j.prices === 'number' ? j.prices : 0,
				inds: typeof j.inds === 'number' ? j.inds : 0,
				fb,
				notes,
				al:
					typeof j.al === 'number' && Number.isInteger(j.al) && j.al >= 0 && j.al <= 999
						? j.al
						: null
			};
		} catch {
			return null;
		}
	}
	return null;
}

function hasWarning(warnings: unknown, rule: string): boolean {
	return Array.isArray(warnings) && (warnings as AuditWarning[]).some((w) => w?.rule === rule);
}

/** 실제로 쓴 성공 호출인지(R-FEED-30 요약이 dry_run=false). dry_run 성공은 도착이 아니다. */
export function isLiveOk(r: Pick<FeedAuditInput, 'result' | 'warnings'>): boolean {
	if (r.result !== 'ok' || !Array.isArray(r.warnings)) return false;
	return (r.warnings as AuditWarning[]).some(
		(w) =>
			w?.rule === 'R-FEED-30' &&
			typeof w.message === 'string' &&
			w.message.startsWith('dry_run=false')
	);
}

const uniq = (xs: readonly string[], max = 5): string[] => [...new Set(xs)].slice(0, max);

const emptyLine = (key: StatusKey): StatusLine => ({
	key,
	state: 'waiting',
	at: null,
	last: null,
	counts: null,
	marks: [],
	notes: [],
	alerts: null,
	issues: [],
	inProgress: false
});

/* ---------------------------------- 줄별 판정 ---------------------------------- */

export function judgeBriefing(input: StatusInput): StatusLine {
	const line = emptyLine('briefing');
	const today = kstDay(input.now);
	const b = input.brief;
	if (b && b.report_date >= today) {
		return { ...line, state: 'arrived', at: b.created_at };
	}
	line.last = b?.created_at ?? null;
	const r = DATA_STATUS_RULES.briefing;
	if (r.skipNonTradingDays && !input.scheduled) return { ...line, state: 'none' };
	return { ...line, state: kstMinutes(input.now) >= parseHm(r.lateAtKst) ? 'late' : 'waiting' };
}

export function judgeFeed(input: StatusInput): StatusLine {
	const line = emptyLine('feed');
	const today = kstDay(input.now);
	const rows = [...input.feed].sort((a, b) => toMs(b.created_at) - toMs(a.created_at));
	const live = rows.filter(isLiveOk).map((r) => ({ r, note: parseFeedNote(r.warnings) }));
	// 도착한 날: 요약의 feed_date, 옛 행(요약 없음)은 호출한 날(KST)
	const dayOf = (x: { r: FeedAuditInput; note: FeedNote | null }) =>
		x.note?.feed_date ?? kstDay(toMs(x.r.created_at));
	const todays = live.find((x) => dayOf(x) === today) ?? null;
	const previous = live.find((x) => dayOf(x) < today) ?? null;
	line.last = previous?.r.created_at ?? null;

	if (todays) {
		const n = todays.note;
		const done = n?.prices ?? null;
		const total = DATA_STATUS_RULES.feed.expectedPrices;
		const issues: StatusIssue[] = [];
		if (hasWarning(todays.r.warnings, 'R-FEED-35'))
			issues.push({ kind: 'snapshot', n: 1, rules: ['R-FEED-35'] });
		return {
			...line,
			state: done !== null && done < total ? 'partial' : 'arrived',
			at: todays.r.created_at,
			counts: done !== null ? { done, total } : null,
			marks: n?.fb ?? [],
			notes: n?.notes ?? [],
			alerts: n?.al ?? null,
			issues
		};
	}
	if (!input.scheduled) return { ...line, state: 'none' };

	const failed = rows.filter((r) => r.result !== 'ok' && kstDay(toMs(r.created_at)) === today);
	if (failed.length > 0) {
		return {
			...line,
			state: 'failed',
			issues: [
				{
					kind: failed.some((r) => r.rule_ids.some((id) => id.startsWith('R-FEED')))
						? 'rejected'
						: 'error',
					n: failed.length,
					rules: uniq(failed.flatMap((r) => [...r.rule_ids]))
				}
			]
		};
	}
	return {
		...line,
		state: kstMinutes(input.now) >= parseHm(DATA_STATUS_RULES.feed.lateAtKst) ? 'late' : 'waiting'
	};
}

const RE_SYNC_CATS = ['complexes', 'subscriptions'] as const;
export const RE_SYNC_TOOLS = [
	'upsert_re_complexes',
	'upsert_re_subscriptions',
	'complete_re_sync'
] as const;

export function judgeRealestate(input: StatusInput): StatusLine {
	const line = emptyLine('realestate');
	const today = kstDay(input.now);
	const r = DATA_STATUS_RULES.realestate;
	const doneRuns = RE_SYNC_CATS.map((c) => {
		const runs = input.reRuns.filter((x) => x.category === c);
		return runs.sort((a, b) => b.as_of.localeCompare(a.as_of))[0] ?? null;
	});
	const todayRuns = doneRuns.filter((x): x is ReRunInput => !!x && x.as_of >= today);
	const lastRun = [...input.reRuns].sort((a, b) => toMs(b.completed_at) - toMs(a.completed_at))[0];
	line.last = lastRun && lastRun.as_of < today ? lastRun.completed_at : null;
	const counts = { done: todayRuns.length, total: r.categories };

	if (todayRuns.length >= r.categories) {
		const at = todayRuns.map((x) => x.completed_at).sort((a, b) => toMs(b) - toMs(a))[0] ?? null;
		return { ...line, state: 'arrived', at, counts };
	}
	if (!input.scheduled) return { ...line, state: 'none' };

	const mine = input.reAudit.filter(
		(a) =>
			(RE_SYNC_TOOLS as readonly string[]).includes(a.tool) && kstDay(toMs(a.created_at)) === today
	);
	const errors = mine.filter((a) => a.result !== 'ok');
	const writes = mine.filter((a) => a.result === 'ok' && a.wrote > 0);
	const newest = (xs: readonly ReAuditInput[]) =>
		xs.map((a) => toMs(a.created_at)).sort((x, y) => y - x)[0];
	const lastWrite = newest(writes);
	const lastError = newest(errors);
	const stale = lastWrite !== undefined && input.now - lastWrite >= r.incompleteAfterMin * 60_000;

	// 마지막 오류가 마지막 쓰기보다 새로우면(또는 쓴 게 없으면) 실패. 오류 뒤에 다시 쓰기가 이어졌으면 진행 중으로 본다.
	if (lastError !== undefined && (lastWrite === undefined || lastError > lastWrite)) {
		return {
			...line,
			state: 'failed',
			counts,
			issues: [
				{ kind: 'error', n: errors.length, rules: uniq(errors.flatMap((a) => [...a.rule_ids])) }
			]
		};
	}
	if (writes.length > 0 && stale) {
		return {
			...line,
			state: 'failed',
			counts,
			issues: [{ kind: 'incomplete', n: 1, rules: [] }]
		};
	}
	const inProgress = writes.length > 0;
	return {
		...line,
		state: kstMinutes(input.now) >= parseHm(r.lateAtKst) ? 'late' : 'waiting',
		counts,
		inProgress
	};
}

/* ---------------------------------- 전체 ---------------------------------- */

export function summarize(lines: readonly StatusLine[]): StatusSummary {
	const sched = lines.filter((l) => l.state !== 'none');
	const arrived = sched.filter((l) => l.state === 'arrived' || l.state === 'partial').length;
	const tone: StatusSummary['tone'] = sched.some((l) => l.state === 'failed')
		? 'failed'
		: sched.some((l) => l.state === 'late')
			? 'late'
			: sched.some((l) => l.state === 'waiting' || l.state === 'partial')
				? 'waiting'
				: 'ok';
	const marked = lines.reduce((n, l) => n + l.marks.length, 0);
	return { arrived, total: sched.length, tone, marked };
}

export function judgeStatus(input: StatusInput): HomeStatusBlock {
	const lines = [judgeBriefing(input), judgeFeed(input), judgeRealestate(input)];
	return { today: kstDay(input.now), lines, summary: summarize(lines), statusError: null };
}
