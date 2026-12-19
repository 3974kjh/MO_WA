/**
 * §35 쌓인 기록(점검 기록 · 저장·변경 이력) 포맷 및 스냅샷 변경 요약 순수 함수.
 */
import type { GoalPlanCheckKind } from '$lib/server/repo/goalPlanChecks.repo';
import type { ThesisItem } from './thesis';

export interface GoalCheckHistoryItem {
	id: number;
	planVersion: number;
	asOf: string;
	kind: GoalPlanCheckKind;
	kindLabel: string;
	sourceLabel: 'AI 점검' | '직접 점검';
	summary: string;
	note: string | null;
	/** 기록 시각(created_at) KST 'YYYY-MM-DD HH:MM' */
	createdAtKst: string;
	/** goal_plan_checks.result 원본(jsonb 객체, 저장 상한 8192B) — 전체 보기에서 구조화 상세로 표시 */
	result: Record<string, unknown>;
}

export interface GoalRevisionHistoryItem {
	id: number;
	version: number;
	createdAt: string;
	createdAtKst: string;
	summary: string;
	reason: string | null;
	hasJournalEntry: boolean;
}

export interface GoalHistoryPayload {
	status: 'ready' | 'unavailable';
	planId: string;
	checks: {
		items: GoalCheckHistoryItem[];
		total: number;
		hasMore: boolean;
	};
	revisions: {
		items: GoalRevisionHistoryItem[];
		total: number;
		hasMore: boolean;
	};
	thesisItems: ThesisItem[];
}

const KST_DT = new Intl.DateTimeFormat('ko-KR', {
	timeZone: 'Asia/Seoul',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

const KST_DATE = new Intl.DateTimeFormat('ko-KR', {
	timeZone: 'Asia/Seoul',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

/** ISO 타임스탬프 → KST 'YYYY-MM-DD HH:MM' */
export function formatKstDateTime(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
	const parts = Object.fromEntries(KST_DT.formatToParts(d).map((p) => [p.type, p.value]));
	return parts.year + '-' + parts.month + '-' + parts.day + ' ' + parts.hour + ':' + parts.minute;
}

/** 카드용 짧은 날짜: 같은 해면 MM/DD, 다른 해면 YY/MM/DD */
export function formatCardShortDate(isoOrYmd: string, todayYmd: string): string {
	const refYear = todayYmd.slice(0, 4);
	const ymd = /^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd)
		? isoOrYmd
		: (() => {
				const d = new Date(isoOrYmd);
				if (Number.isNaN(d.getTime())) return isoOrYmd.slice(0, 10);
				const parts = Object.fromEntries(KST_DATE.formatToParts(d).map((p) => [p.type, p.value]));
				return parts.year + '-' + parts.month + '-' + parts.day;
			})();
	const y = ymd.slice(0, 4);
	const md = ymd.slice(5, 7) + '/' + ymd.slice(8, 10);
	return y && refYear && y !== refYear ? y.slice(2) + '/' + md : md;
}

export function formatCheckKind(kind: GoalPlanCheckKind): string {
	if (kind === 'daily') return '일일 점검';
	if (kind === 'thesis') return '분기 논지 점검';
	return '급락 비교';
}

/** result JSON에서 사람이 읽을 한 줄 요약을 뽑고, 없으면 note 첫 줄을 쓴다 */
export function extractCheckSummary(
	result: Record<string, unknown> | null | undefined,
	note: string | null | undefined
): string {
	if (result && typeof result === 'object') {
		for (const key of ['summary', 'verdict', 'message', 'headline', 'label', 'text']) {
			const v = result[key];
			if (typeof v === 'string' && v.trim()) return v.trim();
		}
		if (typeof result.action === 'string' && result.action.trim()) {
			const verdict =
				result.verdict === 'keep' ? '유지' : result.verdict === 'review' ? '검토 필요' : '';
			return verdict ? verdict + ' · ' + result.action.trim() : result.action.trim();
		}
		const parts: string[] = [];
		if (typeof result.required === 'string' && result.required.trim()) {
			parts.push('필요 연수익률 ' + result.required.trim());
		}
		if (typeof result.probability === 'string' && result.probability.trim()) {
			parts.push('달성 가능성 ' + result.probability.trim());
		}
		if (typeof result.status === 'string' && result.status.trim()) {
			parts.push(result.status.trim());
		}
		if (parts.length > 0) return parts.join(' · ');
	}
	if (note && note.trim()) {
		return note.trim().split(/\r?\n/)[0].trim();
	}
	return '점검 결과가 기록됐어요.';
}

type Snap = Record<string, unknown>;

function asObj(v: unknown): Snap | null {
	return v && typeof v === 'object' && !Array.isArray(v) ? (v as Snap) : null;
}

function asNum(v: unknown): number | null {
	if (typeof v === 'number' && Number.isFinite(v)) return v;
	if (typeof v === 'string' && v.trim()) {
		const n = Number(v.replace(/[,\s]/g, ''));
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

function fmtExactWon(v: unknown): string {
	const n = asNum(v);
	if (n === null) return '없음';
	return Math.round(n).toLocaleString('ko-KR') + '원';
}

function getFormSnap(snap: Snap): Snap {
	const assump = asObj(snap.assumptions);
	return asObj(assump?.form) ?? {};
}

/** 퍼센트 값 표기: 값이 없으면 단위 없이 '없음' */
function fmtPct(v: string): string {
	if (!v) return '없음';
	return v.endsWith('%') ? v : v + '%';
}

function strVal(v: unknown): string {
	return typeof v === 'string' ? v.trim() : '';
}

/**
 * 두 버전 스냅샷(goal_plan_revisions.snapshot)을 비교해 바뀐 항목만 요약한다.
 * 금액은 감사 성격이라 원 단위 전체로 표기한다.
 */
export function summarizeRevisionDiff(
	version: number,
	current: Record<string, unknown> | null | undefined,
	prev: Record<string, unknown> | null | undefined
): string {
	if (version <= 1) return '처음 저장';
	if (!current || !prev) return '';

	const diffs: string[] = [];

	const t1 = strVal(prev.title);
	const t2 = strVal(current.title);
	if (t1 !== t2) diffs.push('이름 ' + (t1 || '없음') + ' → ' + (t2 || '없음'));

	const f1 = getFormSnap(prev);
	const f2 = getFormSnap(current);
	const tk1 = strVal(prev.target_kind) || strVal(f1.targetKind) || 'amount';
	const tk2 = strVal(current.target_kind) || strVal(f2.targetKind) || 'amount';
	const tv1 = asNum(prev.target_value ?? f1.targetValue);
	const tv2 = asNum(current.target_value ?? f2.targetValue);
	if (tk1 !== tk2 || tv1 !== tv2) {
		const fmtTarget = (tk: string, tv: number | null) =>
			tk === 'amount' ? fmtExactWon(tv) : tv === null ? '없음' : tv + '%';
		diffs.push('목표 ' + fmtTarget(tk1, tv1) + ' → ' + fmtTarget(tk2, tv2));
	}

	const d1 = strVal(prev.target_date ?? f1.targetDate);
	const d2 = strVal(current.target_date ?? f2.targetDate);
	if (d1 !== d2) diffs.push('목표일 ' + (d1 || '없음') + ' → ' + (d2 || '없음'));

	const s1 = asNum(prev.start_amount ?? f1.start);
	const s2 = asNum(current.start_amount ?? f2.start);
	if (s1 !== s2) diffs.push('시작 자금 ' + fmtExactWon(s1) + ' → ' + fmtExactWon(s2));

	const m1 = asNum(prev.monthly_amount ?? f1.monthly);
	const m2 = asNum(current.monthly_amount ?? f2.monthly);
	if (m1 !== m2) diffs.push('월 적립 ' + fmtExactWon(m1) + ' → ' + fmtExactWon(m2));

	const er1 = strVal(f1.expectedRatePct);
	const er2 = strVal(f2.expectedRatePct);
	if (er1 !== er2) diffs.push('기대 연수익률 ' + fmtPct(er1) + ' → ' + fmtPct(er2));

	const vol1 = strVal(f1.volatilityPct);
	const vol2 = strVal(f2.volatilityPct);
	if (vol1 !== vol2) diffs.push('연 변동성 ' + fmtPct(vol1) + ' → ' + fmtPct(vol2));

	const ll1 = strVal(f1.lossLimitPct);
	const ll2 = strVal(f2.lossLimitPct);
	if (ll1 !== ll2) diffs.push('최대 손실 한도 ' + fmtPct(ll1) + ' → ' + fmtPct(ll2));

	const r1 = JSON.stringify(prev.rules ?? null);
	const r2 = JSON.stringify(current.rules ?? null);
	if (r1 !== r2) diffs.push('적립 규칙 변경');

	return diffs.length > 0 ? diffs.join(' · ') : '세부 설정 변경';
}

/** 점검 기록 전체 보기: result(jsonb)를 읽기 쉬운 한국어 라벨 줄로 편 것 */
export interface GoalCheckDetailRow {
	label: string;
	value: string;
	/** 중첩 깊이(0 = 최상위) */
	depth: number;
	/** 여러 줄 원문(줄바꿈 보존) */
	multiline: boolean;
}

const CHECK_KEY_LABELS: Record<string, string> = {
	summary: '요약',
	verdict: '판단',
	message: '메시지',
	headline: '한 줄 요약',
	label: '구분',
	text: '내용',
	action: '조치',
	actions: '조치',
	status: '상태',
	required: '필요 연수익률',
	probability: '달성 가능성',
	core: '핵심 사업·성장 논지',
	finance: '재무 건전성',
	premise: '장기 투자 전제',
	outcome: '점검 결과',
	drop_from_ref_pct: '기준가 대비 하락률',
	source: '출처',
	sources: '출처',
	as_of: '기준일',
	findings: '점검 항목',
	metrics: '지표',
	notes: '메모',
	note: '메모',
	memo: '메모',
	detail: '상세',
	details: '상세',
	body: '본문',
	checks: '점검 항목',
	issues: '확인 필요',
	warnings: '주의',
	recommendation: '권고',
	recommendations: '권고',
	next_action: '다음 조치',
	payload: '상세 데이터',
	meta: '부가 정보',
	item: '항목',
	ok: '이상 없음',
	name: '이름',
	ticker: '종목 코드',
	value: '값',
	reason: '이유'
};

const CHECK_VALUE_LABELS: Record<string, string> = {
	keep: '유지',
	review: '검토 필요',
	pause_extra: '추가 적립 일시 중지 권고',
	hold: '유지',
	yes: '예',
	no: '아니요',
	pending_review: 'AI 점검 대기',
	reviewed: '점검 완료',
	active: '진행 중',
	paused: '일시 중지',
	completed: '완료'
};

function checkKeyLabel(key: string): string {
	return CHECK_KEY_LABELS[key] ?? key;
}

function checkScalar(v: unknown): string {
	if (v === null || v === undefined) return '없음';
	if (typeof v === 'boolean') return v ? '예' : '아니요';
	if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString('ko-KR') : String(v);
	if (typeof v === 'string') {
		const t = v.trim();
		if (!t) return '없음';
		return CHECK_VALUE_LABELS[t] ?? v;
	}
	return String(v);
}

function isScalar(v: unknown): boolean {
	return v === null || v === undefined || typeof v !== 'object';
}

function pushCheckRows(rows: GoalCheckDetailRow[], label: string, v: unknown, depth: number) {
	if (isScalar(v)) {
		const value = checkScalar(v);
		rows.push({ label, value, depth, multiline: value.includes('\n') });
		return;
	}
	if (Array.isArray(v)) {
		if (v.length === 0) {
			rows.push({ label, value: '없음', depth, multiline: false });
			return;
		}
		if (v.every(isScalar)) {
			const value = v.map(checkScalar).join(', ');
			rows.push({ label, value, depth, multiline: false });
			return;
		}
		rows.push({ label, value: v.length + '개', depth, multiline: false });
		v.forEach((item, i) => pushCheckRows(rows, i + 1 + ')', item, depth + 1));
		return;
	}
	const entries = Object.entries(v as Record<string, unknown>);
	if (entries.length === 0) {
		rows.push({ label, value: '없음', depth, multiline: false });
		return;
	}
	rows.push({ label, value: '', depth, multiline: false });
	for (const [k, child] of entries) pushCheckRows(rows, checkKeyLabel(k), child, depth + 1);
}

/** result 객체 전체를 표시 줄로 변환(깊이 ≤5, 저장 상한 8192B라 전부 표시) */
export function describeCheckResult(
	result: Record<string, unknown> | null | undefined
): GoalCheckDetailRow[] {
	const rows: GoalCheckDetailRow[] = [];
	if (!result || typeof result !== 'object' || Array.isArray(result)) return rows;
	for (const [k, v] of Object.entries(result)) pushCheckRows(rows, checkKeyLabel(k), v, 0);
	return rows;
}
