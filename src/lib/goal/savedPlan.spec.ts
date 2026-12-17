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

describe('checkPlanDraft — DB가 거절할 글자·크기(G5 L-1)', () => {
	const inst = (i: number, name: string) => ({
		holdingId: 'p' + i,
		name,
		ticker: null,
		currency: 'KRW' as const,
		aiExposed: false
	});
	it('NUL·짝 없는 서로게이트(이름·종목·입력 칸·키)는 칸 안내 메시지', () => {
		const msg = (d: PlanDraft, lr?: Record<string, string>) => {
			const r = checkPlanDraft(d, lr);
			return r.ok ? '' : r.message;
		};
		expect(msg(draft({ title: 'a\u0000b' }))).toContain('계획 이름');
		expect(msg(draft({ title: 'a\udc00' }))).toContain('계획 이름');
		expect(msg(draft({ instruments: [inst(1, 'x\ud83d')] }))).toContain('종목 이름');
		const f = draft();
		(f.form as unknown as Record<string, string>).extra = 'a\u0000';
		expect(msg(f)).toContain('입력 칸');
		expect(msg(draft(), { ['k\u0000']: '1' })).toContain('입력 칸');
		// 짝이 맞는 이모지·한글은 괜찮다
		expect(checkPlanDraft(draft({ title: '노후 😀' })).ok).toBe(true);
	});
	it('종목 목록이 저장 크기(8192B)를 넘으면 줄이라는 안내', () => {
		const many = Array.from({ length: 30 }, (_, i) => inst(i, '가'.repeat(80)));
		const r = checkPlanDraft(draft({ instruments: many }));
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.message).toContain('종목 목록이 너무 길어요');
		const few = Array.from({ length: 30 }, (_, i) => inst(i, 'A' + i));
		expect(checkPlanDraft(draft({ instruments: few })).ok).toBe(true);
	});
	it('같은 종목(holdingId) 두 번은 저장 불가(I-3)', () => {
		const r = checkPlanDraft(draft({ instruments: [inst(1, 'A'), inst(1, 'B')] }));
		expect(r.ok).toBe(false);
	});
});
