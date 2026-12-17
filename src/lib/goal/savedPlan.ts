/**
 * G5 계획 저장 모양(화면 ↔ 서버 공용, 순수 함수).
 * - 저장 본문은 화면 입력 그대로(글자): 빈 칸이 빈 칸으로 돌아온다(모르는 값을 숫자로 바꾸지 않는다).
 * - DB 칸(목표일·목표·시작·월 적립·손실 한도)은 같은 입력을 해석한 값으로 함께 채운다(조회·G6 봇 읽기용).
 * - 저장할 수 있는 건 '핵심 4칸이 있고 오류 칸이 하나도 없는' 계획만이다.
 */
import { EMPTY_FORM, parseGoalForm, type GoalFormRaw } from './form';
import { EMPTY_RULES, parseRules, type RulesRaw } from './rules';

export const PLAN_SCHEMA_VERSION = 1;
export const PLAN_TITLE_MAX = 40;
export const PLAN_MAX_INSTRUMENTS = 30;

/** 비용 칸(cost_profile에 따로 둔다 — D1: 첫 사용 때 넣고 계획마다 재사용) */
export const COST_KEYS = [
	'buyFeePct',
	'sellFeePct',
	'fxSpreadPct',
	'fxPrefPct',
	'sellExchangePct',
	'txTaxPct'
] as const satisfies readonly (keyof GoalFormRaw)[];

export interface PlanInstrument {
	/** positions.id(보유 종목). 계획 안 표시일 뿐 positions는 바꾸지 않는다 */
	holdingId: string;
	name: string;
	ticker: string | null;
	currency: 'KRW' | 'USD';
	/** 'AI 관련'(사용자 체크, D8) */
	aiExposed: boolean;
}

export interface PlanDraft {
	title: string;
	form: GoalFormRaw;
	rules: RulesRaw;
	instruments: PlanInstrument[];
}

export interface SavedPlan extends PlanDraft {
	id: string;
	version: number;
	updatedAt: string;
	/** 다음 변경 가능일(G10 분기 잠금). G5는 읽기만 */
	lockedUntil: string | null;
}

/** 표가 없으면(마이그레이션 전) unavailable → 저장 버튼 대신 '준비 중' */
export type SavedPlanState =
	| { status: 'unavailable' }
	| { status: 'none' }
	| { status: 'ready'; plan: SavedPlan };

export type TargetKindDb = 'amount' | 'annual_return' | 'total_return';
const KIND_DB: Record<GoalFormRaw['targetKind'], TargetKindDb> = {
	amount: 'amount',
	annualReturn: 'annual_return',
	totalReturn: 'total_return'
};

export interface PlanColumns {
	title: string;
	status: 'active';
	target_date: string;
	target_kind: TargetKindDb;
	target_value: number;
	start_amount: number;
	monthly_amount: number;
	max_drawdown_pct: number | null;
	schema_version: number;
	instruments: Array<{
		holding_id: string;
		name: string;
		ticker: string | null;
		currency: 'KRW' | 'USD';
		ai_exposed: boolean;
	}>;
	cost_profile: Record<string, string>;
	rules: RulesRaw & { schema_version: number };
	assumptions: { schema_version: number; form: Omit<GoalFormRaw, (typeof COST_KEYS)[number]> };
	last_result: Record<string, string>;
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

export type PlanCheck = { ok: true; columns: PlanColumns } | { ok: false; message: string };

/** 저장 가능한지 + DB 칸. 화면(버튼 활성)과 서버(최종 검사)가 같은 함수를 쓴다 */
export function checkPlanDraft(d: PlanDraft, lastResult: Record<string, string> = {}): PlanCheck {
	const title = d.title.trim();
	if (title.length < 1 || title.length > PLAN_TITLE_MAX)
		return { ok: false, message: '계획 이름을 1~' + PLAN_TITLE_MAX + '자로 넣어 주세요.' };
	const { parsed: p, errors } = parseGoalForm(d.form);
	if (Object.keys(errors).length > 0)
		return { ok: false, message: '오류가 있는 칸을 먼저 고쳐 주세요.' };
	if (p.targetDate === null || p.target === null || p.start === null || p.monthly === null)
		return { ok: false, message: '목표일·목표·시작 금액·월 적립을 넣으면 저장할 수 있어요.' };
	const r = parseRules(d.rules);
	if (!r.rules) return { ok: false, message: '적립 규칙의 오류 칸을 먼저 고쳐 주세요.' };
	if (d.instruments.length > PLAN_MAX_INSTRUMENTS)
		return { ok: false, message: '종목이 너무 많아요.' };
	const cost: Record<string, string> = {};
	const rest: Record<string, unknown> = { ...d.form };
	for (const k of COST_KEYS) {
		cost[k] = d.form[k];
		delete rest[k];
	}
	const t = p.target;
	return {
		ok: true,
		columns: {
			title,
			status: 'active',
			target_date: p.targetDate,
			target_kind: KIND_DB[d.form.targetKind],
			// 비율은 % 칸(DB numeric 자리수에 맞춰 반올림: 0.07×100 = 7.000000000000001 방지)
			target_value: t.kind === 'amount' ? t.amount : round(t.rate * 100, 4),
			start_amount: Math.round(p.start),
			monthly_amount: Math.round(p.monthly),
			max_drawdown_pct: p.lossLimit === null ? null : round(p.lossLimit * 100, 3),
			schema_version: PLAN_SCHEMA_VERSION,
			instruments: d.instruments.map((i) => ({
				holding_id: i.holdingId,
				name: i.name,
				ticker: i.ticker,
				currency: i.currency,
				ai_exposed: i.aiExposed
			})),
			cost_profile: cost,
			rules: { ...d.rules, schema_version: PLAN_SCHEMA_VERSION },
			assumptions: {
				schema_version: PLAN_SCHEMA_VERSION,
				form: rest as PlanColumns['assumptions']['form']
			},
			last_result: lastResult
		}
	};
}

/** DB 행(이미 서버에서 모양 검증) → 화면 초안. 모르는 칸은 빈 값(앞으로 칸이 늘어도 깨지지 않게) */
export function draftFromColumns(c: {
	title: string;
	instruments: PlanColumns['instruments'];
	cost_profile: Record<string, string>;
	rules: Partial<RulesRaw>;
	assumptions: { form?: Partial<GoalFormRaw> };
}): PlanDraft {
	// 아는 칸만, 같은 타입일 때만 가져온다(저장 뒤 칸이 늘거나 줄어도 화면이 깨지지 않게)
	const form: GoalFormRaw = { ...EMPTY_FORM };
	const src = (c.assumptions.form ?? {}) as Record<string, unknown>;
	const f = form as unknown as Record<string, unknown>;
	for (const k of Object.keys(EMPTY_FORM)) if (typeof src[k] === typeof f[k]) f[k] = src[k];
	for (const k of COST_KEYS) form[k] = c.cost_profile[k] ?? '';
	const rs = c.rules as Record<string, unknown>;
	const rules: RulesRaw = {
		...EMPTY_RULES,
		tiers: (c.rules.tiers ?? []).map((t) => ({ drop: t.drop, extra: t.extra }))
	};
	const rr = rules as unknown as Record<string, unknown>;
	for (const k of Object.keys(EMPTY_RULES))
		if (k !== 'tiers' && typeof rs[k] === 'string') rr[k] = rs[k];
	return {
		title: c.title,
		form,
		rules,
		instruments: c.instruments.map((i) => ({
			holdingId: i.holding_id,
			name: i.name,
			ticker: i.ticker,
			currency: i.currency,
			aiExposed: i.ai_exposed
		}))
	};
}
