/**
 * 목표 전략 입력 폼: 화면에서 받은 글자 → 숫자. G4. 순수 함수.
 * - 빈 칸은 '모름(null)'이다. 모르는 값을 0이나 평균으로 채우지 않는다(비우면 중립인 몇 칸만 아래에 적어 둠).
 * - 금액은 원 단위(쉼표 허용), 비율 칸은 % 단위로 받아 소수로 바꾼다.
 * - 값이 있는데 범위를 벗어나거나 숫자가 아니면 칸별 오류 문구를 돌려준다.
 */
import { MAX_AMOUNT_KRW, MAX_TARGET_KRW, parseYmd, type GoalTarget } from './math';
import type { AssetClass, CostInputs, DividendOrigin } from './cost';
import { EMERGENCY_MIN_MONTHS_MAX, isValidEmergencyMinMonths } from './warnings';

export type TargetKind = 'amount' | 'annualReturn' | 'totalReturn';

export interface GoalFormRaw {
	targetDate: string;
	targetKind: TargetKind;
	targetValue: string;
	/** 목표 금액을 '오늘 구매력' 기준으로 볼지(물가 입력 필요) */
	targetReal: boolean;
	start: string;
	monthly: string;
	/** 보유 종목 id, 또는 ''(직접 선택) */
	holdingId: string;
	assetClass: AssetClass;
	lossLimitPct: string;
	inflationPct: string;
	expectedRatePct: string;
	volatilityPct: string;
	fxChangePct: string;
	dividendYieldPct: string;
	/** '' = 아직 안 고름, us, other */
	dividendOrigin: '' | DividendOrigin;
	otherDividendRatePct: string;
	emergencyMinMonths: string;
	stockDiscountPct: string;
	stockVolPct: string;
	satelliteWeightPct: string;
	buyFeePct: string;
	sellFeePct: string;
	fxSpreadPct: string;
	fxPrefPct: string;
	sellExchangePct: string;
	txTaxPct: string;
	sellYears: string;
	otherRealized: string;
	otherFinancialIncome: string;
	needsWithin3y: string;
	cash: string;
	monthlyExpense: string;
}

export type FieldKey = keyof GoalFormRaw;
export type FieldErrors = Partial<Record<FieldKey, string>>;

export interface GoalPreset {
	id: string;
	label: string;
	years: number;
	targetValue: string;
	start: string;
	monthly: string;
}

export const GOAL_PRESETS: readonly GoalPreset[] = [
	{
		id: '50m-3y',
		label: '5천만 · 3년',
		years: 3,
		targetValue: '50000000',
		start: '10000000',
		monthly: '1000000'
	},
	{
		id: '100m-5y',
		label: '1억 · 5년',
		years: 5,
		targetValue: '100000000',
		start: '10000000',
		monthly: '1000000'
	},
	{
		id: '300m-10y',
		label: '3억 · 10년',
		years: 10,
		targetValue: '300000000',
		start: '30000000',
		monthly: '1500000'
	}
];

/** YYYY-MM-DD에 년수를 더한 날짜(윤년 2/29는 2/28로 보정) */
export function addYearsIso(iso: string, years: number): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
	if (!m) return '';
	const y = Number(m[1]) + years;
	const mo = Number(m[2]);
	let d = Number(m[3]);
	if (mo === 2 && d === 29 && !((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) d = 28;
	return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * G14a: 미저장 신규 목표 시작용 기본 추천 초안(수정·비우기 가능).
 * 수수료·세금·개인 재무 칸은 비워 두어 가짜 숫자를 만들지 않는다.
 */
export function defaultGoalForm(today: string, preset: GoalPreset = GOAL_PRESETS[1]): GoalFormRaw {
	return {
		...EMPTY_FORM,
		targetDate: addYearsIso(today, preset.years),
		targetKind: 'amount',
		targetValue: preset.targetValue,
		start: preset.start,
		monthly: preset.monthly,
		assetClass: 'overseas_stock',
		lossLimitPct: '25',
		expectedRatePct: '8',
		volatilityPct: '16',
		fxChangePct: '0',
		inflationPct: '2.5'
	};
}

export const EMPTY_FORM: GoalFormRaw = {
	targetDate: '',
	targetKind: 'amount',
	targetValue: '',
	targetReal: false,
	start: '',
	monthly: '',
	holdingId: '',
	assetClass: 'overseas_stock',
	lossLimitPct: '',
	inflationPct: '',
	expectedRatePct: '',
	volatilityPct: '',
	fxChangePct: '',
	dividendYieldPct: '',
	dividendOrigin: '',
	otherDividendRatePct: '',
	emergencyMinMonths: '',
	stockDiscountPct: '',
	stockVolPct: '',
	satelliteWeightPct: '',
	buyFeePct: '',
	sellFeePct: '',
	fxSpreadPct: '',
	fxPrefPct: '',
	sellExchangePct: '',
	txTaxPct: '',
	sellYears: '',
	otherRealized: '',
	otherFinancialIncome: '',
	needsWithin3y: '',
	cash: '',
	monthlyExpense: ''
};

export interface ParsedGoal {
	targetDate: string | null;
	target: GoalTarget | null;
	start: number | null;
	monthly: number | null;
	/** 최대 손실 한도(0~1) */
	lossLimit: number | null;
	inflation: number | null;
	expectedRate: number | null;
	volatility: number | null;
	fxChange: number | null;
	/** 비우면 0(배당 없음)으로 계산 */
	dividendYield: number;
	dividendOrigin: DividendOrigin | null;
	/** 그 밖의 나라 배당 총 원천징수율(0~1). 사용자 입력 */
	otherDividendRate: number | null;
	/** 비워 두면 null → 기본 3개월 */
	emergencyMinMonths: number | null;
	stockDiscount: number | null;
	stockVol: number | null;
	satelliteWeight: number | null;
	costs: CostInputs;
	/** 비우면 1 */
	sellYears: number;
	/** 비우면 [] — 판매 첫 해에만 적용 */
	otherRealizedByYear: number[];
	/** 비우면 0 */
	otherFinancialIncome: number;
	needsWithin3y: number | null;
	cash: number | null;
	monthlyExpense: number | null;
}

type BadWhy = 'comma' | 'grouping' | 'unit' | 'other';
type Cell = { state: 'empty' } | { state: 'bad'; why: BadWhy } | { state: 'ok'; v: number };

const UNIT_CHARS = /[천백만억조]/;

/**
 * 한 칸 읽기. noComma(%·개월·년 칸): 쉼표를 지우지 않고 거절한다 — "0,5"를 "05"(10배)로 조용히 읽지 않는다(L-1).
 * 금액 칸은 천 단위 쉼표(1,000,000)만 허용한다 — 세 자리 묶음이 아닌 쉼표("1,2,3"·"1,,000"·",100"·"1,5")는 거절(G4 L-D2).
 */
function cell(s: string, noComma = false): Cell {
	// 한글 단위(만·억 …)가 있으면 쉼표 위치보다 단위 안내가 먼저다(G8 N-1: "1,000만")
	if (UNIT_CHARS.test(s)) return { state: 'bad', why: 'unit' };
	if (/[,，]/.test(s)) {
		if (noComma) return { state: 'bad', why: 'comma' };
		const core = s
			.replace(/，/g, ',')
			.replace(/[\s원]/g, '')
			.replace(/[−–]/g, '-');
		if (!/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(core)) return { state: 'bad', why: 'grouping' };
	}
	const t = s.replace(/[,\s원%]/g, '').replace(/[−–]/g, '-');
	if (t === '') return { state: 'empty' };
	const why: BadWhy = UNIT_CHARS.test(s) ? 'unit' : 'other';
	if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return { state: 'bad', why };
	const v = Number(t);
	return Number.isFinite(v) ? { state: 'ok', v } : { state: 'bad', why };
}

const COMMA_MSG = '소수점은 쉼표(,)가 아니라 점(.)으로 넣어 주세요(예: 0.5).';
const GROUPING_MSG =
	'쉼표는 세 자리마다만 넣을 수 있어요(예: 1,000,000). 쉼표 없이 숫자만 넣어도 돼요.';
/** "억·천만" 같은 한글 단위는 읽지 않는다(L-2). 숫자만 받는다는 걸 알려 준다 */
function unitMsg(example: string): string {
	return '“억”·“천만” 같은 한글 단위는 쓸 수 없어요. 숫자만 넣어 주세요(예: ' + example + ').';
}

export const FIELD_LABEL: Partial<Record<FieldKey, string>> = {
	targetDate: '목표일',
	targetValue: '목표',
	start: '시작 금액',
	monthly: '월 적립',
	lossLimitPct: '최대 손실 한도',
	inflationPct: '물가 상승률',
	expectedRatePct: '기대 연수익률',
	volatilityPct: '연 변동성'
};

export function parseGoalForm(raw: GoalFormRaw): { parsed: ParsedGoal; errors: FieldErrors } {
	const errors: FieldErrors = {};

	function money(key: FieldKey, opts: { min?: number; max?: number } = {}): number | null {
		const c = cell(String(raw[key]));
		if (c.state === 'empty') return null;
		const min = opts.min ?? 0;
		const max = opts.max ?? MAX_AMOUNT_KRW;
		if (c.state === 'ok' && (c.v > max || (min < 0 && c.v < min))) {
			errors[key] = '너무 큰 금액이에요(최대 10조 원).';
			return null;
		}
		if (c.state === 'bad') {
			errors[key] =
				c.why === 'unit'
					? unitMsg('100000000')
					: c.why === 'grouping'
						? GROUPING_MSG
						: min < 0
							? '숫자로 넣어 주세요.'
							: '0 이상의 숫자로 넣어 주세요.';
			return null;
		}
		if (c.v < min || c.v > max) {
			errors[key] = min < 0 ? '숫자로 넣어 주세요.' : '0 이상의 숫자로 넣어 주세요.';
			return null;
		}
		return c.v;
	}
	/** % 입력 → 소수 */
	function pct(key: FieldKey, min: number, max: number): number | null {
		const c = cell(String(raw[key]), true);
		if (c.state === 'empty') return null;
		if (c.state === 'bad' && c.why === 'comma') {
			errors[key] = COMMA_MSG;
			return null;
		}
		if (c.state === 'bad' && c.why === 'unit') {
			errors[key] = unitMsg('0.5');
			return null;
		}
		if (c.state === 'bad' || c.v < min || c.v > max) {
			errors[key] = min + '~' + max + ' 사이의 숫자(%)로 넣어 주세요.';
			return null;
		}
		return c.v / 100;
	}

	let targetDate: string | null = null;
	if (raw.targetDate.trim() !== '') {
		if (parseYmd(raw.targetDate.trim())) targetDate = raw.targetDate.trim();
		else errors.targetDate = '날짜 형식이 맞지 않아요.';
	}

	let target: GoalTarget | null = null;
	const tv = cell(raw.targetValue, raw.targetKind !== 'amount');
	if (tv.state === 'bad')
		errors.targetValue =
			tv.why === 'comma'
				? COMMA_MSG
				: tv.why === 'grouping'
					? GROUPING_MSG
					: tv.why === 'unit'
						? unitMsg(raw.targetKind === 'amount' ? '200000000' : '7')
						: '숫자로 넣어 주세요.';
	else if (tv.state === 'ok') {
		const real = raw.targetReal;
		if (raw.targetKind === 'amount') {
			if (tv.v > 0 && tv.v <= MAX_TARGET_KRW) target = { kind: 'amount', amount: tv.v, real };
			else if (tv.v > MAX_TARGET_KRW) errors.targetValue = '너무 큰 금액이에요(최대 100조 원).';
			else errors.targetValue = '0보다 큰 금액으로 넣어 주세요.';
		} else {
			if (tv.v > -100 && tv.v <= 100000)
				target = { kind: raw.targetKind, rate: tv.v / 100, real } as GoalTarget;
			else errors.targetValue = '-100%보다 큰 수익률(%)로 넣어 주세요.';
		}
	}

	const start = money('start');
	const monthly = money('monthly');
	const lossLimit = pct('lossLimitPct', 1, 99);
	const inflation = pct('inflationPct', -10, 50);
	const expectedRate = pct('expectedRatePct', -50, 100);
	const volatility = pct('volatilityPct', 0, 200);
	const fxChange = pct('fxChangePct', -50, 100);
	const dividendYield = pct('dividendYieldPct', 0, 30);
	const stockDiscount = pct('stockDiscountPct', 0, 50);
	const stockVol = pct('stockVolPct', 0, 300);
	const satelliteWeight = pct('satelliteWeightPct', 1, 99);

	const costs: CostInputs = {
		buyFeeRate: pct('buyFeePct', 0, 10),
		sellFeeRate: pct('sellFeePct', 0, 10),
		fxSpreadRate: pct('fxSpreadPct', 0, 10),
		fxPreferentialRate: pct('fxPrefPct', 0, 100),
		sellExchangeFeeRate: pct('sellExchangePct', 0, 5),
		domesticTxTaxRate: pct('txTaxPct', 0, 5)
	};

	const originRaw = raw.dividendOrigin;
	const dividendOrigin: DividendOrigin | null =
		originRaw === 'us' || originRaw === 'other' ? originRaw : null;
	const otherDividendRate = pct('otherDividendRatePct', 0, 100);

	// 비상금 기준 개월 수: NaN·0·음수·Infinity·너무 큰 값은 거부하고 기본(3개월)을 쓴다
	let emergencyMinMonths: number | null = null;
	const em = cell(raw.emergencyMinMonths, true);
	if (em.state === 'bad' || (em.state === 'ok' && !isValidEmergencyMinMonths(em.v)))
		errors.emergencyMinMonths =
			'0보다 크고 ' +
			EMERGENCY_MIN_MONTHS_MAX +
			' 이하인 개월 수로 넣어 주세요. 비우면 3개월로 봐요.';
	else if (em.state === 'ok') emergencyMinMonths = em.v;

	let sellYears = 1;
	const sy = cell(raw.sellYears, true);
	if (
		sy.state === 'bad' ||
		(sy.state === 'ok' && !(Number.isInteger(sy.v) && sy.v >= 1 && sy.v <= 30))
	)
		errors.sellYears = '1~30 사이의 정수로 넣어 주세요.';
	else if (sy.state === 'ok') sellYears = sy.v;

	const other = money('otherRealized', { min: -MAX_AMOUNT_KRW });
	const otherFin = money('otherFinancialIncome');

	return {
		parsed: {
			targetDate,
			target,
			start,
			monthly,
			lossLimit,
			inflation,
			expectedRate,
			volatility,
			fxChange,
			dividendYield: dividendYield ?? 0,
			dividendOrigin,
			otherDividendRate,
			emergencyMinMonths,
			stockDiscount,
			stockVol,
			satelliteWeight,
			costs,
			sellYears,
			otherRealizedByYear: other === null ? [] : [other],
			otherFinancialIncome: otherFin ?? 0,
			needsWithin3y: money('needsWithin3y'),
			cash: money('cash'),
			monthlyExpense: money('monthlyExpense')
		},
		errors
	};
}
