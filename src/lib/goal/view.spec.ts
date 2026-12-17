import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, type GoalFormRaw } from './form';
import { requiredCagr } from './math';
import { buildGoalView, krwText, pctText, type HoldingChoice, type ReturnDataState } from './view';

const TODAY = '2026-12-18';
const NONE: ReturnDataState = { status: 'unavailable' };
const f = (o: Partial<GoalFormRaw>): GoalFormRaw => ({ ...EMPTY_FORM, ...o });
const view = (
	o: Partial<GoalFormRaw>,
	holdings: HoldingChoice[] = [],
	returns: ReturnDataState = NONE
) => buildGoalView({ raw: f(o), today: TODAY, holdings, returns });

/** 10년 뒤 2억, 시작 1천만, 월 100만 */
const CORE: Partial<GoalFormRaw> = {
	targetDate: '2036-12-18',
	targetKind: 'amount',
	targetValue: '200000000',
	start: '10000000',
	monthly: '1000000',
	assetClass: 'domestic_stock'
};
const COSTS: Partial<GoalFormRaw> = { buyFeePct: '0.015', sellFeePct: '0.015', txTaxPct: '0.18' };
const ASSUME: Partial<GoalFormRaw> = {
	expectedRatePct: '7',
	volatilityPct: '15',
	lossLimitPct: '50'
};

describe('표시용 글자', () => {
	it('krwText: 억·만 원 축약', () => {
		expect(krwText(9759)).toBe('9,759원');
		expect(krwText(24_141_484)).toBe('2,414만 원');
		expect(krwText(243_105_000)).toBe('2억 4,311만 원');
	});
	it('pctText: 소수 1자리, 끝의 0 생략, 음수는 − 기호', () => {
		expect(pctText(0.0712)).toBe('7.1%');
		expect(pctText(0.07)).toBe('7%');
		expect(pctText(-0.052)).toBe('\u22125.2%');
		expect(pctText(0.3, 0)).toBe('30%');
		expect(pctText(0)).toBe('0%');
	});
});

describe('buildGoalView — 상태', () => {
	it('아무것도 안 넣으면 empty, 확률 칸은 과거 데이터 준비 중', () => {
		const v = view({});
		expect(v.status).toBe('empty');
		expect(v.kpi.probability).toMatchObject({ state: 'pending', text: '과거 데이터 준비 중' });
		expect(v.kpi.required.state).toBe('need');
		expect(v.strategies).toEqual([]);
	});
	it('일부만 넣으면 incomplete + 빠진 칸 이름', () => {
		const v = view({ start: '1000000' });
		expect(v.status).toBe('incomplete');
		expect(v.missing).toEqual(['목표일', '목표', '월 적립']);
	});
	it('목표일이 과거면 error와 이유, 숫자 없음', () => {
		const v = view({ ...CORE, targetDate: '2026-12-01' });
		expect(v.status).toBe('error');
		expect(v.problem).toBe('목표일은 오늘보다 뒤여야 해요.');
		expect(v.kpi.required.state).toBe('blocked');
	});
	it('실질 목표인데 물가 입력이 없으면 error + 경고', () => {
		const v = view({ ...CORE, targetReal: true });
		expect(v.status).toBe('error');
		expect(v.warnings.map((w) => w.code)).toContain('INFLATION_MISSING');
	});
	it('같은 입력은 같은 결과(고정 시드)', () => {
		const a = view({ ...CORE, ...COSTS, ...ASSUME });
		const b = view({ ...CORE, ...COSTS, ...ASSUME });
		expect(JSON.stringify(b)).toBe(JSON.stringify(a));
	});
});

describe('buildGoalView — 필요 수익률', () => {
	it('비용 입력 전: math.requiredCagr와 같은 값, "넣기 전" 문구', () => {
		const v = view(CORE);
		expect(v.status).toBe('ok');
		const r = requiredCagr({ start: 1e7, monthly: 1e6, months: 120, target: 2e8 });
		expect(r.ok).toBe(true);
		if (r.ok) expect(v.kpi.required.text).toBe('연 ' + pctText(r.rate));
		expect(v.kpi.required.foot).toContain('넣기 전');
		expect(v.horizonText).toBe('10년');
		expect(v.months).toBe(120);
		expect(v.targetText).toBe('2억 원');
		expect(v.kpi.worst.state).toBe('need');
		expect(v.warnings.map((w) => w.code)).toEqual(
			expect.arrayContaining(['COSTS_MISSING', 'EMERGENCY_UNKNOWN'])
		);
	});
	it('비용 입력 후에는 세전 필요 수익률이 더 높다', () => {
		const before = view(CORE);
		const after = view({ ...CORE, ...COSTS });
		const num = (s: string) => Number(s.replace(/[^0-9.]/g, ''));
		expect(num(after.kpi.required.text)).toBeGreaterThan(num(before.kpi.required.text));
		expect(after.kpi.required.foot).toContain('세전');
		expect(after.warnings.map((w) => w.code)).not.toContain('COSTS_MISSING');
	});
	it('닿을 수 없는 목표는 blocked + UNREACHABLE 경고', () => {
		const v = view({ ...CORE, targetDate: '2027-02-18', targetValue: '1000000000000000' });
		expect(v.kpi.required.state).toBe('blocked');
		expect(v.warnings.map((w) => w.code)).toContain('UNREACHABLE');
	});
	it('이미 달성: 연 0% 이하', () => {
		const v = view({ ...CORE, targetValue: '20000000' });
		expect(v.kpi.required.text).toBe('연 0% 이하');
		expect(v.warnings.map((w) => w.code)).toContain('ALREADY_MET');
	});
	it('물가를 넣고 실질 목표면 실질 수익률도 보인다', () => {
		const v = view({ ...CORE, targetReal: true, inflationPct: '2.5' });
		expect(v.status).toBe('ok');
		expect(v.kpi.required.foot).toContain('실질');
	});
	it('수익률 목표(연 8%)는 시작·적립을 8%로 굴린 금액으로 바꿔 필요 수익률이 8%가 된다', () => {
		const v = view({ ...CORE, targetKind: 'annualReturn', targetValue: '8' });
		expect(v.kpi.required.text).toBe('연 8%');
	});
});

describe('buildGoalView — 판정(데이터 연결 자리)', () => {
	it('과거 데이터가 없으면 판정은 pending(숫자·등급을 만들지 않는다)', () => {
		const v = view(CORE);
		expect(v.verdict?.kind).toBe('pending');
		expect(v.verdict?.reasons).toContain('NO_DISTRIBUTION');
	});
	it('분포가 들어오면 현실적/도전적/비현실적, 보류면 hold', () => {
		const dist = (p50: number, p75: number, hold = false) =>
			({
				status: 'ready',
				distribution: {
					p50,
					p75,
					windows: 200,
					hold: { hold, reasons: hold ? ['SHORT_HISTORY'] : [] }
				}
			}) as ReturnDataState;
		expect(view(CORE, [], dist(0.2, 0.3)).verdict?.kind).toBe('realistic');
		expect(view(CORE, [], dist(0.05, 0.2)).verdict?.kind).toBe('challenging');
		expect(view(CORE, [], dist(0.01, 0.03)).verdict?.kind).toBe('unrealistic');
		expect(view(CORE, [], dist(0.2, 0.3, true)).verdict).toMatchObject({
			kind: 'hold',
			reasons: ['SHORT_HISTORY']
		});
		// 확률 칸은 엔진(G8) 전까지 계속 준비 중
		expect(view(CORE, [], dist(0.2, 0.3)).kpi.probability.state).toBe('pending');
	});
});

describe('buildGoalView — 가정 경로·전략 비교', () => {
	it('가정이 없으면 경로 차트 자리에 필요한 칸을 알려 준다', () => {
		const v = view({ ...CORE, expectedRatePct: '7' });
		expect(v.fan).toBeNull();
		expect(v.fanNeed).toBe('연 변동성 가정을 넣으면 경로가 그려져요');
		expect(v.strategies).toEqual([]);
	});
	it('가정이 있으면 부채꼴 + 전략 3행 + 최악의 경우 KPI', () => {
		const v = view({ ...CORE, ...COSTS, ...ASSUME });
		expect(v.fan).not.toBeNull();
		expect(v.fan!.points[0].month).toBe(0);
		expect(v.fan!.points.at(-1)!.month).toBe(120);
		expect(v.fan!.principal).toHaveLength(v.fan!.points.length);
		expect(v.fan!.principal.at(-1)).toBe(130_000_000);
		expect(v.fan!.target).toBe(200_000_000);
		expect(v.strategies.map((s) => s.key)).toEqual(['lump', 'dca', 'coresat']);
		expect(v.kpi.worst.state).toBe('value');
		expect(v.kpi.worst.foot).toContain('가정 기준');
		const dca = v.strategies[1];
		expect(dca.state).toBe('ok');
		expect(dca.principal).toBe(130_000_000);
		expect(dca.netFinal).not.toBeNull();
		expect(dca.netFinal!).toBeLessThan(dca.medianFinal! * 1.2);
		expect(v.waterfall?.status).toBe('ok');
		expect(dca.worstFinal!).toBeLessThan(dca.medianFinal!);
		expect(v.strategies[2]).toMatchObject({ state: 'needs_input' });
		expect(v.strategies[2].reason).toContain('종목 할인폭');
	});
	it('거치식은 시작 금액만(적립 없음): 원금이 시작 금액', () => {
		const v = view({ ...CORE, ...ASSUME });
		expect(v.strategies[0]).toMatchObject({ key: 'lump', principal: 10_000_000 });
		expect(v.strategies[0].medianFinal!).toBeLessThan(v.strategies[1].medianFinal!);
	});
	it('시작 금액 0이면 거치식은 계산하지 않는다', () => {
		const v = view({ ...CORE, ...ASSUME, start: '0' });
		expect(v.strategies[0]).toMatchObject({
			state: 'needs_input',
			reason: '시작 금액이 있어야 계산돼요'
		});
	});
	it('손실 한도를 넘는 경로가 5% 이상이면 회색(excluded)과 이유', () => {
		const v = view({ ...CORE, expectedRatePct: '7', volatilityPct: '35', lossLimitPct: '30' });
		const dca = v.strategies[1];
		expect(dca.state).toBe('excluded');
		expect(dca.reason).toContain('손실 한도(30%)');
		expect(dca.breachShare!).toBeGreaterThanOrEqual(0.05);
	});
	it('손실 한도가 비면 unchecked + 입력 안내(숫자는 보인다)', () => {
		const v = view({ ...CORE, expectedRatePct: '7', volatilityPct: '15' });
		expect(v.strategies[1]).toMatchObject({
			state: 'unchecked',
			reason: '최대 손실 한도를 넣으면 확인해 드려요'
		});
		expect(v.strategies[1].medianFinal).not.toBeNull();
	});
	it('코어·위성: 종목 가정 3개가 다 있으면 계산, 종목 할인폭이 클수록 중간 결과가 낮다', () => {
		const sat = { stockDiscountPct: '2', stockVolPct: '40', satelliteWeightPct: '20' };
		const a = view({ ...CORE, ...ASSUME, ...sat });
		const b = view({ ...CORE, ...ASSUME, ...sat, stockDiscountPct: '6' });
		expect(a.strategies[2].state).not.toBe('needs_input');
		expect(b.strategies[2].medianFinal!).toBeLessThan(a.strategies[2].medianFinal!);
		// 위성은 변동성이 커서 나쁜 쪽(하위 5%)이 지수만 쓸 때보다 낮다
		expect(a.strategies[2].worstFinal!).toBeLessThan(a.strategies[1].worstFinal!);
	});
	it('필요 월 적립: 내 가정 수익률일 때(비용 전/후)', () => {
		const before = view({ ...CORE, expectedRatePct: '7' });
		const after = view({ ...CORE, ...COSTS, expectedRatePct: '7' });
		expect(before.monthlyNeed?.foot).toContain('넣기 전');
		expect(after.monthlyNeed?.foot).toContain('수수료·세금을 뺀');
		const num = (s: string) => Number(s.replace(/[^0-9.]/g, ''));
		expect(num(after.monthlyNeed!.text)).toBeGreaterThan(0);
	});
});

describe('buildGoalView — 해외 자산·환율·경고', () => {
	const usd: HoldingChoice = {
		id: 'h1',
		name: '알파벳',
		ticker: 'GOOGL',
		currency: 'USD',
		valueKrw: null
	};
	it('달러 보유 종목을 고르면 해외주식, 환율이 없으면 FX_MISSING 경고', () => {
		const v = view({ ...CORE, holdingId: 'h1' }, [usd]);
		expect(v.assetClass).toBe('overseas_stock');
		expect(v.warnings.find((w) => w.code === 'FX_MISSING')?.severity).toBe('block');
	});
	it('환율 변화 가정이 비면 0%로 계산했다고 알린다, 넣으면 원화 수익률로 바뀐다', () => {
		const flat = view({ ...CORE, ...ASSUME, assetClass: 'overseas_stock' });
		expect(flat.warnings.map((w) => w.code)).toContain('FX_ASSUMED_FLAT');
		const fx = view({ ...CORE, ...ASSUME, assetClass: 'overseas_stock', fxChangePct: '2' });
		expect(fx.warnings.map((w) => w.code)).not.toContain('FX_ASSUMED_FLAT');
		expect(fx.strategies[1].medianFinal!).toBeGreaterThan(flat.strategies[1].medianFinal!);
	});
	it('해외주식 비용은 5칸이 모두 있어야 비용 반영', () => {
		const some = view({
			...CORE,
			assetClass: 'overseas_stock',
			buyFeePct: '0.25',
			sellFeePct: '0.25'
		});
		expect(some.costsNeed).toEqual(['fxSpreadRate', 'fxPreferentialRate', 'sellExchangeFeeRate']);
		expect(some.kpi.required.foot).toContain('넣기 전');
	});
	it('3년 안 목표·비상금 경고', () => {
		const v = view({
			...CORE,
			targetDate: '2028-06-18',
			needsWithin3y: '20000000',
			cash: '1000000',
			monthlyExpense: '2000000'
		});
		const codes = v.warnings.map((w) => w.code);
		expect(codes).toEqual(
			expect.arrayContaining(['SHORT_HORIZON', 'NEEDS_WITHIN_3Y', 'EMERGENCY_LOW'])
		);
	});
	it('틀린 칸은 오류로 남고 그 값은 모르는 값 취급', () => {
		const v = view({ ...CORE, expectedRatePct: 'abc', volatilityPct: '15' });
		expect(v.errors.expectedRatePct).toBeDefined();
		expect(v.fan).toBeNull();
	});
});
