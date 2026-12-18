import { describe, expect, it } from 'vitest';
import {
	compareTaxAccounts,
	estimateGeneralBaseline,
	TAX_ACCOUNT_RULES_2026,
	type TaxAccountRules
} from './taxAccounts';

const CONFIRMED_RULES: TaxAccountRules = {
	...TAX_ACCOUNT_RULES_2026,
	isaTaxFreeCap: 2_000_000,
	pensionTaxCreditRate: 0.165,
	pensionReceiptTaxRate: 0.055
};

describe('G13 taxAccounts — fixed deterministic cases', () => {
	it('computes exact after-tax gain, tax, and tax-credit for all 4 accounts (일반, ISA 일반형, 연금저축, IRP)', () => {
		// 5 years (60 months), start 0, monthly 500,000 -> 6,000,000/yr, total 30,000,000
		// grossEnd = 50,000,000 -> grossGain = 20,000,000
		const totalContribution = 30_000_000;
		const grossEnd = 50_000_000;
		const base = estimateGeneralBaseline({
			totalContribution,
			grossEnd,
			assetClass: 'overseas_stock',
			sellYears: 1
		});
		// General overseas CGT: (20,000,000 - 2,500,000) * 0.22 = 3,850,000
		expect(base.generalTaxPaid).toBeCloseTo(3_850_000, 2);
		expect(base.generalNetEnd).toBeCloseTo(46_150_000, 2);

		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 500_000,
			months: 60,
			grossEnd,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 0.6,
			rules: CONFIRMED_RULES
		});

		const byId = Object.fromEntries(cmp.accounts.map((a) => [a.id, a]));

		// 1. General
		expect(byId.general.netEnd).toBeCloseTo(46_150_000, 2);
		expect(byId.general.deltaVsGeneral).toBe(0);

		// 2. ISA 일반형 (비과세 200만, 초과 1,800만 × 9.9% = 1,782,000)
		expect(byId.isa.status).toBe('ready');
		expect(byId.isa.taxPaid).toBeCloseTo(1_782_000, 2);
		expect(byId.isa.netEnd).toBeCloseTo(48_218_000, 2);
		expect(byId.isa.deltaVsGeneral).toBeCloseTo(2_068_000, 2);

		// 3. 연금저축 (연 600만 전액 공제대상 -> 5년 총 3,000만 × 16.5% = 4,950,000 환급)
		// 연금소득세: (30,000,000 + 20,000,000) × 5.5% = 2,750,000
		// netEnd = 50,000,000 - 2,750,000 + 4,950,000 = 52,200,000
		expect(byId.pension_savings.status).toBe('ready');
		expect(byId.pension_savings.taxCreditTotal).toBeCloseTo(4_950_000, 2);
		expect(byId.pension_savings.taxPaid).toBeCloseTo(2_750_000, 2);
		expect(byId.pension_savings.netEnd).toBeCloseTo(52_200_000, 2);

		// 4. IRP (연 600만 납입, 한도 900만 내, 위험자산 60% <= 70% 경고 없음)
		expect(byId.irp.status).toBe('ready');
		expect(byId.irp.warnings.some((w) => w.code === 'irp_risky_cap')).toBe(false);
		expect(byId.irp.netEnd).toBeCloseTo(52_200_000, 2);
	});

	it('ISA 서민형(비과세 400만) reduces ISA tax compared to 일반형(200만)', () => {
		const base = estimateGeneralBaseline({
			totalContribution: 30_000_000,
			grossEnd: 50_000_000,
			assetClass: 'overseas_stock'
		});
		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 500_000,
			months: 60,
			grossEnd: 50_000_000,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 0.7,
			rules: { ...CONFIRMED_RULES, isaTaxFreeCap: 4_000_000 }
		});
		const isa = cmp.accounts.find((a) => a.id === 'isa')!;
		// (20,000,000 - 4,000,000) * 0.099 = 1,584,000
		expect(isa.taxPaid).toBeCloseTo(1_584_000, 2);
		expect(isa.netEnd).toBeCloseTo(48_416_000, 2);
	});

	it('IRP outperforms 연금저축 when annual contribution is between 6M and 9M KRW', () => {
		// 9,000,000/yr for 5 years = 45,000,000 total
		const base = estimateGeneralBaseline({
			totalContribution: 45_000_000,
			grossEnd: 65_000_000,
			assetClass: 'overseas_stock'
		});
		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 750_000,
			months: 60,
			grossEnd: 65_000_000,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 0.7,
			rules: CONFIRMED_RULES
		});
		const ps = cmp.accounts.find((a) => a.id === 'pension_savings')!;
		const irp = cmp.accounts.find((a) => a.id === 'irp')!;
		expect(irp.taxCreditTotal!).toBeGreaterThan(ps.taxCreditTotal!);
		expect(irp.netEnd!).toBeGreaterThan(ps.netEnd!);
	});
});

describe('G13 warnings & strict D2 rules', () => {
	it('emits annual & cumulative overflow warnings and spills excess to general account', () => {
		// monthly 2,500,000 => 30,000,000/yr, 5 yrs = 150,000,000 total
		// Exceeds ISA annual (20M), ISA total (100M), and pension annual (18M)
		const base = estimateGeneralBaseline({
			totalContribution: 150_000_000,
			grossEnd: 200_000_000,
			assetClass: 'overseas_stock'
		});
		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 2_500_000,
			months: 60,
			grossEnd: 200_000_000,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 0.7,
			rules: CONFIRMED_RULES
		});
		const isa = cmp.accounts.find((a) => a.id === 'isa')!;
		expect(isa.warnings.some((w) => w.code === 'annual_limit_exceeded')).toBe(true);
		expect(isa.warnings.some((w) => w.code === 'total_limit_exceeded')).toBe(true);
		expect(isa.eligiblePrincipal).toBe(100_000_000);
		expect(isa.overflowPrincipal).toBe(50_000_000);

		const ps = cmp.accounts.find((a) => a.id === 'pension_savings')!;
		expect(ps.warnings.some((w) => w.code === 'annual_limit_exceeded')).toBe(true);
		expect(ps.eligiblePrincipal).toBe(90_000_000);
		expect(ps.overflowPrincipal).toBe(60_000_000);
	});

	it('emits explicit IRP 70% risky-asset cap warning when riskyAssetRatio > 0.7', () => {
		const base = estimateGeneralBaseline({
			totalContribution: 30_000_000,
			grossEnd: 40_000_000,
			assetClass: 'overseas_stock'
		});
		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 500_000,
			months: 60,
			grossEnd: 40_000_000,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 1.0,
			rules: CONFIRMED_RULES
		});
		const irp = cmp.accounts.find((a) => a.id === 'irp')!;
		expect(irp.warnings.some((w) => w.code === 'irp_risky_cap')).toBe(true);
		expect(irp.warnings.find((w) => w.code === 'irp_risky_cap')?.message).toContain('70%');
	});

	it('warns when horizon < 36 months for ISA and withholds tax benefit', () => {
		const base = estimateGeneralBaseline({
			totalContribution: 12_000_000,
			grossEnd: 18_000_000,
			assetClass: 'overseas_stock'
		});
		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 500_000,
			months: 24,
			grossEnd: 18_000_000,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 0.7,
			rules: CONFIRMED_RULES
		});
		const isa = cmp.accounts.find((a) => a.id === 'isa')!;
		expect(isa.warnings.some((w) => w.code === 'isa_min_period')).toBe(true);
		expect(isa.deltaVsGeneral).toBeCloseTo(0, 2);
	});

	it('never fabricates numbers when personal variables (ISA cap, credit rate, receipt tax) are blank/null', () => {
		const base = estimateGeneralBaseline({
			totalContribution: 30_000_000,
			grossEnd: 50_000_000,
			assetClass: 'overseas_stock'
		});
		const cmp = compareTaxAccounts({
			start: 0,
			monthly: 500_000,
			months: 60,
			grossEnd: 50_000_000,
			generalNetEnd: base.generalNetEnd,
			generalTaxPaid: base.generalTaxPaid,
			assetClass: 'overseas_stock',
			riskyAssetRatio: 0.7,
			rules: TAX_ACCOUNT_RULES_2026
		});
		for (const id of ['isa', 'pension_savings', 'irp'] as const) {
			const acc = cmp.accounts.find((a) => a.id === id)!;
			expect(acc.status).toBe('needs_input');
			expect(acc.netEnd).toBeNull();
			expect(acc.deltaVsGeneral).toBeNull();
			expect(acc.missing.length).toBeGreaterThan(0);
		}
	});
});
