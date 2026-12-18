/**
 * §35 목표 전략(/goal) UX 재구성 — 투자 성향 3종 · 빈 상태 프리셋 3종 · 만 원 단위 변환 순수 함수.
 * D1 원칙 유지: 수수료·세금 칸은 임의 기본값을 채우지 않고 빈칸으로 둔다.
 */
import { addYearsIso, EMPTY_FORM, type GoalFormRaw } from './form';
import { isDefaultProtectionConfig, type ProtectionConfig } from './glidePath';
import { parseYmd } from './math';
import type { RulesRaw } from './rules';
import { isDefaultWeightConfig, type WeightConfig } from './weights';

export type RiskProfileId = 'stable' | 'balanced' | 'growth';

export interface RiskProfile {
	id: RiskProfileId;
	label: string;
	desc: string;
	expectedRatePct: string;
	volatilityPct: string;
	lossLimitPct: string;
	fxChangePct: string;
	inflationPct: string;
}

export const RISK_PROFILES: readonly RiskProfile[] = [
	{
		id: 'stable',
		label: '안정',
		desc: '흔들림 적게',
		expectedRatePct: '4',
		volatilityPct: '8',
		lossLimitPct: '15',
		fxChangePct: '0',
		inflationPct: '2.5'
	},
	{
		id: 'balanced',
		label: '균형',
		desc: '수익과 안정 함께',
		expectedRatePct: '8',
		volatilityPct: '16',
		lossLimitPct: '25',
		fxChangePct: '0',
		inflationPct: '2.5'
	},
	{
		id: 'growth',
		label: '성장',
		desc: '수익 크게, 흔들림 감수',
		expectedRatePct: '10',
		volatilityPct: '22',
		lossLimitPct: '35',
		fxChangePct: '0',
		inflationPct: '2.5'
	}
];

export type HubPresetId = 'dca' | 'lump' | 'blank';

export interface HubPresetItem {
	id: HubPresetId;
	label: string;
	desc: string;
	href: string;
	years: number;
	profile: RiskProfileId;
	title: string;
	targetValue: string;
	start: string;
	monthly: string;
}

export const HUB_PRESETS: readonly HubPresetItem[] = [
	{
		id: 'dca',
		label: '적립식 장기 투자',
		desc: '1억 · 5년 · 월 100만 · 균형',
		href: '/goal?mode=new&preset=dca',
		years: 5,
		profile: 'balanced',
		title: '적립식 장기 투자',
		targetValue: '100000000',
		start: '10000000',
		monthly: '1000000'
	},
	{
		id: 'lump',
		label: '목돈 굴리기',
		desc: '5천만 · 3년 · 시작 3천만 · 안정',
		href: '/goal?mode=new&preset=lump',
		years: 3,
		profile: 'stable',
		title: '목돈 굴리기',
		targetValue: '50000000',
		start: '30000000',
		monthly: '0'
	},
	{
		id: 'blank',
		label: '직접 만들기',
		desc: '빈 칸에서 직접 입력',
		href: '/goal?mode=new',
		years: 5,
		profile: 'balanced',
		title: '',
		targetValue: '',
		start: '',
		monthly: ''
	}
];

export function getRiskProfile(id: RiskProfileId): RiskProfile {
	return RISK_PROFILES.find((p) => p.id === id) ?? RISK_PROFILES[1];
}

export function applyRiskProfile(form: GoalFormRaw, id: RiskProfileId): GoalFormRaw {
	const p = getRiskProfile(id);
	return {
		...form,
		expectedRatePct: p.expectedRatePct,
		volatilityPct: p.volatilityPct,
		lossLimitPct: p.lossLimitPct,
		fxChangePct: p.fxChangePct,
		inflationPct: p.inflationPct
	};
}

function numEq(a: string, b: string): boolean {
	const ta = a.trim();
	const tb = b.trim();
	if (ta === tb) return true;
	if (!ta || !tb) return false;
	const na = Number(ta);
	const nb = Number(tb);
	return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

/** 현재 폼의 가정 5칸이 3개 투자 성향 중 하나와 정확히 일치하면 해당 id, 아니면 null */
export function detectRiskProfile(form: GoalFormRaw): RiskProfileId | null {
	for (const p of RISK_PROFILES) {
		if (
			numEq(form.expectedRatePct, p.expectedRatePct) &&
			numEq(form.volatilityPct, p.volatilityPct) &&
			numEq(form.lossLimitPct, p.lossLimitPct) &&
			numEq(form.fxChangePct, p.fxChangePct) &&
			numEq(form.inflationPct, p.inflationPct)
		) {
			return p.id;
		}
	}
	return null;
}

const ADVANCED_TEXT_KEYS: readonly (keyof GoalFormRaw)[] = [
	'holdingId',
	'dividendYieldPct',
	'dividendOrigin',
	'otherDividendRatePct',
	'emergencyMinMonths',
	'stockDiscountPct',
	'stockVolPct',
	'satelliteWeightPct',
	'buyFeePct',
	'sellFeePct',
	'fxSpreadPct',
	'fxPrefPct',
	'sellExchangePct',
	'txTaxPct',
	'sellYears',
	'otherRealized',
	'otherFinancialIncome',
	'needsWithin3y',
	'cash',
	'monthlyExpense'
];

function hasCustomRules(rules: RulesRaw): boolean {
	if (
		rules.refPrice.trim() !== '' ||
		rules.extraCap.trim() !== '' ||
		rules.bufferTarget.trim() !== '' ||
		rules.buffer.trim() !== '' ||
		rules.maxWeight.trim() !== '' ||
		rules.maxAi.trim() !== ''
	) {
		return true;
	}
	return rules.tiers.some((t) => t.drop.trim() !== '' || t.extra.trim() !== '');
}

/** 성향 기본값과 다르거나 고급 설정 칸을 건드렸는지 여부 */
export function hasCustomAdvancedValues(
	form: GoalFormRaw,
	rules: RulesRaw,
	weights: WeightConfig,
	protection: ProtectionConfig
): boolean {
	if (detectRiskProfile(form) === null) return true;
	if (
		form.targetKind !== 'amount' ||
		form.targetReal ||
		form.assetClass !== EMPTY_FORM.assetClass
	) {
		return true;
	}
	for (const k of ADVANCED_TEXT_KEYS) {
		const v = form[k];
		if (typeof v === 'string' && v.trim() !== '') return true;
	}
	if (hasCustomRules(rules)) return true;
	if (!isDefaultWeightConfig(weights)) return true;
	if (!isDefaultProtectionConfig(protection)) return true;
	return false;
}

export interface NewGoalSeed {
	presetId: HubPresetId;
	fromPreset: boolean;
	title: string;
	form: GoalFormRaw;
	years: string;
}

/** ?mode=new&preset=... 진입 시 초기 초안 생성(알 수 없는 preset은 직접 만들기) */
export function buildNewGoalSeed(
	presetParam: string | null | undefined,
	today: string
): NewGoalSeed {
	const found =
		presetParam === 'dca'
			? HUB_PRESETS[0]
			: presetParam === 'lump'
				? HUB_PRESETS[1]
				: HUB_PRESETS[2];
	const base = applyRiskProfile(
		{
			...EMPTY_FORM,
			targetDate: addYearsIso(today, found.years),
			targetValue: found.targetValue,
			start: found.start,
			monthly: found.monthly
		},
		found.profile
	);
	return {
		presetId: found.id,
		fromPreset: found.id !== 'blank',
		title: found.title,
		form: base,
		years: String(found.years)
	};
}

/** 원 단위 문자열이 만 원으로 나누어떨어지거나 비어 있으면 true */
export function isManWonClean(wonStr: string): boolean {
	const cleaned = wonStr.replace(/[,\s]/g, '');
	if (!cleaned) return true;
	if (!/^\d+$/.test(cleaned)) return false;
	const n = Number(cleaned);
	return Number.isSafeInteger(n) && n % 10_000 === 0;
}

/** 원 단위 문자열 → 만 원 입력 문자열 */
export function wonToManWon(wonStr: string): string {
	const cleaned = wonStr.replace(/[,\s]/g, '');
	if (!cleaned) return '';
	const n = Number(cleaned);
	if (!Number.isFinite(n)) return '';
	return String(Math.round(n / 10_000));
}

export const NON_NUMERIC_MAN_ERROR = '숫자만 넣어 주세요. 1억이면 10000을 넣어요(만 원 단위).';

/** 만 원 단위 입력 문자열 → 원 단위 문자열 */
export function manWonToWon(
	manStr: string
): { ok: true; won: string } | { ok: false; error: string } {
	const trimmed = manStr.trim();
	if (!trimmed) return { ok: true, won: '' };
	const cleaned = trimmed.replace(/[,\s]/g, '');
	if (!/^\d+$/.test(cleaned)) return { ok: false, error: NON_NUMERIC_MAN_ERROR };
	const n = Number(cleaned);
	if (!Number.isSafeInteger(n)) return { ok: false, error: NON_NUMERIC_MAN_ERROR };
	return { ok: true, won: String(n * 10_000) };
}

/** 축약 금액(억/만) — 카드 및 읽기 표시 공용 */
export function formatKoreanWonShort(amount: number): string {
	const abs = Math.abs(amount);
	const sign = amount < 0 ? '-' : '';
	if (abs >= 100_000_000) {
		const eok = Math.floor(abs / 100_000_000);
		const man = Math.floor((abs % 100_000_000) / 10_000);
		return man > 0
			? sign + eok.toLocaleString('ko-KR') + '억 ' + man.toLocaleString('ko-KR') + '만'
			: sign + eok.toLocaleString('ko-KR') + '억';
	}
	if (abs >= 10_000) {
		return sign + Math.floor(abs / 10_000).toLocaleString('ko-KR') + '만';
	}
	return sign + Math.round(abs).toLocaleString('ko-KR') + '원';
}

/** 입력칸 아래 읽기 표시: '= 1억 원 (100,000,000원)' */
export function formatWonReadout(wonStr: string, zeroLabel?: string): string {
	const cleaned = wonStr.replace(/[,\s]/g, '');
	if (!cleaned || !/^\d+$/.test(cleaned)) return '';
	const n = Number(cleaned);
	if (!Number.isFinite(n)) return '';
	if (n === 0) return zeroLabel ?? '= 0원';
	const exact = n.toLocaleString('ko-KR') + '원';
	if (n < 10_000) return '= ' + exact;
	return '= ' + formatKoreanWonShort(n) + ' 원 (' + exact + ')';
}

/** 두 YYYY-MM-DD 사이의 대략적 남은 햇수(1~50 정수, 유효하지 않으면 null) */
export function approxYearsBetween(today: string, targetDate: string): number | null {
	const a = parseYmd(today);
	const b = parseYmd(targetDate);
	if (!a || !b) return null;
	const ms = Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d);
	if (ms <= 0) return null;
	const years = Math.round(ms / (365.25 * 86_400_000));
	return Math.max(1, Math.min(50, years));
}
