/**
 * G10 분기 변경 잠금(D7(c)). 순수 함수(화면 안내·서버 최종 판정 공용 — 판정은 서버가 서버 시계로 한다).
 *
 * - 분기 경계는 KST 1/1·4/1·7/1·10/1 00:00. locked_until = '이 날(KST)부터 다시 전략을 바꿀 수 있다'.
 *   잠김 = locked_until > 오늘(KST). 그날 0시가 되면 풀린다.
 * - 바꾼 내용을 네 가지로 나눈다:
 *   initial(첫 저장) · metadata_only(이름·비용·계산 가정·표기만) · conservative(위험을 줄이는 쪽만) · strategy_change(그 밖 전부).
 *   애매하면 strategy_change로 본다(보수적으로 막는다).
 * - 위험을 줄이는 변경(D7(c)): 월 적립 줄이기, 추가 매수 줄이기·멈추기(구간·상한), 비중·AI·손실 한도 낮추기(또는 새로 두기),
 *   현금 버퍼 목표 올리기, 계획에서 종목 빼기, 'AI 관련' 표시 더하기, 위성 비중 낮추기, 보관.
 * - 잠금 중: strategy_change는 거절(423). conservative는 사유를 받고 허용(잠금은 그대로). metadata_only는 그냥 허용.
 * - 잠금 아님: strategy_change는 사유를 받고 허용 + 다음 분기 시작일까지 잠근다. conservative는 사유를 받고 허용.
 */
import { kstDateOf } from './math';
import { parseGoalForm, type GoalFormRaw } from './form';
import { parseRules, type GoalRules, type RulesRaw } from './rules';
import {
	isEffectiveProtection,
	normalizeProtectionConfig,
	validateProtectionConfig,
	type ProtectionConfig
} from './glidePath';
import { hasBadText, type PlanInstrument } from './savedPlan';

export type PlanChangeKind = 'initial' | 'metadata_only' | 'conservative' | 'strategy_change';
export type ChangeDir = 'safer' | 'riskier' | 'neutral';
export interface ChangeItem {
	/** 무엇이 바뀌었는지(화면 문구) */
	label: string;
	dir: ChangeDir;
}
export interface LockPlan {
	form: GoalFormRaw;
	rules: RulesRaw;
	instruments: readonly PlanInstrument[];
	title: string;
	status?: 'active' | 'archived' | 'inactive' | 'pending_review' | 'reviewed' | 'tracking';
	protection?: ProtectionConfig;
}

export const CHANGE_REASON_MAX = 500;

/** 오늘(KST) 'YYYY-MM-DD' — 서버는 Date.now(), 화면은 안내용 */
export function kstToday(nowMs: number): string {
	return kstDateOf(new Date(nowMs));
}

/** 이 날(KST)이 속한 분기의 다음 분기 시작일 */
export function nextQuarterStart(day: string): string {
	const y = Number(day.slice(0, 4));
	const m = Number(day.slice(5, 7));
	const q = Math.floor((m - 1) / 3); // 0..3
	return q === 3 ? y + 1 + '-01-01' : y + '-' + String(q * 3 + 4).padStart(2, '0') + '-01';
}

export function isLocked(lockedUntil: string | null | undefined, today: string): boolean {
	return typeof lockedUntil === 'string' && lockedUntil > today;
}

const num = (s: string): number | null => {
	const t = s.replace(/[,\s원%]/g, '');
	return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
};

/** 상한 성격(낮을수록 안전, 비움 = 상한 없음 = 가장 위험) */
function capDir(a: number | null, b: number | null): ChangeDir | null {
	if (a === b) return null;
	if (a === null) return 'safer';
	if (b === null) return 'riskier';
	return b < a ? 'safer' : 'riskier';
}
/** 클수록 안전(비움 = 0) */
function floorDir(a: number | null, b: number | null): ChangeDir | null {
	const x = a ?? 0;
	const y = b ?? 0;
	return x === y ? null : y > x ? 'safer' : 'riskier';
}
/** 작을수록 안전(비움 = 0) */
function lowDir(a: number | null, b: number | null): ChangeDir | null {
	const x = a ?? 0;
	const y = b ?? 0;
	return x === y ? null : y < x ? 'safer' : 'riskier';
}

/**
 * 가격별 추가 매수 비율(가장 깊게 걸린 구간 하나). 두 규칙을 모든 경계에서 비교해
 * 어느 가격에서도 덜 사면 safer, 같으면 null, 한 곳이라도 더 사면 riskier.
 */
function tierDir(a: GoalRules, b: GoalRules): ChangeDir | null {
	const th = (r: GoalRules) =>
		r.refPrice === null
			? []
			: r.tiers.map((t) => ({ p: r.refPrice! * (1 - t.dropPct / 100), e: t.extraPct }));
	const ta = th(a);
	const tb = th(b);
	const extra = (ts: { p: number; e: number }[], price: number) => {
		let best: { p: number; e: number } | null = null;
		for (const t of ts) if (price <= t.p && (best === null || t.p < best.p)) best = t;
		return best ? best.e : 0;
	};
	const pts = [...ta, ...tb].flatMap((t) => [t.p, t.p * (1 - 1e-9)]);
	pts.push(Math.max(1, ...pts) * 2);
	let more = false;
	let less = false;
	for (const p of pts) {
		const x = extra(ta, p);
		const y = extra(tb, p);
		if (y > x) more = true;
		if (y < x) less = true;
	}
	return more ? 'riskier' : less ? 'safer' : null;
}

/** 계획에서 쓰는 목표·금액 칸(이 칸들은 DB 칸으로 비교하고 글자 표기 차이는 무시) */
const CORE_FORM_KEYS = new Set<keyof GoalFormRaw>([
	'targetDate',
	'targetKind',
	'targetValue',
	'targetReal',
	'start',
	'monthly',
	'lossLimitPct',
	'holdingId',
	'assetClass',
	'satelliteWeightPct'
]);

/** 바뀐 것 목록(방향 포함). prev가 없으면 빈 목록 */
export function listPlanChanges(prev: LockPlan, next: LockPlan): ChangeItem[] {
	const out: ChangeItem[] = [];
	const add = (label: string, dir: ChangeDir | null) => {
		if (dir) out.push({ label, dir });
	};
	const prevArchived = prev.status === 'archived';
	const nextArchived = next.status === 'archived';
	if (prevArchived !== nextArchived)
		add(nextArchived ? '계획 보관' : '보관 해제', nextArchived ? 'safer' : 'riskier');

	const pa = parseGoalForm(prev.form).parsed;
	const pb = parseGoalForm(next.form).parsed;
	const sameTarget =
		pa.targetDate === pb.targetDate &&
		prev.form.targetReal === next.form.targetReal &&
		JSON.stringify(pa.target) === JSON.stringify(pb.target);
	if (!sameTarget) add('목표(날짜·종류·값)', 'riskier');
	if (pa.start !== pb.start) add('시작 금액', 'riskier');
	add(
		'월 적립',
		pa.monthly === pb.monthly
			? null
			: pa.monthly !== null && pb.monthly !== null && pb.monthly < pa.monthly
				? 'safer'
				: 'riskier'
	);
	add('손실 한도', capDir(pa.lossLimit, pb.lossLimit));
	if (prev.form.holdingId !== next.form.holdingId) add('대상 종목', 'riskier');
	if (prev.form.assetClass !== next.form.assetClass) add('자산 종류', 'riskier');
	add('위성 비중', lowDir(num(prev.form.satelliteWeightPct), num(next.form.satelliteWeightPct)));

	const ra = parseRules(prev.rules).rules;
	const rb = parseRules(next.rules).rules;
	if (!ra || !rb) {
		if (JSON.stringify(prev.rules) !== JSON.stringify(next.rules)) add('적립 규칙', 'riskier');
	} else {
		add('기준가 아래 추가 매수 구간', tierDir(ra, rb));
		add('추가 매수 월 상한', capDir(ra.extraMonthlyCap, rb.extraMonthlyCap));
		add('비중 상한', capDir(ra.maxWeightPct, rb.maxWeightPct));
		add('AI 노출 상한', capDir(ra.maxAiPct, rb.maxAiPct));
		add('현금 버퍼 목표', floorDir(ra.cashBufferTarget, rb.cashBufferTarget));
		if (ra.cashBuffer !== rb.cashBuffer) add('현금 버퍼 잔액', 'neutral');
	}

	const ia = new Map(prev.instruments.map((i) => [i.holdingId, i]));
	const ib = new Map(next.instruments.map((i) => [i.holdingId, i]));
	if ([...ib.keys()].some((k) => !ia.has(k))) add('계획 종목 추가', 'riskier');
	if ([...ia.keys()].some((k) => !ib.has(k))) add('계획 종목 빼기', 'safer');
	let aiOn = false;
	let aiOff = false;
	let renamed = false;
	for (const [k, b] of ib) {
		const a = ia.get(k);
		if (!a) continue;
		if (!a.aiExposed && b.aiExposed) aiOn = true;
		if (a.aiExposed && !b.aiExposed) aiOff = true;
		if (a.name !== b.name || a.ticker !== b.ticker || a.currency !== b.currency) renamed = true;
	}
	if (aiOff) add('AI 관련 표시 해제', 'riskier');
	if (aiOn) add('AI 관련 표시 추가', 'safer');
	if (renamed) add('종목 이름 표기', 'neutral');

	// G12 글라이드 패스 + 조기 달성 이익 실현(D7c: 위험 줄이기 = safer, 위험 늘리기/무효화 = riskier, 안전자산 수익률 가정만 = neutral)
	const gpA = normalizeProtectionConfig(prev.protection);
	const gpB = normalizeProtectionConfig(next.protection);
	const prevEff = isEffectiveProtection(gpA);
	const nextValid = validateProtectionConfig(gpB) === null;
	if (prevEff && !nextValid) {
		add('보호 설정 무효화', 'riskier');
	} else {
		if (JSON.stringify(gpA.glide) !== JSON.stringify(gpB.glide)) {
			const a = gpA.glide;
			const b = gpB.glide;
			const onlySafeRate =
				a.mode === b.mode &&
				a.startStockPct === b.startStockPct &&
				a.endStockPct === b.endStockPct &&
				a.steps === b.steps;
			if (!nextValid) {
				add('글라이드 패스 변경', 'riskier');
			} else if (onlySafeRate) {
				add('안전자산 수익률 가정', 'neutral');
			} else if (a.mode === 'off' && b.mode !== 'off') {
				add('글라이드 패스 켜기', 'safer');
			} else if (a.mode !== 'off' && b.mode === 'off') {
				add('글라이드 패스 끄기', 'riskier');
			} else if (
				a.mode === b.mode &&
				(a.steps ?? 4) === (b.steps ?? 4) &&
				a.startStockPct !== null &&
				a.endStockPct !== null &&
				b.startStockPct !== null &&
				b.endStockPct !== null &&
				b.endStockPct <= b.startStockPct &&
				b.startStockPct <= a.startStockPct &&
				b.endStockPct <= a.endStockPct
			) {
				add('글라이드 패스 주식 비중 낮추기', 'safer');
			} else {
				add('글라이드 패스 변경', 'riskier');
			}
		}
		if (JSON.stringify(gpA.earlyProfit) !== JSON.stringify(gpB.earlyProfit)) {
			const a = gpA.earlyProfit;
			const b = gpB.earlyProfit;
			if (!nextValid) {
				add('조기 달성 이익 실현 변경', 'riskier');
			} else if (!a.enabled && b.enabled) {
				add('조기 달성 이익 실현 켜기', 'safer');
			} else if (a.enabled && !b.enabled) {
				add('조기 달성 이익 실현 끄기', 'riskier');
			} else if (
				a.triggerPct !== null &&
				a.shiftPct !== null &&
				b.triggerPct !== null &&
				b.shiftPct !== null &&
				b.triggerPct <= a.triggerPct &&
				b.shiftPct >= a.shiftPct
			) {
				add('조기 달성 이익 실현 강화', 'safer');
			} else {
				add('조기 달성 이익 실현 완화', 'riskier');
			}
		}
	}

	if (prev.title.trim() !== next.title.trim()) add('계획 이름', 'neutral');
	const restA = Object.entries(prev.form).filter(
		([k]) => !CORE_FORM_KEYS.has(k as keyof GoalFormRaw)
	);
	const formB = next.form as unknown as Record<string, unknown>;
	if (restA.some(([k, v]) => formB[k] !== v)) add('계산 가정·비용', 'neutral');
	// 같은 값의 표기만 바뀐 경우(예: 1000000 → 1,000,000)도 저장은 되게 neutral로 남긴다
	if (out.length === 0 && JSON.stringify(prev.form) !== JSON.stringify(next.form))
		add('입력 표기', 'neutral');
	return out;
}

export function classifyPlanChange(prev: LockPlan | null, next: LockPlan): PlanChangeKind {
	if (!prev) return 'initial';
	const items = listPlanChanges(prev, next);
	if (items.some((i) => i.dir === 'riskier')) return 'strategy_change';
	if (items.some((i) => i.dir === 'safer')) return 'conservative';
	return 'metadata_only';
}

export type SaveDecision =
	| {
			ok: true;
			kind: PlanChangeKind;
			/** 저장할 locked_until */
			lockedUntil: string | null;
			/** 저장할 사유(필요 없으면 null) */
			reason: string | null;
	  }
	| {
			ok: false;
			status: 400 | 423;
			code: 'REASON_REQUIRED' | 'LOCKED';
			message: string;
			lockedUntil: string | null;
	  };

export const LOCKED_MESSAGE = (d: string) =>
	'전략 변경은 ' +
	d +
	'(KST)부터 할 수 있어요. 지금은 위험을 줄이는 변경(월 적립 줄이기·추가 매수 줄이기·한도 낮추기)만 사유와 함께 저장할 수 있어요.';
export const REASON_MESSAGE = '바꾸는 이유를 1~' + CHANGE_REASON_MAX + '자로 적어 주세요.';

/** 제어문자(줄바꿈·탭 제외) 및 제로폭·보이지 않는 글자만 있는 사유 거절(G10 I-1) */
// eslint-disable-next-line no-control-regex
const REASON_CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const REASON_INVISIBLE_RE = /[\s\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

export function isValidChangeReason(raw: string | null | undefined): boolean {
	const reason = (raw ?? '').trim();
	if (reason.length < 1 || reason.length > CHANGE_REASON_MAX) return false;
	if (hasBadText(reason) || REASON_CTRL_RE.test(reason)) return false;
	return reason.replace(REASON_INVISIBLE_RE, '').length > 0;
}

/** 저장 판정(서버가 서버 시계의 오늘 KST로 부른다) */
export function decidePlanSave(input: {
	prev: LockPlan | null;
	prevLockedUntil: string | null;
	next: LockPlan;
	today: string;
	reason: string | null | undefined;
}): SaveDecision {
	const kind = classifyPlanChange(input.prev, input.next);
	const locked = isLocked(input.prevLockedUntil, input.today);
	const keep = input.prevLockedUntil;
	if (kind === 'initial' || kind === 'metadata_only')
		return { ok: true, kind, lockedUntil: kind === 'initial' ? null : keep, reason: null };
	if (kind === 'strategy_change' && locked)
		return {
			ok: false,
			status: 423,
			code: 'LOCKED',
			message: LOCKED_MESSAGE(input.prevLockedUntil as string),
			lockedUntil: input.prevLockedUntil
		};
	const reason = (input.reason ?? '').trim();
	if (!isValidChangeReason(reason))
		return {
			ok: false,
			status: 400,
			code: 'REASON_REQUIRED',
			message: REASON_MESSAGE,
			lockedUntil: keep
		};
	return {
		ok: true,
		kind,
		lockedUntil: kind === 'strategy_change' ? nextQuarterStart(input.today) : keep,
		reason
	};
}
