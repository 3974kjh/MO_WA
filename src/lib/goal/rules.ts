/**
 * G5 적립 규칙 엔진. 순수 함수(브라우저·서버 공용).
 *
 * 규칙(계획의 월 적립 = 기본 매수):
 * - 기준가 아래 구간별 추가 매수: 현재가가 기준가보다 dropPct% 이상 낮으면 기본 매수의 extraPct%를 더 산다(가장 깊은 구간 하나만).
 * - 추가 매수 월 상한(원): 한 달 추가 합계가 상한을 넘지 않는다.
 * - 현금 버퍼: 잔액을 적으면 추가 매수는 버퍼에서만 나간다(잔액을 넘지 않음). 추가 후 잔액이 목표보다 낮으면 알림.
 * - 비중 상한: 대상 종목 비중이 상한 이상이면 추가 매수 중지 + 알림. 비중을 알 수 없으면(평가금액 없음) 보수적으로 중지.
 * - AI 노출 상한: 대상 종목이 'AI 관련'(계획 안에서 사용자 체크, D8)이고 AI 관련 비중이 상한 이상이면 추가 매수 중지 + 알림.
 * 기본 매수(월 적립)는 규칙과 상관없이 그대로다. 빈 칸은 '규칙 없음'이다(0으로 채우지 않는다).
 */

export const MAX_TIERS = 5;
const MAX_KRW = 1_000_000_000_000;

export interface RuleTier {
	/** 기준가 대비 하락 %(0 < x < 100) */
	dropPct: number;
	/** 기본 매수 대비 추가 %(0 < x ≤ 1000) */
	extraPct: number;
}

export interface GoalRules {
	refPrice: number | null;
	tiers: RuleTier[];
	extraMonthlyCap: number | null;
	cashBufferTarget: number | null;
	cashBuffer: number | null;
	maxWeightPct: number | null;
	maxAiPct: number | null;
}

/** 화면 입력 그대로(글자). 저장도 이 모양(빈 칸 보존) */
export interface RulesRaw {
	refPrice: string;
	tiers: { drop: string; extra: string }[];
	extraCap: string;
	bufferTarget: string;
	buffer: string;
	maxWeight: string;
	maxAi: string;
}

export const EMPTY_RULES: RulesRaw = {
	refPrice: '',
	tiers: [],
	extraCap: '',
	bufferTarget: '',
	buffer: '',
	maxWeight: '',
	maxAi: ''
};

/** tier{i} = 그 줄의 오류, tiers = 목록 전체 오류(개수·같은 구간 — 특정 줄 탓이 아님, G6 리뷰 L-3) */
export type RulesField = Exclude<keyof RulesRaw, 'tiers'> | `tier${number}` | 'tiers';
export type RulesErrors = Partial<Record<RulesField, string>>;

function num(s: string): number | null | 'bad' {
	const t = s.replace(/[,\s원%]/g, '');
	if (t === '') return null;
	if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return 'bad';
	const v = Number(t);
	return Number.isFinite(v) ? v : 'bad';
}

/** 글자 → 규칙. 오류가 하나라도 있으면 rules = null */
export function parseRules(raw: RulesRaw): { rules: GoalRules | null; errors: RulesErrors } {
	const errors: RulesErrors = {};
	const field = (
		key: Exclude<keyof RulesRaw, 'tiers'>,
		min: number,
		max: number,
		msg: string,
		strictMin = false
	): number | null => {
		const v = num(raw[key]);
		if (v === null) return null;
		if (v === 'bad' || v > max || (strictMin ? v <= min : v < min)) {
			errors[key] = msg;
			return null;
		}
		return v;
	};
	const refPrice = field('refPrice', 0, 1e12, '기준가는 0보다 큰 숫자로 넣어 주세요.', true);
	const extraMonthlyCap = field('extraCap', 0, MAX_KRW, '추가 매수 월 상한은 0 이상 금액이에요.');
	const cashBufferTarget = field('bufferTarget', 0, MAX_KRW, '현금 버퍼 목표는 0 이상 금액이에요.');
	const cashBuffer = field('buffer', 0, MAX_KRW, '현금 버퍼 잔액은 0 이상 금액이에요.');
	const maxWeightPct = field('maxWeight', 0, 100, '비중 상한은 0보다 크고 100 이하인 %예요.', true);
	const maxAiPct = field('maxAi', 0, 100, 'AI 노출 상한은 0보다 크고 100 이하인 %예요.', true);

	const tiers: RuleTier[] = [];
	if (raw.tiers.length > MAX_TIERS) errors.tiers = '추가 매수 구간은 ' + MAX_TIERS + '개까지예요.';
	raw.tiers.slice(0, MAX_TIERS).forEach((t, i) => {
		const d = num(t.drop);
		const e = num(t.extra);
		if (d === null && e === null) return; // 빈 줄은 무시
		if (
			d === null ||
			e === null ||
			d === 'bad' ||
			e === 'bad' ||
			d <= 0 ||
			d >= 100 ||
			e <= 0 ||
			e > 1000
		) {
			errors[`tier${i}`] = '구간은 하락 %(0~100)와 추가 %(0 초과 1000 이하)를 둘 다 넣어 주세요.';
			return;
		}
		tiers.push({ dropPct: d, extraPct: e });
	});
	tiers.sort((a, b) => a.dropPct - b.dropPct);
	for (let i = 1; i < tiers.length; i++)
		if (tiers[i].dropPct === tiers[i - 1].dropPct)
			errors.tiers = '같은 하락 % 구간이 두 번 있어요.';
	if (tiers.length > 0 && refPrice === null && !errors.refPrice)
		errors.refPrice = '추가 매수 구간을 쓰려면 기준가를 넣어 주세요.';

	if (Object.keys(errors).length > 0) return { rules: null, errors };
	return {
		rules: {
			refPrice,
			tiers,
			extraMonthlyCap,
			cashBufferTarget,
			cashBuffer,
			maxWeightPct,
			maxAiPct
		},
		errors
	};
}

export type RuleNote =
	| 'NO_TIERS'
	| 'NO_PRICE'
	| 'ABOVE_TIERS'
	| 'CAP'
	| 'BUFFER_LIMIT'
	| 'BUFFER_LOW'
	| 'WEIGHT_CAP'
	| 'WEIGHT_UNKNOWN'
	| 'AI_CAP'
	| 'AI_UNKNOWN';

/** 멈춤(추가 매수 0) 알림인지 */
export const STOP_NOTES: readonly RuleNote[] = [
	'WEIGHT_CAP',
	'WEIGHT_UNKNOWN',
	'AI_CAP',
	'AI_UNKNOWN'
];

export interface MonthDecision {
	base: number;
	extra: number;
	total: number;
	/** 기준가 대비 하락(0~1, 오르면 음수). 기준가·현재가가 없으면 null */
	drop: number | null;
	/** 걸린 구간(규칙의 tiers 순서, 0부터). 없으면 null */
	tier: number | null;
	bufferAfter: number | null;
	notes: RuleNote[];
}

export interface MonthContext {
	/** 계획의 월 적립(기본 매수, 원) */
	monthly: number;
	/** 대상 종목 현재가(기준가와 같은 단위). 모르면 null */
	price: number | null;
	/** 대상 종목 비중(0~1). 모르면 null */
	weight: number | null;
	/** AI 관련 종목 합계 비중(0~1). 모르면 null */
	aiShare: number | null;
	/** 대상 종목이 AI 관련인지(사용자 체크) */
	targetAi: boolean;
	/** 이번 달에 이미 쓴 추가 매수(원). 기본 0 */
	extraSpent?: number;
	/** 남은 현금 버퍼(규칙 값 대신, 시뮬레이션용). 없으면 규칙 값 */
	buffer?: number | null;
}

export function decideMonth(rules: GoalRules, ctx: MonthContext): MonthDecision {
	const base = Math.max(0, ctx.monthly);
	const notes: RuleNote[] = [];
	const buffer0 = ctx.buffer !== undefined ? ctx.buffer : rules.cashBuffer;
	const drop =
		rules.refPrice !== null && ctx.price !== null && ctx.price > 0
			? 1 - ctx.price / rules.refPrice
			: null;
	let tier: number | null = null;
	let extra = 0;
	if (rules.tiers.length === 0) notes.push('NO_TIERS');
	else if (drop === null) notes.push('NO_PRICE');
	else {
		for (let i = 0; i < rules.tiers.length; i++)
			if (drop * 100 >= rules.tiers[i].dropPct - 1e-9) tier = i;
		if (tier === null) notes.push('ABOVE_TIERS');
		else extra = (base * rules.tiers[tier].extraPct) / 100;
	}
	if (extra > 0 && rules.maxWeightPct !== null) {
		if (ctx.weight === null) notes.push('WEIGHT_UNKNOWN');
		else if (ctx.weight * 100 >= rules.maxWeightPct - 1e-9) notes.push('WEIGHT_CAP');
	}
	if (extra > 0 && rules.maxAiPct !== null && ctx.targetAi) {
		if (ctx.aiShare === null) notes.push('AI_UNKNOWN');
		else if (ctx.aiShare * 100 >= rules.maxAiPct - 1e-9) notes.push('AI_CAP');
	}
	if (notes.some((n) => STOP_NOTES.includes(n))) extra = 0;
	if (extra > 0 && rules.extraMonthlyCap !== null) {
		const room = Math.max(0, rules.extraMonthlyCap - (ctx.extraSpent ?? 0));
		if (extra > room) {
			extra = room;
			notes.push('CAP');
		}
	}
	if (extra > 0 && buffer0 !== null) {
		if (extra > buffer0) {
			extra = Math.max(0, buffer0);
			notes.push('BUFFER_LIMIT');
		}
	}
	const bufferAfter = buffer0 === null ? null : buffer0 - extra;
	if (
		bufferAfter !== null &&
		rules.cashBufferTarget !== null &&
		bufferAfter < rules.cashBufferTarget
	)
		notes.push('BUFFER_LOW');
	return { base, extra, total: base + extra, drop, tier, bufferAfter, notes };
}

export interface RuleSimRow extends MonthDecision {
	month: number;
	price: number;
	units: number;
	value: number;
}

export interface RuleSim {
	rows: RuleSimRow[];
	/** 추가 매수가 실제로 일어난 달 수 */
	extraMonths: number;
	extraTotal: number;
	baseTotal: number;
	/** 비중·AI 상한으로 멈춘 달 수 */
	stoppedMonths: number;
	finalValue: number;
}

/**
 * 가격 경로(월말, 기준가와 같은 단위)를 따라 규칙대로 산다. 나머지 자산(원)은 고정으로 본다(비중 계산용).
 * 원화 금액 ÷ 가격으로 수량을 늘린다(통화 환산은 부르는 쪽이 맞춘다). 버퍼는 채우지 않고 줄기만 한다.
 */
export function simulateRules(args: {
	rules: GoalRules;
	monthly: number;
	prices: readonly number[];
	startUnits?: number;
	otherValue?: number;
	otherAiValue?: number;
	targetAi?: boolean;
}): RuleSim {
	const { rules, monthly, prices } = args;
	let units = args.startUnits ?? 0;
	let buffer = rules.cashBuffer;
	const other = args.otherValue ?? 0;
	const otherAi = args.otherAiValue ?? 0;
	const rows: RuleSimRow[] = [];
	let extraMonths = 0;
	let extraTotal = 0;
	let baseTotal = 0;
	let stoppedMonths = 0;
	prices.forEach((price, month) => {
		const own = units * price;
		const total = own + other;
		// 아직 산 게 없고 다른 자산도 0이면 비중 0(모르는 게 아니다)
		const weight = total > 0 ? own / total : 0;
		const aiShare = total > 0 ? ((args.targetAi ? own : 0) + otherAi) / total : 0;
		const d = decideMonth(rules, {
			monthly,
			price,
			weight,
			aiShare,
			targetAi: args.targetAi ?? false,
			buffer
		});
		if (price > 0) units += d.total / price;
		buffer = d.bufferAfter;
		if (d.extra > 0) extraMonths++;
		if (d.notes.some((n) => STOP_NOTES.includes(n))) stoppedMonths++;
		extraTotal += d.extra;
		baseTotal += d.base;
		rows.push({ ...d, month, price, units, value: units * price });
	});
	const last = prices.length > 0 ? prices[prices.length - 1] : 0;
	return { rows, extraMonths, extraTotal, baseTotal, stoppedMonths, finalValue: units * last };
}
