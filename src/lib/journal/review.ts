/**
 * B7 매매 복기와 원칙 체크(PLAN §B7). 서버(MCP·웹 액션)와 화면이 같이 쓰는 순수 검사.
 * - 칸: review_md(≤4000자), reviewed_at(사용자가 확정한 시각, 서버가 찍는다), principle_checks({조항 ID: 값}).
 * - 조항 ID는 PRINCIPLE_CLAUSES(코드 상수)에서만 온다. 값은 kept(지킴)·broken(어김)·na(해당 없음).
 * - Q7: 봇은 초안만 쓴다(reviewed_at null). 'broken'은 사용자만 — 서버에서 막는다(checkPrincipleChecks의 actor).
 */
import { PRINCIPLE_CLAUSES, type PrincipleClauseId } from '$lib/principles/clauses';

export const REVIEW_MD_MAX = 4000;
export const PRINCIPLE_CHECK_VALUES = ['kept', 'broken', 'na'] as const;
export type PrincipleCheckValue = (typeof PRINCIPLE_CHECK_VALUES)[number];
export type PrincipleChecks = Partial<Record<PrincipleClauseId, PrincipleCheckValue>>;

export const PRINCIPLE_CLAUSE_IDS = Object.keys(PRINCIPLE_CLAUSES) as PrincipleClauseId[];
export const CHECK_LABEL: Record<PrincipleCheckValue, string> = {
	kept: '지킴',
	broken: '어김',
	na: '해당 없음'
};

export type ReviewIssue = { rule: string; message: string; field: string };

const isClause = (k: string): k is PrincipleClauseId =>
	Object.prototype.hasOwnProperty.call(PRINCIPLE_CLAUSES, k);
const isValue = (v: unknown): v is PrincipleCheckValue =>
	typeof v === 'string' && (PRINCIPLE_CHECK_VALUES as readonly string[]).includes(v);

/**
 * principle_checks 검사. 모르는 조항·값은 R-VAL-J11, 봇(actor='bot')이 broken을 보내면 R-PERM-19.
 * 통과하면 조항 순서(PRINCIPLE_CLAUSES)대로 정리한 새 객체를 돌려준다.
 */
export function checkPrincipleChecks(
	raw: unknown,
	actor: 'user' | 'bot',
	field = 'principle_checks'
): { ok: true; value: PrincipleChecks } | { ok: false; issues: ReviewIssue[] } {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
		return {
			ok: false,
			issues: [{ rule: 'R-VAL-J11', message: `${field} must be an object`, field }]
		};
	// R1 Nit 2: 키가 아주 많은 요청은 하나의 issue로 끝낸다(issue마다 허용 목록을 싣던 1.2MB 응답 방지)
	const entries = Object.entries(raw as Record<string, unknown>);
	if (entries.length > PRINCIPLE_CLAUSE_IDS.length)
		return {
			ok: false,
			issues: [
				{
					rule: 'R-VAL-J11',
					message: `${field} has ${entries.length} keys; at most ${PRINCIPLE_CLAUSE_IDS.length} allowed (allowed: ${PRINCIPLE_CLAUSE_IDS.join(', ')})`,
					field
				}
			]
		};
	const issues: ReviewIssue[] = [];
	for (const [k, v] of entries) {
		if (!isClause(k))
			issues.push({
				rule: 'R-VAL-J11',
				message: `unknown principle clause '${k.slice(0, 40)}'${issues.length === 0 ? ` (allowed: ${PRINCIPLE_CLAUSE_IDS.join(', ')})` : ''}`,
				field: `${field}.${k.slice(0, 40)}`
			});
		else if (!isValue(v))
			issues.push({
				rule: 'R-VAL-J11',
				message: `${k} must be one of: ${PRINCIPLE_CHECK_VALUES.join(', ')}`,
				field: `${field}.${k}`
			});
		else if (v === 'broken' && actor === 'bot')
			issues.push({
				rule: 'R-PERM-19',
				message: `bots may not mark a principle as broken (${k}) — only the user can, in the app`,
				field: `${field}.${k}`
			});
	}
	if (issues.length) return { ok: false, issues };
	const value: PrincipleChecks = {};
	for (const id of PRINCIPLE_CLAUSE_IDS) {
		const v = (raw as Record<string, unknown>)[id];
		if (isValue(v)) value[id] = v;
	}
	return { ok: true, value };
}

/** review_md 검사: 문자열(≤4000자, 앞뒤 공백 정리) 또는 null. 빈 글은 null. */
export function checkReviewMd(
	raw: unknown,
	field = 'review_md'
): { ok: true; value: string | null } | { ok: false; issues: ReviewIssue[] } {
	if (raw === null) return { ok: true, value: null };
	if (typeof raw !== 'string')
		return {
			ok: false,
			issues: [{ rule: 'R-VAL-J10', message: `${field} must be a string`, field }]
		};
	const t = raw.trim();
	if ([...t].length > REVIEW_MD_MAX)
		return {
			ok: false,
			issues: [
				{ rule: 'R-VAL-J10', message: `${field} must be at most ${REVIEW_MD_MAX} chars`, field }
			]
		};
	return { ok: true, value: t === '' ? null : t };
}

/** DB에서 읽은 값을 안전하게: 모르는 키·값은 버린다(조항이 바뀐 뒤의 옛 값 포함). */
export function readPrincipleChecks(raw: unknown): PrincipleChecks {
	const out: PrincipleChecks = {};
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
	for (const id of PRINCIPLE_CLAUSE_IDS) {
		const v = (raw as Record<string, unknown>)[id];
		if (isValue(v)) out[id] = v;
	}
	return out;
}

/** 복기 확정 시각(UTC ISO) → KST 날짜 'YYYY-MM-DD'(R1 L-1: UTC 날짜로 자르면 00~09시 KST가 전날로 보임) */
export function kstDay(iso: string): string {
	const t = Date.parse(iso);
	return Number.isNaN(t)
		? iso.slice(0, 10)
		: new Date(t + 9 * 3_600_000).toISOString().slice(0, 10);
}

export type ReviewState = 'none' | 'draft' | 'done';
/** 복기 상태: 확정(reviewed_at 있음) · 초안(내용은 있는데 확정 전 — 봇이 쓴 것) · 없음 */
export function reviewState(r: {
	review_md: string | null;
	reviewed_at: string | null;
	principle_checks: PrincipleChecks;
}): ReviewState {
	if (r.reviewed_at) return 'done';
	if (r.review_md || Object.keys(r.principle_checks).length) return 'draft';
	return 'none';
}

/** 웹 화면이 읽는 복기 한 건 */
export type JournalReview = {
	id: string;
	review_md: string | null;
	reviewed_at: string | null;
	principle_checks: PrincipleChecks;
	/** 이 일지를 봇이 썼는지(초안 표시용) */
	by_bot: boolean;
};

export function toJournalReview(row: Record<string, unknown>): JournalReview {
	return {
		id: String(row.id),
		review_md: typeof row.review_md === 'string' ? row.review_md : null,
		reviewed_at: typeof row.reviewed_at === 'string' ? row.reviewed_at : null,
		principle_checks: readPrincipleChecks(row.principle_checks),
		by_bot: typeof row.source_bot_id === 'string' && row.source_bot_id !== ''
	};
}

export type CheckCounts = Record<PrincipleCheckValue, number>;

/** B11: 조항별 지킴·어김·해당 없음 수(조항 순서 = PRINCIPLE_CLAUSES, 모르는 키·값은 버림) */
export function countChecks(
	rows: readonly { principle_checks: unknown }[]
): Record<PrincipleClauseId, CheckCounts> {
	const out = Object.fromEntries(
		PRINCIPLE_CLAUSE_IDS.map((id) => [id, { kept: 0, broken: 0, na: 0 }])
	) as Record<PrincipleClauseId, CheckCounts>;
	for (const r of rows) {
		const c = readPrincipleChecks(r.principle_checks);
		for (const id of PRINCIPLE_CLAUSE_IDS) {
			const v = c[id];
			if (v) out[id][v] += 1;
		}
	}
	return out;
}

/** 원칙 화면: 확정된 복기들에서 조항별 어김 횟수 */
export function countBreaks(
	rows: readonly { principle_checks: unknown }[]
): Record<PrincipleClauseId, number> {
	const out = Object.fromEntries(PRINCIPLE_CLAUSE_IDS.map((id) => [id, 0])) as Record<
		PrincipleClauseId,
		number
	>;
	for (const r of rows) {
		const c = readPrincipleChecks(r.principle_checks);
		for (const id of PRINCIPLE_CLAUSE_IDS) if (c[id] === 'broken') out[id] += 1;
	}
	return out;
}
