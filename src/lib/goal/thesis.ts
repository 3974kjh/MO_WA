/**
 * G10 분기 논지 점검표(순수, 화면·서버 공용). "세 가지가 그대로인가요?"
 * 모두 '예' → 적립 유지. 하나라도 '아니요' → 추가 적립 일시 중지 권고(점검 노트 필수).
 * 권고일 뿐 규칙·계획을 자동으로 바꾸지 않는다(바꾸려면 사유와 함께 저장 — 위험 줄이기라 잠금 중에도 된다).
 */
import { hasBadText } from './savedPlan';

export const THESIS_QUESTIONS = [
	{ key: 'core', label: '핵심 사업·성장 논지가 그대로인가요?' },
	{ key: 'finance', label: '재무 건전성이 그대로인가요?' },
	{ key: 'premise', label: '장기 투자 전제(보유 이유·기간)가 그대로인가요?' }
] as const;
export type ThesisKey = (typeof THESIS_QUESTIONS)[number]['key'];
export type ThesisAnswer = 'yes' | 'no';
export type ThesisAnswers = Record<ThesisKey, ThesisAnswer>;
export type ThesisOutcome = 'keep' | 'pause_extra';
export const THESIS_NOTE_MAX = 1000;

export const OUTCOME_TEXT: Record<ThesisOutcome, string> = {
	keep: '적립 유지',
	pause_extra: '추가 적립 일시 중지 권고'
};

export function thesisOutcome(a: ThesisAnswers): ThesisOutcome {
	return THESIS_QUESTIONS.every((q) => a[q.key] === 'yes') ? 'keep' : 'pause_extra';
}

export type ThesisCheckInput =
	| { ok: true; answers: ThesisAnswers; outcome: ThesisOutcome; note: string | null }
	| { ok: false; message: string };

/** 답 3개(빈 답은 저장 불가 — 숫자·답을 만들어 넣지 않는다) + 노트 */
export function checkThesis(
	answers: Partial<Record<ThesisKey, string>>,
	note: string
): ThesisCheckInput {
	const a: Partial<ThesisAnswers> = {};
	for (const q of THESIS_QUESTIONS) {
		const v = answers[q.key];
		if (v !== 'yes' && v !== 'no') return { ok: false, message: '세 질문에 모두 답해 주세요.' };
		a[q.key] = v;
	}
	const full = a as ThesisAnswers;
	const outcome = thesisOutcome(full);
	const n = note.trim();
	if (n.length > THESIS_NOTE_MAX)
		return { ok: false, message: '점검 노트는 ' + THESIS_NOTE_MAX + '자까지예요.' };
	if (hasBadText(n)) return { ok: false, message: '점검 노트에 쓸 수 없는 글자가 있어요.' };
	if (outcome === 'pause_extra' && n.length === 0)
		return { ok: false, message: '"아니요"가 있으면 무엇이 바뀌었는지 점검 노트를 적어 주세요.' };
	return { ok: true, answers: full, outcome, note: n.length > 0 ? n : null };
}

export interface ThesisItem {
	id: number;
	asOf: string;
	outcome: ThesisOutcome | null;
	answers: Partial<ThesisAnswers>;
	note: string | null;
	/** 봇이 남긴 점검이면 true */
	byBot: boolean;
}

export type ThesisState =
	| { status: 'unavailable' }
	| { status: 'none' }
	| { status: 'ready'; planId: string; items: ThesisItem[] };

/** 저장된 result(jsonb)를 너그럽게 읽는다(모르는 값은 비움) */
export function thesisItemFrom(row: {
	id: number;
	as_of: string;
	result: unknown;
	note: string | null;
	source_bot_id: string | null;
}): ThesisItem {
	const r =
		row.result && typeof row.result === 'object' && !Array.isArray(row.result)
			? (row.result as Record<string, unknown>)
			: {};
	const answers: Partial<ThesisAnswers> = {};
	for (const q of THESIS_QUESTIONS) {
		const v = r[q.key];
		if (v === 'yes' || v === 'no') answers[q.key] = v;
	}
	const outcome = r.outcome === 'keep' || r.outcome === 'pause_extra' ? r.outcome : null;
	return {
		id: row.id,
		asOf: row.as_of,
		outcome,
		answers,
		note: row.note,
		byBot: row.source_bot_id !== null
	};
}
