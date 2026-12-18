/**
 * G13: 절세 계좌 비교(일반 계좌 · 중개형 ISA · 연금저축 · IRP) 순수 계산 모듈.
 *
 * D2 및 '확실한 값만' 원칙:
 * - 법정 기본 한도·세율(2026년 세법 기준)은 모두 명시적 상수이자 사용자 수정 가능 필드로 노출한다.
 * - 개인별 변수(ISA 일반형/서민형 비과세 한도, 소득 구간별 세액공제율, 연금 수령 시 연금소득세율)는
 *   사용자가 확인·선택하기 전까지 null로 두고, 비어 있으면 숫자를 만들어내지 않는다(needs_input).
 * - 납입액이 연간·누적 한도를 넘으면 초과 금액을 명시 경고하고, 초과분은 일반 계좌 과세로 분리 계산한다.
 * - IRP는 포트폴리오 위험자산 비중이 70%를 넘으면 명시적 한도 초과 경고를 낸다.
 */
import { TAX_RULES_2026, type AssetClass, type TaxRules } from './cost';

export type TaxAccountId = 'general' | 'isa' | 'pension_savings' | 'irp';

export interface TaxAccountRules {
	/** 기준 세법 연도 */
	taxYear: number;
	/** ISA 연간 납입 한도(원) — 법정 기준 2,000만 원 */
	isaAnnualLimit: number;
	/** ISA 누적 납입 한도(원) — 법정 기준 1억 원 */
	isaTotalLimit: number;
	/** ISA 의무가입기간(개월) — 법정 기준 36개월(3년) */
	isaMinMonths: number;
	/** ISA 비과세 한도(원) — 일반형 200만 / 서민형 400만(사용자 확인 필수, 미확인 시 null) */
	isaTaxFreeCap: number | null;
	/** ISA 비과세 초과 순이익 분리과세율(소수) — 법정 기준 9.9%(0.099) */
	isaExcessTaxRate: number;
	/** 연금저축·IRP 합산 연간 납입 한도(원) — 법정 기준 1,800만 원 */
	pensionAnnualTotalLimit: number;
	/** 연금저축 세액공제 대상 연간 한도(원) — 법정 기준 600만 원 */
	pensionSavingsCreditLimit: number;
	/** IRP(연금저축 합산) 세액공제 대상 연간 한도(원) — 법정 기준 900만 원 */
	irpCombinedCreditLimit: number;
	/** 세액공제율(소수) — 총급여 5,500만 이하 16.5%(0.165) / 초과 13.2%(0.132), 미확인 시 null */
	pensionTaxCreditRate: number | null;
	/** 연금 수령 시 연금소득세율(소수) — 연령별 5.5%/4.4%/3.3%, 미확인 시 null */
	pensionReceiptTaxRate: number | null;
	/** 연금계좌 중도 해지 시 기타소득세율(소수) — 법정 기준 16.5%(0.165) */
	pensionEarlyPenaltyRate: number;
	/** IRP 위험자산 투자 한도(소수) — 법정 기준 70%(0.70) */
	irpRiskyAssetCap: number;
}

/** 2026년 세법 법정 기준(개인별 확인 변수 3종은 null로 시작 — 임의 추정 금지) */
export const TAX_ACCOUNT_RULES_2026: TaxAccountRules = {
	taxYear: 2026,
	isaAnnualLimit: 20_000_000,
	isaTotalLimit: 100_000_000,
	isaMinMonths: 36,
	isaTaxFreeCap: null,
	isaExcessTaxRate: 0.099,
	pensionAnnualTotalLimit: 18_000_000,
	pensionSavingsCreditLimit: 6_000_000,
	irpCombinedCreditLimit: 9_000_000,
	pensionTaxCreditRate: null,
	pensionReceiptTaxRate: null,
	pensionEarlyPenaltyRate: 0.165,
	irpRiskyAssetCap: 0.7
};

export interface TaxAccountCompareInput {
	/** 초기 투자금(원) */
	start: number;
	/** 월 적립액(원) */
	monthly: number;
	/** 투자 기간(개월) */
	months: number;
	/** 목표일 세전 예상 금액(원) */
	grossEnd: number;
	/** 일반 계좌 세후 예상 금액(원, D2 기준) */
	generalNetEnd: number;
	/** 일반 계좌 총 세금(원, 양도세+배당세+거래세) */
	generalTaxPaid: number;
	assetClass: AssetClass;
	/** 포트폴리오 위험자산 비중(0~1). IRP 70% 한도 검사에 사용 */
	riskyAssetRatio: number;
	rules: TaxAccountRules;
}

export interface TaxAccountWarning {
	code:
		| 'annual_limit_exceeded'
		| 'total_limit_exceeded'
		| 'isa_min_period'
		| 'irp_risky_cap'
		| 'overseas_isa_note';
	message: string;
}

export interface TaxAccountOutcome {
	id: TaxAccountId;
	label: string;
	status: 'ready' | 'needs_input';
	missing: string[];
	/** 세후 예상 금액(원, 세액공제 환급액 포함). needs_input이면 null */
	netEnd: number | null;
	/** 일반 계좌 대비 절세 차이(원, 양수면 절세 유리). needs_input이면 null */
	deltaVsGeneral: number | null;
	/** 계좌 내 적용 세금 + 한도 초과분 일반 계좌 세금(원) */
	taxPaid: number | null;
	/** 누적 세액공제 환급액(원, 연금저축·IRP) */
	taxCreditTotal: number | null;
	/** 계좌 한도 내 납입 원금(원) */
	eligiblePrincipal: number;
	/** 한도 초과로 일반 계좌에 남는 원금(원) */
	overflowPrincipal: number;
	/** 연간 납입 한도 요약 문구 */
	limitSummary: string;
	/** 만기·중도 인출·투자 제약 */
	constraints: string[];
	/** 한도 초과·위험자산 초과·의무기간 미달 경고 */
	warnings: TaxAccountWarning[];
}

export interface TaxAccountComparison {
	taxYear: number;
	totalContribution: number;
	grossGain: number;
	accounts: TaxAccountOutcome[];
}

/**
 * 비용 입력이 없어 워터폴이 아직 없을 때 D2 세법 기준 일반 계좌 세금을 계산하는 보조 함수.
 * (해외주식 양도세 22%·연 250만 원 공제, 국내주식 소액주주 양도세 비과세)
 */
export function estimateGeneralBaseline(args: {
	totalContribution: number;
	grossEnd: number;
	assetClass: AssetClass;
	sellYears?: number;
	rules?: TaxRules;
}): { generalNetEnd: number; generalTaxPaid: number } {
	const rules = args.rules ?? TAX_RULES_2026;
	const gain = Math.max(0, args.grossEnd - args.totalContribution);
	if (args.assetClass === 'domestic_stock') {
		return { generalNetEnd: args.grossEnd, generalTaxPaid: 0 };
	}
	const sellYears = Math.max(1, Math.round(args.sellYears ?? 1));
	const gainPerYear = gain / sellYears;
	const taxablePerYear = Math.max(0, gainPerYear - rules.overseasCgtDeduction);
	const tax = taxablePerYear * rules.overseasCgtRate * sellYears;
	return { generalNetEnd: args.grossEnd - tax, generalTaxPaid: tax };
}

function fmtMan(won: number): string {
	const abs = Math.abs(Math.round(won));
	if (abs >= 100_000_000) return `${(abs / 100_000_000).toFixed(2).replace(/\.?0+$/, '')}억 원`;
	if (abs >= 10_000) return `${Math.round(abs / 10_000).toLocaleString('ko-KR')}만 원`;
	return `${abs.toLocaleString('ko-KR')}원`;
}

/** 연도별 납입액 배열(1년차 = 초기금 + 첫 해 적립, 이후 연도 = 남은 달 × 월 적립) */
function yearlyContributions(start: number, monthly: number, months: number): number[] {
	const years = Math.max(1, Math.ceil(months / 12));
	const out: number[] = [];
	let rem = months;
	for (let y = 0; y < years; y++) {
		const m = Math.min(12, rem);
		rem -= m;
		out.push((y === 0 ? start : 0) + m * monthly);
	}
	return out;
}

/** 연간·누적 한도를 연도별로 적용해 계좌 적격 원금과 초과분을 계산 */
function splitByLimits(args: {
	yearly: readonly number[];
	annualLimit: number;
	totalLimit: number;
	creditAnnualLimit?: number;
}): {
	eligible: number;
	overflow: number;
	creditEligible: number;
	annualExcessMax: number;
	totalExcess: number;
} {
	let eligible = 0;
	let overflow = 0;
	let creditEligible = 0;
	let annualExcessMax = 0;
	let totalCapRem = args.totalLimit;
	const rawTotal = args.yearly.reduce((a, b) => a + b, 0);

	for (const yAmt of args.yearly) {
		if (yAmt > args.annualLimit) {
			annualExcessMax = Math.max(annualExcessMax, yAmt - args.annualLimit);
		}
		const afterAnnual = Math.min(yAmt, args.annualLimit);
		const inAcct = Math.min(afterAnnual, totalCapRem);
		totalCapRem = Math.max(0, totalCapRem - inAcct);
		eligible += inAcct;
		overflow += Math.max(0, yAmt - inAcct);
		if (args.creditAnnualLimit !== undefined) {
			creditEligible += Math.min(inAcct, args.creditAnnualLimit);
		}
	}
	const totalExcess = Number.isFinite(args.totalLimit)
		? Math.max(0, rawTotal - args.totalLimit)
		: 0;
	return { eligible, overflow, creditEligible, annualExcessMax, totalExcess };
}

export function compareTaxAccounts(input: TaxAccountCompareInput): TaxAccountComparison {
	const {
		start,
		monthly,
		months,
		grossEnd,
		generalNetEnd,
		generalTaxPaid,
		assetClass,
		riskyAssetRatio,
		rules
	} = input;

	const totalContribution = Math.max(0, start) + Math.max(0, monthly) * Math.max(0, months);
	const grossGain = Math.max(0, grossEnd - totalContribution);
	const yearly = yearlyContributions(Math.max(0, start), Math.max(0, monthly), Math.max(0, months));

	// 1. 일반 계좌 (D2 기준선)
	const generalOutcome: TaxAccountOutcome = {
		id: 'general',
		label: '일반 계좌',
		status: 'ready',
		missing: [],
		netEnd: generalNetEnd,
		deltaVsGeneral: 0,
		taxPaid: generalTaxPaid,
		taxCreditTotal: 0,
		eligiblePrincipal: totalContribution,
		overflowPrincipal: 0,
		limitSummary: '납입 한도 없음',
		constraints: [
			'만기·중도 인출 제한 없음',
			assetClass === 'overseas_stock'
				? '해외주식 양도세 22%(연 250만 원 공제) · 배당 원천징수 적용'
				: '국내 상장주식 소액주주 양도세 비과세 · 배당 15.4% 원천징수'
		],
		warnings: []
	};

	// 2. 중개형 ISA
	const isaSplit = splitByLimits({
		yearly,
		annualLimit: rules.isaAnnualLimit,
		totalLimit: rules.isaTotalLimit
	});
	const isaWarnings: TaxAccountWarning[] = [];
	if (isaSplit.annualExcessMax > 0) {
		isaWarnings.push({
			code: 'annual_limit_exceeded',
			message: `연간 납입액이 ISA 연 한도(${fmtMan(rules.isaAnnualLimit)})를 최대 ${fmtMan(isaSplit.annualExcessMax)} 초과해요. 초과분은 일반 계좌 과세로 계산했어요.`
		});
	}
	if (isaSplit.totalExcess > 0) {
		isaWarnings.push({
			code: 'total_limit_exceeded',
			message: `총 납입액이 ISA 누적 한도(${fmtMan(rules.isaTotalLimit)})를 ${fmtMan(isaSplit.totalExcess)} 초과해요. 초과분은 일반 계좌 과세로 계산했어요.`
		});
	}
	if (months < rules.isaMinMonths) {
		isaWarnings.push({
			code: 'isa_min_period',
			message: `목표 기간(${months}개월)이 ISA 의무가입기간(${rules.isaMinMonths}개월) 미만이어서 비과세·분리과세 혜택을 받기 어려워요.`
		});
	}
	if (assetClass === 'overseas_stock') {
		isaWarnings.push({
			code: 'overseas_isa_note',
			message:
				'중개형 ISA는 해외주식 직접 매수가 불가하며, 국내 상장 해외지수 ETF 등으로 대체 투자 시 절세 비교 기준이에요.'
		});
	}

	const isaConstraints = [
		`의무가입기간 ${Math.round(rules.isaMinMonths / 12)}년(${rules.isaMinMonths}개월)`,
		'원금 범위 내 중도 인출 가능 · 수익 인출·중도 해지 시 비과세 혜택 상실',
		`비과세 한도 초과 순이익 ${(rules.isaExcessTaxRate * 100).toFixed(1)}% 분리과세`
	];

	let isaOutcome: TaxAccountOutcome;
	if (rules.isaTaxFreeCap === null || !Number.isFinite(rules.isaTaxFreeCap)) {
		isaOutcome = {
			id: 'isa',
			label: '중개형 ISA',
			status: 'needs_input',
			missing: ['ISA 유형(일반형 200만 / 서민형 400만) 또는 비과세 한도를 선택·입력해 주세요.'],
			netEnd: null,
			deltaVsGeneral: null,
			taxPaid: null,
			taxCreditTotal: 0,
			eligiblePrincipal: isaSplit.eligible,
			overflowPrincipal: isaSplit.overflow,
			limitSummary: `연 ${fmtMan(rules.isaAnnualLimit)} · 누적 ${fmtMan(rules.isaTotalLimit)}`,
			constraints: isaConstraints,
			warnings: isaWarnings
		};
	} else {
		const isaShare = totalContribution > 0 ? isaSplit.eligible / totalContribution : 1;
		const overflowShare = 1 - isaShare;
		const isaGain = grossGain * isaShare;
		const isaTax =
			months < rules.isaMinMonths
				? generalTaxPaid * isaShare
				: Math.max(0, isaGain - rules.isaTaxFreeCap) * rules.isaExcessTaxRate;
		const totalTax = isaTax + generalTaxPaid * overflowShare;
		const netEnd = generalNetEnd + (generalTaxPaid - totalTax);
		isaOutcome = {
			id: 'isa',
			label: '중개형 ISA',
			status: 'ready',
			missing: [],
			netEnd,
			deltaVsGeneral: netEnd - generalNetEnd,
			taxPaid: totalTax,
			taxCreditTotal: 0,
			eligiblePrincipal: isaSplit.eligible,
			overflowPrincipal: isaSplit.overflow,
			limitSummary: `연 ${fmtMan(rules.isaAnnualLimit)} · 누적 ${fmtMan(rules.isaTotalLimit)} · 비과세 ${fmtMan(rules.isaTaxFreeCap)}`,
			constraints: isaConstraints,
			warnings: isaWarnings
		};
	}

	// 3 & 4. 연금저축 · IRP 공통 빌더
	const buildPension = (kind: 'pension_savings' | 'irp'): TaxAccountOutcome => {
		const isIrp = kind === 'irp';
		const creditLimit = isIrp ? rules.irpCombinedCreditLimit : rules.pensionSavingsCreditLimit;
		const label = isIrp ? 'IRP (개인형 퇴직연금)' : '연금저축';
		const split = splitByLimits({
			yearly,
			annualLimit: rules.pensionAnnualTotalLimit,
			totalLimit: Number.POSITIVE_INFINITY,
			creditAnnualLimit: creditLimit
		});

		const warnings: TaxAccountWarning[] = [];
		if (split.annualExcessMax > 0) {
			warnings.push({
				code: 'annual_limit_exceeded',
				message: `연간 납입액이 연금계좌 합산 한도(${fmtMan(rules.pensionAnnualTotalLimit)})를 최대 ${fmtMan(split.annualExcessMax)} 초과해요. 초과분은 일반 계좌 과세로 계산했어요.`
			});
		}
		if (isIrp && riskyAssetRatio > rules.irpRiskyAssetCap + 1e-9) {
			warnings.push({
				code: 'irp_risky_cap',
				message: `위험자산 비중(${Math.round(riskyAssetRatio * 100)}%)이 IRP 위험자산 한도(${Math.round(rules.irpRiskyAssetCap * 100)}%)를 초과해요. 최소 ${Math.round((1 - rules.irpRiskyAssetCap) * 100)}%는 안전자산으로 유지해야 해요.`
			});
		}

		const constraints = isIrp
			? [
					`위험자산 투자 한도 ${Math.round(rules.irpRiskyAssetCap * 100)}% · 안전자산 ${Math.round((1 - rules.irpRiskyAssetCap) * 100)}% 의무`,
					`법정 사유 외 중도 인출 불가 · 해지 시 기타소득세 ${(rules.pensionEarlyPenaltyRate * 100).toFixed(1)}% 부과`,
					'만 55세 이후 연금 수령 시 연금소득세 적용 (연금저축·IRP 합산 연 납입 한도 1,800만 원)'
				]
			: [
					'만 55세 이후 연금 수령 시 연금소득세 적용 (5년 이상 가입·연금 수령 한도 기준)',
					`중도 해지·일시 인출 시 세액공제 원금+수익에 기타소득세 ${(rules.pensionEarlyPenaltyRate * 100).toFixed(1)}% 부과`,
					'연금저축·IRP 합산 연 납입 한도 1,800만 원'
				];

		const missing: string[] = [];
		if (rules.pensionTaxCreditRate === null || !Number.isFinite(rules.pensionTaxCreditRate)) {
			missing.push('세액공제율(16.5% / 13.2% 등 본인 소득 구간)을 선택·입력해 주세요.');
		}
		if (rules.pensionReceiptTaxRate === null || !Number.isFinite(rules.pensionReceiptTaxRate)) {
			missing.push('연금 수령 시 연금소득세율(5.5% / 4.4% / 3.3% 등)을 선택·입력해 주세요.');
		}

		const limitSummary = `연 납입 ${fmtMan(rules.pensionAnnualTotalLimit)} · 세액공제 연 ${fmtMan(creditLimit)}`;
		if (missing.length > 0) {
			return {
				id: kind,
				label,
				status: 'needs_input',
				missing,
				netEnd: null,
				deltaVsGeneral: null,
				taxPaid: null,
				taxCreditTotal: null,
				eligiblePrincipal: split.eligible,
				overflowPrincipal: split.overflow,
				limitSummary,
				constraints,
				warnings
			};
		}

		const inShare = totalContribution > 0 ? split.eligible / totalContribution : 1;
		const overflowShare = 1 - inShare;
		const inGain = grossGain * inShare;
		const taxCreditTotal = split.creditEligible * (rules.pensionTaxCreditRate as number);
		// 세액공제 받은 납입금 + 운용수익에 연금소득세 적용(세액공제 미적용 원금은 비과세)
		const pensionTax = (split.creditEligible + inGain) * (rules.pensionReceiptTaxRate as number);
		const totalTax = pensionTax + generalTaxPaid * overflowShare;
		const netEnd = generalNetEnd + (generalTaxPaid - totalTax) + taxCreditTotal;

		return {
			id: kind,
			label,
			status: 'ready',
			missing: [],
			netEnd,
			deltaVsGeneral: netEnd - generalNetEnd,
			taxPaid: totalTax,
			taxCreditTotal,
			eligiblePrincipal: split.eligible,
			overflowPrincipal: split.overflow,
			limitSummary,
			constraints,
			warnings
		};
	};

	return {
		taxYear: rules.taxYear,
		totalContribution,
		grossGain,
		accounts: [generalOutcome, isaOutcome, buildPension('pension_savings'), buildPension('irp')]
	};
}
