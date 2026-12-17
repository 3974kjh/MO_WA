/**
 * 목표 계획 경고. G2. 숫자를 만들 수 없을 때는 이유를 알려 주고, 모르는 값은 모른다고 말한다.
 */

export type WarningSeverity = 'block' | 'warn' | 'info';

export type GoalWarningCode =
	| 'UNREACHABLE'
	| 'ALREADY_MET'
	| 'SHORT_HORIZON'
	| 'NEEDS_WITHIN_3Y'
	| 'EMERGENCY_NONE'
	| 'EMERGENCY_LOW'
	| 'EMERGENCY_UNKNOWN'
	| 'FX_MISSING'
	| 'FX_CHANGE_MISSING'
	| 'INFLATION_MISSING'
	| 'COSTS_MISSING'
	| 'COMPREHENSIVE_TAX';

export interface GoalWarning {
	code: GoalWarningCode;
	severity: WarningSeverity;
	message: string;
}

/** 목표일이 이 개월 수 안이면 단기 경고 */
export const SHORT_HORIZON_MONTHS = 36;
/** 비상금이 이 개월 수 미만이면 경고. PM 확정 기본값 3개월 — 사용자가 바꿀 수 있게 호출하는 쪽이 값을 넘긴다. */
export const EMERGENCY_MIN_MONTHS = 3;
/** 사용자가 바꿀 수 있는 비상금 기준 개월 수의 상한 */
export const EMERGENCY_MIN_MONTHS_MAX = 120;

/** 유한한 숫자이고 0보다 크고 상한 이하일 때만 쓴다(NaN·0·음수·Infinity는 거부) */
export function isValidEmergencyMinMonths(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= EMERGENCY_MIN_MONTHS_MAX;
}

const SEVERITY_ORDER: Record<WarningSeverity, number> = { block: 0, warn: 1, info: 2 };

export function wonText(n: number): string {
	return Math.round(n).toLocaleString('ko-KR') + '원';
}

export interface WarningInput {
	horizonMonths: number | null;
	/** 3년 안에 쓸 돈(원). 사용자가 적은 값, 모르면 null */
	fundsNeededWithin3y: number | null;
	/** 비상금 판정: 현금·예금 잔액 ÷ 월 지출. 둘 중 하나라도 모르면 null로 */
	emergency: { cash: number | null; monthlyExpense: number | null };
	emergencyMinMonths?: number;
	unreachable?: boolean;
	alreadyMet?: boolean;
	/** 달러 자산이 있는데 오늘 환율(추정 아님)이 없을 때 true */
	fxMissing?: boolean;
	/** 실질 목표인데 물가 입력이 없을 때 true */
	inflationMissing?: boolean;
	/** 비용·세금 입력이 모자라 비용 반영 전 숫자만 있을 때 true */
	costsMissing?: boolean;
	/** G3 비용 모델의 종합과세 가능성 */
	comprehensiveTaxRisk?: boolean;
	/** 달러 자산인데 환율 연 변화를 안 넣어 원화 계산을 못 했을 때 true */
	fxChangeMissing?: boolean;
}

export function buildGoalWarnings(i: WarningInput): GoalWarning[] {
	const out: GoalWarning[] = [];
	const add = (code: GoalWarningCode, severity: WarningSeverity, message: string) =>
		out.push({ code, severity, message });

	if (i.unreachable)
		add(
			'UNREACHABLE',
			'block',
			'이 기간·금액으로는 연 1000%로도 닿지 않아요. 목표일, 목표 금액, 월 적립액을 다시 확인해 주세요.'
		);
	if (i.alreadyMet)
		add(
			'ALREADY_MET',
			'info',
			'수익이 0%여도 목표에 닿는 계획이에요. 필요 수익률이 0 이하로 나와요.'
		);
	if (i.horizonMonths !== null && i.horizonMonths < SHORT_HORIZON_MONTHS)
		add(
			'SHORT_HORIZON',
			'warn',
			'목표일이 3년 안이에요. 이 기간에는 주가가 크게 내려도 회복할 시간이 짧아요.'
		);
	if (i.fundsNeededWithin3y !== null && i.fundsNeededWithin3y > 0)
		add(
			'NEEDS_WITHIN_3Y',
			'warn',
			'3년 안에 쓸 돈 ' +
				wonText(i.fundsNeededWithin3y) +
				'이 있어요. 이 돈은 이 계획에서 빼고 따로 두는 쪽이 안전해요.'
		);

	const { cash, monthlyExpense } = i.emergency;
	const min = isValidEmergencyMinMonths(i.emergencyMinMonths)
		? i.emergencyMinMonths
		: EMERGENCY_MIN_MONTHS;
	if (cash === null || monthlyExpense === null || !(monthlyExpense > 0))
		add(
			'EMERGENCY_UNKNOWN',
			'info',
			'비상금(현금·예금)과 월 지출을 넣으면 비상금이 충분한지 확인해 드려요.'
		);
	else if (cash <= 0)
		add(
			'EMERGENCY_NONE',
			'warn',
			'비상금이 없어요. 월 지출 기준으로 ' + min + '개월치를 먼저 확인해 보세요.'
		);
	else if (cash / monthlyExpense < min)
		add(
			'EMERGENCY_LOW',
			'warn',
			'비상금이 월 지출의 ' +
				Math.floor((cash / monthlyExpense) * 10) / 10 +
				'개월치예요(기준 ' +
				min +
				'개월).'
		);

	if (i.fxMissing)
		add(
			'FX_MISSING',
			'block',
			'오늘 환율이 없어서 달러 자산을 원화로 바꾸지 못했어요. 환율이 들어오면 보여 드릴게요.'
		);
	if (i.fxChangeMissing)
		add(
			'FX_CHANGE_MISSING',
			'info',
			'달러 자산은 환율 연 변화를 직접 정해야 원화로 계산해요. 변하지 않는다고 보면 0%를 골라 주세요.'
		);
	if (i.inflationMissing)
		add(
			'INFLATION_MISSING',
			'block',
			'실질 목표는 물가 상승률이 필요해요. 한국 물가는 직접 입력해 주세요.'
		);
	if (i.costsMissing)
		add('COSTS_MISSING', 'info', '수수료·세금 입력이 없어서 비용을 뺀 결과는 보여 드리지 못해요.');
	if (i.comprehensiveTaxRisk)
		add(
			'COMPREHENSIVE_TAX',
			'warn',
			'배당·이자 같은 금융소득이 연 2천만원을 넘을 수 있어요. 종합과세와 건강보험료는 이 계산에 넣지 않았어요.'
		);
	return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
