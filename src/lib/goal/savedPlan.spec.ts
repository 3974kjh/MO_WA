import { describe, expect, it } from 'vitest';
import { EMPTY_FORM } from './form';
import { EMPTY_RULES } from './rules';
import { checkPlanDraft, draftFromColumns, type PlanDraft } from './savedPlan';

const draft = (over: Partial<PlanDraft> = {}): PlanDraft => ({
	title: ' 노후 ',
	form: {
		...EMPTY_FORM,
		targetDate: '2036-12-31',
		targetKind: 'annualReturn',
		targetValue: '7',
		start: '1,000,000',
		monthly: '500000',
		lossLimitPct: '20',
		buyFeePct: '0.25'
	},
	rules: { ...EMPTY_RULES, refPrice: '270', tiers: [{ drop: '10', extra: '50' }] },
	instruments: [{ holdingId: 'p1', name: 'A', ticker: null, currency: 'KRW', aiExposed: false }],
	...over
});

describe('checkPlanDraft (G5)', () => {
	it('핵심 4칸이 있고 오류가 없으면 DB 칸을 해석 값으로', () => {
		const r = checkPlanDraft(draft());
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.columns).toMatchObject({
			title: '노후',
			target_kind: 'annual_return',
			target_value: 7,
			start_amount: 1000000,
			monthly_amount: 500000,
			max_drawdown_pct: 20,
			schema_version: 1
		});
		expect(r.columns.cost_profile.buyFeePct).toBe('0.25');
		expect(r.columns.assumptions.form).not.toHaveProperty('buyFeePct');
		expect(r.columns.assumptions.form.start).toBe('1,000,000');
	});
	it('빈 핵심 칸·이름·오류 칸·규칙 오류는 저장 불가(숫자를 만들지 않는다)', () => {
		expect(checkPlanDraft(draft({ title: '  ' })).ok).toBe(false);
		expect(checkPlanDraft(draft({ title: 'x'.repeat(41) })).ok).toBe(false);
		for (const k of ['targetDate', 'targetValue', 'start', 'monthly'] as const) {
			const d = draft();
			d.form[k] = '';
			expect(checkPlanDraft(d).ok).toBe(false);
		}
		const bad = draft();
		bad.form.monthly = '1,000만';
		expect(checkPlanDraft(bad).ok).toBe(false);
		expect(
			checkPlanDraft(draft({ rules: { ...EMPTY_RULES, tiers: [{ drop: '10', extra: '50' }] } })).ok
		).toBe(false);
	});
	it('저장 → 읽기 왕복: 입력 글자 그대로(빈 칸은 빈 칸)', () => {
		const d = draft();
		const r = checkPlanDraft(d);
		if (!r.ok) throw new Error('not ok');
		const back = draftFromColumns(r.columns);
		expect(back.form).toEqual(d.form);
		expect(back.rules).toEqual(d.rules);
		expect(back.instruments).toEqual(d.instruments);
		expect(back.form.inflationPct).toBe('');
	});
});
