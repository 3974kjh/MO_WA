/**
 * G5 계획 저장 모양(화면 ↔ 서버 공용, 순수 함수).
 * - 저장 본문은 화면 입력 그대로(글자): 빈 칸이 빈 칸으로 돌아온다(모르는 값을 숫자로 바꾸지 않는다).
 * - DB 칸(목표일·목표·시작·월 적립·손실 한도)은 같은 입력을 해석한 값으로 함께 채운다(조회·G6 봇 읽기용).
 * - 저장할 수 있는 건 '핵심 4칸이 있고 오류 칸이 하나도 없는' 계획만이다.
 */
import { EMPTY_FORM, parseGoalForm, type GoalFormRaw } from './form';
import { EMPTY_RULES, parseRules, type RulesRaw } from './rules';
import {
	isDefaultProtectionConfig,
	normalizeProtectionConfig,
	validateProtectionConfig,
	type ProtectionConfig
} from './glidePath';
import {
	isDefaultWeightConfig,
	normalizeWeightConfig,
	type FactorId,
	type FactorOverride,
	type ValuationMode,
	type WeightConfig
} from './weights';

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
	/** G9 가중치 사용자 조정(기본이면 생략, assumptions JSONB에 저장) */
	weights?: WeightConfig;
	/** G12 글라이드 패스 + 조기 달성 이익 실현(기본 off면 생략, assumptions JSONB에 저장) */
	protection?: ProtectionConfig;
}

export type GoalPlanStatus = 'inactive' | 'pending_review' | 'reviewed' | 'tracking' | 'archived';

export const GOAL_STATUS_LABEL: Record<GoalPlanStatus, string> = {
	tracking: '추적중',
	reviewed: 'AI 점검 완료',
	pending_review: 'AI 점검 대기중',
	inactive: '비활성화',
	archived: '보관됨'
};

export const GOAL_STATUS_ORDER: Record<GoalPlanStatus, number> = {
	tracking: 0,
	reviewed: 1,
	pending_review: 2,
	inactive: 3,
	archived: 4
};

export function normalizePlanStatus(raw: string | null | undefined): GoalPlanStatus {
	if (
		raw === 'inactive' ||
		raw === 'pending_review' ||
		raw === 'reviewed' ||
		raw === 'tracking' ||
		raw === 'archived'
	) {
		return raw;
	}
	if (raw === 'draft') return 'inactive';
	return 'pending_review';
}

export interface SavedPlan extends PlanDraft {
	id: string;
	version: number;
	updatedAt: string;
	/** 다음 변경 가능일(G10 분기 잠금). G5는 읽기만 */
	lockedUntil: string | null;
	/** G14b 4가지 목표 상태 */
	status?: GoalPlanStatus;
	/** G14b AI 점검 완료된 최고 버전 */
	aiReviewedVersion?: number | null;
	/** G14b 최근 점검 기준일(YYYY-MM-DD) */
	latestCheckAt?: string | null;
	/** §35 목표별 점검 기록 총 건수(모든 kind) */
	checkCount?: number | null;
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
	status: 'pending_review' | 'active';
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
	assumptions: {
		schema_version: number;
		form: Omit<GoalFormRaw, (typeof COST_KEYS)[number]>;
		weightOverrides?: Partial<Record<FactorId, FactorOverride>>;
		valuationMode?: ValuationMode;
		protection?: ProtectionConfig;
	};
	last_result: Record<string, string>;
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** DB CHECK(octet_length(jsonb::text))와 같은 상한(G5 마이그레이션) */
export const PLAN_DB_BYTES = {
	instruments: 8192,
	rules: 16384,
	cost_profile: 4096,
	assumptions: 16384,
	last_result: 4096
} as const;
const COLUMN_LABEL: Record<keyof typeof PLAN_DB_BYTES, string> = {
	instruments: '종목 목록이 너무 길어요. 종목 수를 줄이거나 이름을 짧게 해 주세요.',
	rules: '적립 규칙 입력이 너무 길어요.',
	cost_profile: '비용 입력이 너무 길어요.',
	assumptions: '입력 칸 내용이 너무 길어요.',
	last_result: '계산 결과 요약이 너무 길어요.'
};

/** Postgres jsonb::text 모양(쉼표·콜론 뒤 공백)으로 센 바이트 — DB 크기 검사와 같은 기준 */
function pgJsonText(v: unknown): string {
	if (v === null || v === undefined) return 'null';
	if (typeof v !== 'object') return JSON.stringify(v);
	if (Array.isArray(v)) return '[' + v.map(pgJsonText).join(', ') + ']';
	return (
		'{' +
		Object.entries(v as Record<string, unknown>)
			.filter(([, x]) => x !== undefined)
			.map(([k, x]) => JSON.stringify(k) + ': ' + pgJsonText(x))
			.join(', ') +
		'}'
	);
}
export function pgJsonBytes(v: unknown): number {
	return new TextEncoder().encode(pgJsonText(v)).length;
}

/** NUL 또는 짝 없는 서로게이트(DB text·jsonb가 받지 못한다)가 든 글자가 있는지(키 포함, 깊이 우선) */
export function hasBadText(v: unknown): boolean {
	if (typeof v === 'string')
		// eslint-disable-next-line no-control-regex
		return /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v);
	if (Array.isArray(v)) return v.some(hasBadText);
	if (v && typeof v === 'object')
		return Object.entries(v).some(([k, x]) => hasBadText(k) || hasBadText(x));
	return false;
}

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
	// 쓰기 전에 DB가 거절할 글자·크기를 막는다(일반 500 대신 칸 안내 400 — G5 L-1)
	if (hasBadText(d.title))
		return { ok: false, message: '계획 이름에 쓸 수 없는 글자가 있어요. 지우고 다시 넣어 주세요.' };
	if (hasBadText(d.instruments))
		return { ok: false, message: '종목 이름에 쓸 수 없는 글자가 있어요.' };
	if (hasBadText(d.form) || hasBadText(d.rules) || hasBadText(lastResult))
		return { ok: false, message: '입력 칸에 쓸 수 없는 글자가 있어요. 지우고 다시 넣어 주세요.' };
	if (new Set(d.instruments.map((i) => i.holdingId)).size !== d.instruments.length)
		return { ok: false, message: '같은 종목이 두 번 들어 있어요.' };
	const protNorm = normalizeProtectionConfig(d.protection);
	const protErr = validateProtectionConfig(protNorm);
	if (protErr) return { ok: false, message: protErr };
	const cost: Record<string, string> = {};
	const rest: Record<string, unknown> = { ...d.form };
	for (const k of COST_KEYS) {
		cost[k] = d.form[k];
		delete rest[k];
	}
	const t = p.target;
	const columns: PlanColumns = {
		title,
		status: 'pending_review',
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
		assumptions: (() => {
			const w = normalizeWeightConfig(d.weights);
			const baseA: PlanColumns['assumptions'] = {
				schema_version: PLAN_SCHEMA_VERSION,
				form: rest as PlanColumns['assumptions']['form']
			};
			if (!isDefaultWeightConfig(w)) {
				baseA.valuationMode = w.valuationMode;
				baseA.weightOverrides = w.overrides;
			}
			const prot = normalizeProtectionConfig(d.protection);
			if (!isDefaultProtectionConfig(prot)) {
				baseA.protection = prot;
			}
			return baseA;
		})(),
		last_result: lastResult
	};
	for (const k of Object.keys(PLAN_DB_BYTES) as (keyof typeof PLAN_DB_BYTES)[])
		if (pgJsonBytes(columns[k]) > PLAN_DB_BYTES[k]) return { ok: false, message: COLUMN_LABEL[k] };
	return { ok: true, columns };
}

/** DB 행(이미 서버에서 모양 검증) → 화면 초안. 모르는 칸은 빈 값(앞으로 칸이 늘어도 깨지지 않게) */
export function draftFromColumns(c: {
	title: string;
	instruments: PlanColumns['instruments'];
	cost_profile: Record<string, string>;
	rules: Partial<RulesRaw>;
	assumptions: {
		form?: Partial<GoalFormRaw>;
		weightOverrides?: unknown;
		valuationMode?: unknown;
		protection?: unknown;
	};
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
	const weights = normalizeWeightConfig({
		valuationMode: c.assumptions.valuationMode,
		overrides: c.assumptions.weightOverrides
	});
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
		})),
		...(isDefaultWeightConfig(weights) ? {} : { weights }),
		...(() => {
			const protection = normalizeProtectionConfig(c.assumptions.protection);
			return isDefaultProtectionConfig(protection) ? {} : { protection };
		})()
	};
}
