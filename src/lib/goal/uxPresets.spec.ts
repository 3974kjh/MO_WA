import { describe, expect, it } from 'vitest';
import { EMPTY_FORM } from './form';
import { normalizeProtectionConfig } from './glidePath';
import { EMPTY_RULES } from './rules';
import { COST_KEYS } from './savedPlan';
import {
	applyRiskProfile,
	approxYearsBetween,
	buildNewGoalSeed,
	detectRiskProfile,
	formatWonReadout,
	hasCustomAdvancedValues,
	isManWonClean,
	manWonToWon,
	NON_NUMERIC_MAN_ERROR,
	RISK_PROFILES,
	wonToManWon
} from './uxPresets';
import { normalizeWeightConfig } from './weights';

describe('§35 uxPresets (성향 3종 · 빈 상태 프리셋 · 만 원 변환)', () => {
	it('안정/균형/성장 성향 적용 시 수익률·변동성·손실한도·환율·물가만 채우고 수수료는 비워둔다(D1)', () => {
		for (const p of RISK_PROFILES) {
			const next = applyRiskProfile({ ...EMPTY_FORM }, p.id);
			expect(detectRiskProfile(next)).toBe(p.id);
			expect(next.fxChangePct).toBe('0');
			expect(next.inflationPct).toBe('2.5');
			for (const ck of COST_KEYS) {
				expect(next[ck]).toBe('');
			}
		}
		expect(detectRiskProfile(applyRiskProfile({ ...EMPTY_FORM }, 'balanced'))).toBe('balanced');
		expect(detectRiskProfile({ ...EMPTY_FORM, expectedRatePct: '12' })).toBeNull();
	});

	it('빈 상태 프리셋 3종(dca · lump · blank)과 알 수 없는 preset 처리', () => {
		const dca = buildNewGoalSeed('dca', '2026-12-19');
		expect(dca.fromPreset).toBe(true);
		expect(dca.title).toBe('적립식 장기 투자');
		expect(dca.form.targetValue).toBe('100000000');
		expect(dca.form.start).toBe('10000000');
		expect(dca.form.monthly).toBe('1000000');
		expect(dca.form.targetDate).toBe('2031-12-19');
		expect(detectRiskProfile(dca.form)).toBe('balanced');

		const lump = buildNewGoalSeed('lump', '2026-12-19');
		expect(lump.fromPreset).toBe(true);
		expect(lump.title).toBe('목돈 굴리기');
		expect(lump.form.targetValue).toBe('50000000');
		expect(lump.form.start).toBe('30000000');
		expect(lump.form.monthly).toBe('0');
		expect(lump.form.targetDate).toBe('2029-12-19');
		expect(detectRiskProfile(lump.form)).toBe('stable');

		const unknown = buildNewGoalSeed('weird', '2026-12-19');
		expect(unknown.presetId).toBe('blank');
		expect(unknown.fromPreset).toBe(false);
		expect(unknown.title).toBe('');
		expect(unknown.form.targetValue).toBe('');
	});

	it('고급 설정 커스텀 감지', () => {
		const base = buildNewGoalSeed('dca', '2026-12-19').form;
		const w = normalizeWeightConfig(undefined);
		const pr = normalizeProtectionConfig(undefined);
		expect(hasCustomAdvancedValues(base, EMPTY_RULES, w, pr)).toBe(false);
		expect(hasCustomAdvancedValues({ ...base, buyFeePct: '0.1' }, EMPTY_RULES, w, pr)).toBe(true);
		expect(hasCustomAdvancedValues({ ...base, expectedRatePct: '9' }, EMPTY_RULES, w, pr)).toBe(
			true
		);
	});

	it('만 원 ↔ 원 변환 및 읽기 표시', () => {
		expect(isManWonClean('100000000')).toBe(true);
		expect(isManWonClean('12345')).toBe(false);
		expect(wonToManWon('100000000')).toBe('10000');
		expect(manWonToWon('10000')).toEqual({ ok: true, won: '100000000' });
		expect(manWonToWon('1,000')).toEqual({ ok: true, won: '10000000' });
		expect(manWonToWon('1억')).toEqual({ ok: false, error: NON_NUMERIC_MAN_ERROR });
		expect(formatWonReadout('100000000')).toBe('= 1억 원 (100,000,000원)');
		expect(formatWonReadout('0', '월 적립 없음')).toBe('월 적립 없음');
		expect(approxYearsBetween('2026-12-19', '2031-12-19')).toBe(5);
	});
});
