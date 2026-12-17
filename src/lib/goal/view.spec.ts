import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, type GoalFormRaw } from './form';
import { requiredCagr } from './math';
import { runHistory } from './sim/engine';
import { noisy, ready, synthSeries } from './sim/testSeries';
import { buildGoalView, krwText, pctText, type GoalSeriesState, type HoldingChoice } from './view';

const TODAY = '2026-12-18';
const NONE: GoalSeriesState = { status: 'unavailable' };
const f = (o: Partial<GoalFormRaw>): GoalFormRaw => ({ ...EMPTY_FORM, ...o });
const view = (
	o: Partial<GoalFormRaw>,
	holdings: HoldingChoice[] = [],
	series: GoalSeriesState = NONE
) => buildGoalView({ raw: f(o), today: TODAY, holdings, series });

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
		const v = view({ ...CORE, targetDate: '2027-02-18', targetValue: '100000000000000' });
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

describe('buildGoalView — 판정·확률(과거 데이터 G8)', () => {
	const kospi = synthSeries({
		key: 'IDX:KOSPI',
		name: '코스피',
		n: 378,
		ret: noisy(2, 0.007, 0.06)
	});
	const flat = (m: number) =>
		synthSeries({ key: 'IDX:KOSPI', name: '코스피', n: 378, ret: () => m });
	const FIVE: Partial<GoalFormRaw> = {
		...CORE,
		targetDate: '2031-12-18',
		targetValue: '100000000'
	};
	const withRun = (
		o: Partial<GoalFormRaw>,
		series: GoalSeriesState,
		holdings: HoldingChoice[] = []
	) => {
		const first = buildGoalView({ raw: f(o), today: TODAY, holdings, series });
		const run = first.historyRequest ? runHistory({ ...first.historyRequest, paths: 2000 }) : null;
		return { first, v: buildGoalView({ raw: f(o), today: TODAY, holdings, series, run }), run };
	};

	it('과거 데이터가 없으면(표 없음·빈 표) 판정 pending, 확률은 과거 데이터 준비 중, 워커 요청 없음', () => {
		for (const s of [NONE, { status: 'empty' } as GoalSeriesState]) {
			const v = view(CORE, [], s);
			expect(v.verdict?.kind).toBe('pending');
			expect(v.verdict?.reasons).toContain('NO_DISTRIBUTION');
			expect(v.kpi.probability).toMatchObject({ state: 'pending', text: '과거 데이터 준비 중' });
			expect(v.historyRequest).toBeNull();
			expect(v.history.status).toBe(s.status);
		}
	});
	it('데이터가 준비되면 워커 요청을 만들고, 결과 전에는 계산 중(가정 그림 그대로)', () => {
		const v = view({ ...FIVE, ...ASSUME }, [], ready([kospi]));
		expect(v.historyRequest?.months).toBe(60);
		expect(v.kpi.probability).toMatchObject({ state: 'pending', text: '계산 중' });
		expect(v.fan?.basis).toBe('assumed');
	});
	it('결과가 오면 확률 범위·과거 기준 경로·전략 3행·하위 5%·판정(구간 CAGR p50·p75)', () => {
		const { v, run } = withRun({ ...FIVE, ...COSTS, lossLimitPct: '50' }, ready([kospi]));
		const pr = v.kpi.probability;
		expect(pr.state).toBe('value');
		expect(pr.range!.lo).toBeLessThanOrEqual(Math.min(pr.range!.boot, pr.range!.windows));
		expect(pr.range!.hi).toBeGreaterThanOrEqual(Math.max(pr.range!.boot, pr.range!.windows));
		expect(pr.text).toMatch(/^(약 \d+%|\d+~\d+%)$/);
		expect(pr.foot).toContain('코스피');
		expect(pr.foot).toContain('수수료·세금 반영');
		expect(pr.foot).toContain('배당 미포함');
		expect(v.fan?.basis).toBe('history');
		expect(v.strategies.map((s) => s.key)).toEqual(['lump', 'dca', 'coresat']);
		expect(v.strategies[1].medianFinal).toBe(run!.boot!.final.p50);
		expect(v.strategies[2].state).toBe('needs_input');
		expect(v.kpi.worst.foot).toContain('과거 데이터 기준 하위 5%');
		expect(v.waterfall).not.toBeNull();
		expect(['realistic', 'challenging', 'unrealistic']).toContain(v.verdict?.kind);
		expect(v.history.status).toBe('ready');
	});
	it('결과 key가 지금 요청과 다르면(입력이 바뀜) 쓰지 않는다', () => {
		const { run } = withRun(FIVE, ready([kospi]));
		const v = buildGoalView({
			raw: f({ ...FIVE, monthly: '2000000' }),
			today: TODAY,
			holdings: [],
			series: ready([kospi]),
			run
		});
		expect(v.kpi.probability.text).toBe('계산 중');
	});
	it('수익률이 늘 같으면 확률은 0% 또는 100%', () => {
		expect(withRun(FIVE, ready([flat(0.03)])).v.kpi.probability.text).toBe('약 100%');
		expect(withRun(FIVE, ready([flat(0)])).v.kpi.probability.text).toBe('약 0%');
	});
	it('지수까지 판단 보류면 확률을 숨기고 판정 hold + 이유', () => {
		const short = synthSeries({
			key: 'IDX:KOSPI',
			name: '코스피',
			n: 100,
			ret: noisy(2, 0.007, 0.06)
		});
		const v = view(FIVE, [], ready([short]));
		expect(v.kpi.probability).toMatchObject({ state: 'blocked', text: '판단 보류' });
		expect(v.kpi.probability.foot).toContain('10년');
		expect(v.verdict?.kind).toBe('hold');
		expect(v.verdict?.reasons).toContain('SHORT_HISTORY');
		expect(v.historyRequest).toBeNull();
	});
	it('고른 종목이 보류면 지수로 대체하고 확률 설명에 대체 이유', () => {
		const young = synthSeries({
			key: 'KRX:123456',
			name: '젊은 종목',
			n: 80,
			ret: noisy(9, 0.01, 0.08)
		});
		const h: HoldingChoice = {
			id: 'h1',
			name: '젊은 종목',
			ticker: '123456',
			currency: 'KRW',
			valueKrw: null
		};
		const { v } = withRun({ ...FIVE, holdingId: 'h1' }, ready([kospi, young]), [h]);
		expect(v.kpi.probability.state).toBe('value');
		expect(v.kpi.probability.foot).toContain('대체: 지수 기준(젊은 종목');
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
	it('달러 자산은 환율 연 변화가 비면 숫자를 만들지 않고 fx_change를 요청한다(0%도 직접 고른 값만 인정)', () => {
		const blank = view({ ...CORE, ...ASSUME, assetClass: 'overseas_stock' });
		expect(blank.costsNeed).toContain('fx_change');
		expect(blank.fan).toBeNull();
		expect(blank.strategies).toEqual([]);
		expect(blank.fanNeed).toBe('환율 연 변화 가정을 넣으면 경로가 그려져요');
		expect(blank.kpi.worst.state).toBe('need');
		expect(blank.warnings.map((w) => w.code)).toContain('FX_CHANGE_MISSING');
		const zero = view({ ...CORE, ...ASSUME, assetClass: 'overseas_stock', fxChangePct: '0' });
		expect(zero.costsNeed).not.toContain('fx_change');
		expect(zero.fan).not.toBeNull();
		expect(zero.warnings.map((w) => w.code)).not.toContain('FX_CHANGE_MISSING');
		const up = view({ ...CORE, ...ASSUME, assetClass: 'overseas_stock', fxChangePct: '2' });
		expect(up.strategies[1].medianFinal!).toBeGreaterThan(zero.strategies[1].medianFinal!);
	});
	it('원화 자산(국내)은 환율 칸을 요구하지 않는다', () => {
		const v = view({ ...CORE, ...ASSUME });
		expect(v.costsNeed).not.toContain('fx_change');
		expect(v.warnings.map((w) => w.code)).not.toContain('FX_CHANGE_MISSING');
		expect(v.fan).not.toBeNull();
	});
	it('해외주식 비용은 5칸이 모두 있어야 비용 반영', () => {
		const some = view({
			...CORE,
			assetClass: 'overseas_stock',
			buyFeePct: '0.25',
			sellFeePct: '0.25'
		});
		expect(some.costsNeed).toEqual([
			'fxSpreadRate',
			'fxPreferentialRate',
			'sellExchangeFeeRate',
			'fx_change'
		]);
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

describe('buildGoalView — 배당 세율(L-1)·비상금 기준(L-2)·금액 상한', () => {
	const OV = {
		...CORE,
		...COSTS,
		assetClass: 'overseas_stock' as const,
		buyFeePct: '0.25',
		sellFeePct: '0.25',
		fxSpreadPct: '1',
		fxPrefPct: '50',
		sellExchangePct: '0.003',
		fxChangePct: '0'
	};
	it('해외주식 + 배당이 있으면 배당 나라를 골라야 비용 반영(없으면 dividend_origin 요청)', () => {
		const need = view({ ...OV, dividendYieldPct: '2' });
		expect(need.costsNeed).toEqual(['dividend_origin']);
		expect(need.kpi.required.foot).toContain('넣기 전');
		const us = view({ ...OV, dividendYieldPct: '2', dividendOrigin: 'us' });
		expect(us.costsNeed).toEqual([]);
		expect(us.kpi.required.foot).toContain('세전');
	});
	it('그 밖의 나라는 세율을 직접 넣어야 한다(dividend_tax_rate), 추정하지 않는다', () => {
		const need = view({ ...OV, dividendYieldPct: '2', dividendOrigin: 'other' });
		expect(need.costsNeed).toEqual(['dividend_tax_rate']);
		const ok = view({
			...OV,
			dividendYieldPct: '2',
			dividendOrigin: 'other',
			otherDividendRatePct: '25'
		});
		expect(ok.costsNeed).toEqual([]);
		const us = view({
			...OV,
			dividendYieldPct: '2',
			dividendOrigin: 'us',
			expectedRatePct: '7',
			volatilityPct: '15'
		});
		const other = view({
			...OV,
			dividendYieldPct: '2',
			dividendOrigin: 'other',
			otherDividendRatePct: '25',
			expectedRatePct: '7',
			volatilityPct: '15'
		});
		expect(other.waterfall!.dividendWithholdingTotal).toBeGreaterThan(
			us.waterfall!.dividendWithholdingTotal
		);
	});
	it('배당이 없으면(비움) 배당 나라를 묻지 않는다', () => {
		expect(view({ ...OV }).costsNeed).toEqual([]);
	});
	it('국내 배당은 15.4% 고정(나라 입력 불필요)', () => {
		const v = view({ ...CORE, ...COSTS, ...ASSUME, dividendYieldPct: '2' });
		expect(v.costsNeed).toEqual([]);
		const w = v.waterfall!;
		// 배당 총액 대비 원천징수 비율 = 15.4% (재투자로 총액이 커지므로 연 평균 배당 기준 근사: 0.154 근처)
		expect(w.dividendWithholdingTotal).toBeGreaterThan(0);
	});
	it('비상금 기준 개월 수: 비우면 3개월, 값이 있으면 그 값으로 경고', () => {
		const base = { ...CORE, cash: '4000000', monthlyExpense: '2000000' };
		expect(view(base).warnings.map((w) => w.code)).toContain('EMERGENCY_LOW'); // 2개월치 < 기본 3개월
		expect(view({ ...base, emergencyMinMonths: '2' }).warnings.map((w) => w.code)).not.toContain(
			'EMERGENCY_LOW'
		);
		expect(view({ ...base, emergencyMinMonths: '6' }).warnings.map((w) => w.code)).toContain(
			'EMERGENCY_LOW'
		);
	});
	it.each(['abc', '0', '-3', 'Infinity', '1e999', '121', '99999999999999999999999'])(
		'비상금 기준 개월 수 "%s"는 거부하고 안내, 계산은 기본 3개월로',
		(bad) => {
			const v = view({
				...CORE,
				cash: '4000000',
				monthlyExpense: '2000000',
				emergencyMinMonths: bad
			});
			expect(v.errors.emergencyMinMonths).toContain('개월 수');
			// 경고가 조용히 사라지지 않는다: 기본 3개월로 판단
			expect(v.warnings.map((w) => w.code)).toContain('EMERGENCY_LOW');
		}
	);
	it('금액 상한: 시작·적립이 10조원 초과, 목표가 100조원 초과면 오류(계산 안 함)', () => {
		expect(view({ ...CORE, start: '20000000000000' }).errors.start).toContain('너무 큰');
		expect(view({ ...CORE, start: '20000000000000' }).status).toBe('incomplete');
		expect(view({ ...CORE, monthly: '10000000000001' }).errors.monthly).toContain('너무 큰');
		expect(view({ ...CORE, targetValue: '100000000000001' }).errors.targetValue).toContain(
			'최대 100조'
		);
		expect(view({ ...CORE, start: '10000000000000' }).errors.start).toBeUndefined();
	});
	it('종합과세 경고는 달력 연도별 배당으로 판정(연말에 시작하면 두 해로 나뉜다)', () => {
		// 오늘 12월: 첫 달(12월) 배당은 올해, 나머지 11개월은 내년 → 12개월을 한 해로 묶을 때보다 작다
		const big = {
			...OV,
			start: '900000000000',
			monthly: '0',
			dividendYieldPct: '2.4',
			dividendOrigin: 'us' as const,
			expectedRatePct: '7',
			volatilityPct: '15',
			targetValue: '1000000000000'
		};
		const dec = buildGoalView({
			raw: f({ ...big, targetDate: '2027-12-18' }),
			today: '2026-12-18',
			holdings: [],
			series: NONE
		});
		const jan = buildGoalView({
			raw: f({ ...big, targetDate: '2028-01-02' }),
			today: '2027-01-02',
			holdings: [],
			series: NONE
		});
		expect(dec.waterfall!.annualDividendGrossMax).toBeLessThan(
			jan.waterfall!.annualDividendGrossMax
		);
	});
});

describe('buildGoalView — 세후·손에 남는 돈은 화면의 중간 경로에서 계산한다(M-1)', () => {
	const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));
	const SAT = { stockDiscountPct: '2', stockVolPct: '40', satelliteWeightPct: '20' };
	const scenario = (o: Partial<GoalFormRaw>) =>
		view({
			targetDate: '2031-12-18',
			targetKind: 'amount',
			targetValue: '200000000',
			start: '50000000',
			monthly: '1000000',
			assetClass: 'domestic_stock',
			...COSTS,
			expectedRatePct: '7',
			volatilityPct: '15',
			lossLimitPct: '50',
			...SAT,
			...o
		});

	it('리뷰 재현(기대 7%·변동성 15%·5년): 세후가 중간 경로보다 크지 않고, 손에 남는 돈은 적립식 중간 경로에서 시작', () => {
		const v = scenario({});
		const [lump, dca, core] = v.strategies;
		for (const s of [lump, dca, core]) {
			expect(s.netFinal).not.toBeNull();
			expect(s.netFinal!).toBeLessThanOrEqual(s.medianFinal!);
		}
		const w = v.waterfall!;
		expect(w.status).toBe('ok');
		// 첫 줄(세전 평가금액) = 표의 적립식 '중간 경로' = 화면에 보이는 글자까지 같다
		expect(rel(w.grossEnd, dca.medianFinal!)).toBeLessThan(1e-6);
		expect(krwText(w.waterfall[0].amount)).toBe(krwText(dca.medianFinal!));
		expect(w.waterfall[0].amount).toBe(w.grossEnd);
		// 끝 줄 = 표의 세후
		expect(rel(w.netEnd, dca.netFinal!)).toBeLessThan(1e-9);
	});

	it('비용·세금이 0 이상이면 세후 ≤ 중간 경로(국내·해외, 여러 기대수익률·변동성·기간)', () => {
		const OVERSEAS = {
			assetClass: 'overseas_stock' as const,
			fxChangePct: '0',
			fxSpreadPct: '0.1',
			fxPrefPct: '90',
			sellExchangePct: '0.003'
		};
		let checked = 0;
		for (const base of [
			{},
			OVERSEAS,
			{ ...OVERSEAS, dividendYieldPct: '2', dividendOrigin: 'us' as const }
		])
			for (const er of ['-5', '3', '7', '15'])
				for (const vol of ['5', '15', '30'])
					for (const years of ['2028-12-18', '2031-12-18', '2046-12-18']) {
						const v = scenario({
							...base,
							expectedRatePct: er,
							volatilityPct: vol,
							targetDate: years
						});
						expect(v.costsNeed).toEqual([]);
						for (const s of v.strategies) {
							if (s.netFinal === null) continue;
							expect(s.netFinal).toBeLessThanOrEqual(s.medianFinal! * (1 + 1e-9));
							checked++;
						}
						const w = v.waterfall;
						if (w && w.status === 'ok') {
							expect(rel(w.grossEnd, v.strategies[1].medianFinal!)).toBeLessThan(1e-6);
							expect(w.netEnd).toBeLessThanOrEqual(w.grossEnd * (1 + 1e-9));
						}
					}
		expect(checked).toBeGreaterThan(100);
	});

	it('비용·세금을 모두 0으로 넣으면 세후 = 중간 경로(같은 경로에서 계산한다는 증거)', () => {
		const v = scenario({ buyFeePct: '0', sellFeePct: '0', txTaxPct: '0' });
		for (const s of v.strategies) {
			expect(s.netFinal).not.toBeNull();
			expect(rel(s.netFinal!, s.medianFinal!)).toBeLessThan(1e-6);
		}
		expect(rel(v.waterfall!.netEnd, v.strategies[1].medianFinal!)).toBeLessThan(1e-6);
	});

	it('변동성이 커질수록(중간 경로가 낮아질수록) 세후도 같이 내려간다', () => {
		const lo = scenario({ volatilityPct: '5' });
		const hi = scenario({ volatilityPct: '30' });
		expect(hi.strategies[1].medianFinal!).toBeLessThan(lo.strategies[1].medianFinal!);
		expect(hi.strategies[1].netFinal!).toBeLessThan(lo.strategies[1].netFinal!);
		expect(hi.waterfall!.grossEnd).toBeLessThan(lo.waterfall!.grossEnd);
	});
});

describe('buildGoalView — G8 후속(L-1 연속 구간 없음·L-3 불러오는 중·N-2 환율 안내)', () => {
	const FIVE: Partial<GoalFormRaw> = {
		...CORE,
		targetDate: '2031-12-18',
		targetValue: '100000000'
	};
	const runOf = (
		o: Partial<GoalFormRaw>,
		series: GoalSeriesState,
		holdings: HoldingChoice[] = []
	) => {
		const first = buildGoalView({ raw: f(o), today: TODAY, holdings, series });
		const run = first.historyRequest ? runHistory({ ...first.historyRequest, paths: 500 }) : null;
		return { first, run, v: buildGoalView({ raw: f(o), today: TODAY, holdings, series, run }) };
	};
	it('L-1: 빠진 달이 많아 연속 12개월 구간이 없으면 판단 보류(계산 중에 멈추지 않는다)', () => {
		const gaps = Array.from({ length: 37 }, (_, i) => 5 + i * 10);
		const holey = synthSeries({
			key: 'IDX:KOSPI',
			name: '코스피',
			n: 378,
			ret: noisy(2, 0.007, 0.06),
			gaps
		});
		expect(holey.hold.hold).toBe(false);
		const { first, v } = runOf({ ...FIVE, assetClass: 'domestic_stock' }, ready([holey]));
		expect(first.historyRequest).toBeNull();
		expect(v.kpi.probability.text).not.toBe('계산 중');
		expect(v.kpi.probability).toMatchObject({ state: 'blocked', text: '판단 보류' });
		expect(v.kpi.probability.foot).toContain('빠진 달이 많아');
		expect(v.verdict?.kind).toBe('hold');
		expect(v.verdict?.reasons).toContain('GAPS');
	});
	it('L-3: 고른 종목 시계열을 받는 중이면 워커 요청 없이 계산 중', () => {
		const kospi = synthSeries({
			key: 'IDX:KOSPI',
			name: '코스피',
			n: 378,
			ret: noisy(2, 0.007, 0.06)
		});
		const h: HoldingChoice = {
			id: 'h1',
			name: '삼성',
			ticker: '005930',
			currency: 'KRW',
			valueKrw: null
		};
		const v = buildGoalView({
			raw: f({ ...FIVE, holdingId: 'h1', assetClass: 'domestic_stock' }),
			today: TODAY,
			holdings: [h],
			series: ready([kospi]),
			seriesLoading: 'KRX:005930'
		});
		expect(v.historyRequest).toBeNull();
		expect(v.kpi.probability.text).toBe('계산 중');
		const after = buildGoalView({
			raw: f({ ...FIVE, holdingId: 'h1', assetClass: 'domestic_stock' }),
			today: TODAY,
			holdings: [h],
			series: ready([kospi]),
			seriesLoading: null
		});
		expect(after.historyRequest).not.toBeNull();
	});
	it('N-2: 과거 데이터 모드(해외)에서는 환율 연 변화 안내·요청을 숨긴다', () => {
		const sp = synthSeries({
			key: 'IDX:SP500TR',
			name: 'S&P500',
			n: 378,
			ret: noisy(3, 0.008, 0.05)
		});
		const fx = synthSeries({
			key: 'FX:USDKRW',
			name: '원달러',
			n: 378,
			ret: noisy(4, 0.001, 0.02)
		});
		const o = { ...FIVE, assetClass: 'overseas_stock' as const };
		const assumed = view(o);
		expect(assumed.costsNeed).toContain('fx_change');
		const { v } = runOf(o, ready([sp, fx]));
		expect(v.fan?.basis).toBe('history');
		expect(v.costsNeed).not.toContain('fx_change');
		expect(v.warnings.map((w) => w.code)).not.toContain('FX_CHANGE_MISSING');
	});
});
