import { describe, expect, it } from 'vitest';
import {
	breachShareOf,
	conservativeStockRate,
	judgeRequiredReturn,
	lossLimitCheck,
	LOSS_LIMIT_EXCLUDE_SHARE,
	sideBySide
} from './verdict';
import { futureValue } from './math';

const dist = { p50: 0.07, p75: 0.1, windows: 300 };
const judge = (required: number | null, distribution: typeof dist | null = dist, extra = {}) =>
	judgeRequiredReturn({ required, distribution, costsIncluded: true, ...extra });

describe('판정: 과거 분포 기준(중앙값 이하 현실적, 75% 이하 도전적, 그 위 비현실적)', () => {
	it('등급과 경계값(경계는 아래 등급)', () => {
		expect(judge(0.05).kind).toBe('realistic');
		expect(judge(0.07).kind).toBe('realistic'); // = p50
		expect(judge(0.0700001).kind).toBe('challenging');
		expect(judge(0.1).kind).toBe('challenging'); // = p75
		expect(judge(0.1000001).kind).toBe('unrealistic');
		expect(judge(-0.2).kind).toBe('realistic');
	});
	it('분포 기준 판정은 임시가 아니고 기준값을 함께 돌려준다', () => {
		const v = judge(0.08);
		expect(v).toMatchObject({
			basis: 'distribution',
			provisional: false,
			thresholds: { realisticMax: 0.07, challengingMax: 0.1 }
		});
	});
	it('판단 보류 분포면 등급을 만들지 않고 이유를 전한다', () => {
		const v = judge(0.05, { ...dist, hold: { hold: true, reasons: ['SHORT_HISTORY'] } } as never);
		expect(v).toMatchObject({ kind: 'hold', thresholds: null, reasons: ['SHORT_HISTORY'] });
	});
	it('분포가 없으면 pending — 근거 없는 등급을 만들지 않는다', () => {
		expect(judge(0.05, null)).toMatchObject({
			kind: 'pending',
			basis: 'none',
			reasons: ['NO_DISTRIBUTION']
		});
	});
	it('필요 수익률을 모르면(닿을 수 없음·입력 부족) pending', () => {
		expect(judge(null)).toMatchObject({ kind: 'pending', reasons: ['REQUIRED_RATE_UNKNOWN'] });
		expect(judge(NaN)).toMatchObject({ kind: 'pending' });
	});
	it('분포 값이 뒤집혔거나 깨졌으면 pending', () => {
		expect(judge(0.05, { p50: 0.1, p75: 0.07, windows: 10 })).toMatchObject({
			kind: 'pending',
			reasons: ['DISTRIBUTION_INVALID']
		});
		expect(judge(0.05, { p50: NaN, p75: 0.07, windows: 10 })).toMatchObject({ kind: 'pending' });
	});
	it('사용자 임시 기준은 분포가 없을 때만 쓰고 provisional 표시', () => {
		const manual = { realisticMax: 0.05, challengingMax: 0.08 };
		const v = judge(0.06, null, { manual });
		expect(v).toMatchObject({ kind: 'challenging', basis: 'manual', provisional: true });
		// 분포가 있으면 임시 기준을 무시
		expect(judge(0.06, dist, { manual })).toMatchObject({
			basis: 'distribution',
			kind: 'realistic'
		});
		// 깨진 임시 기준은 쓰지 않는다
		expect(judge(0.06, null, { manual: { realisticMax: 0.08, challengingMax: 0.05 } }).kind).toBe(
			'pending'
		);
	});
	it('비용 반영 여부를 그대로 전한다', () => {
		expect(
			judgeRequiredReturn({ required: 0.05, distribution: dist, costsIncluded: false })
				.costsIncluded
		).toBe(false);
	});
});

describe('손실 한도: 한도 초과 경로가 5%면 전략 제외', () => {
	it('기준은 5%', () => expect(LOSS_LIMIT_EXCLUDE_SHARE).toBe(0.05));
	it('경계: 4.99% 통과, 정확히 5% 제외, 5.01% 제외', () => {
		expect(lossLimitCheck(0.0499)).toEqual({ status: 'ok', breachShare: 0.0499 });
		expect(lossLimitCheck(0.05).status).toBe('excluded');
		expect(lossLimitCheck(500 / 10000).status).toBe('excluded');
		expect(lossLimitCheck(0.0501).status).toBe('excluded');
		expect(lossLimitCheck(0).status).toBe('ok');
		expect(lossLimitCheck(1).status).toBe('excluded');
	});
	it('계산하지 못했거나 범위 밖이면 unknown(제외도 통과도 아님)', () => {
		expect(lossLimitCheck(null)).toEqual({ status: 'unknown' });
		expect(lossLimitCheck(NaN)).toEqual({ status: 'unknown' });
		expect(lossLimitCheck(-0.1)).toEqual({ status: 'unknown' });
		expect(lossLimitCheck(1.1)).toEqual({ status: 'unknown' });
	});
	it('breachShareOf: 한도와 같은 낙폭은 넘은 것이 아니다', () => {
		const dd = [0.1, 0.3, 0.31, 0.5, 0.2];
		expect(breachShareOf(dd, 0.3)).toBeCloseTo(2 / 5, 12); // 0.31, 0.5
		expect(breachShareOf(dd, 1)).toBe(0);
		expect(breachShareOf([], 0.3)).toBeNull();
		expect(breachShareOf(dd, 0)).toBeNull();
		expect(breachShareOf([0.1, NaN], 0.3)).toBeNull();
	});
	it('20경로 중 1경로(5%)가 한도를 넘으면 제외', () => {
		const dd = Array.from({ length: 20 }, (_, i) => (i === 0 ? 0.4 : 0.1));
		expect(lossLimitCheck(breachShareOf(dd, 0.3)).status).toBe('excluded');
	});
});

describe('개별 종목: 지수 기대수익률 − 할인폭, 지수 ETF와 나란히', () => {
	it('할인폭이 있을 때만 숫자를 만든다', () => {
		expect(conservativeStockRate(0.08, 0.02)).toBeCloseTo(0.06, 12);
		expect(conservativeStockRate(0.08, null)).toBeNull();
		expect(conservativeStockRate(0.08, -0.01)).toBeNull();
		expect(conservativeStockRate(NaN, 0.02)).toBeNull();
		expect(conservativeStockRate(-0.5, 0.6)).toBeNull(); // -110%
	});
	it('나란히 보기: 종목은 할인된 수익률로, 지수 행은 항상 있다', () => {
		const a = sideBySide({
			start: 1e7,
			monthly: 1e5,
			months: 120,
			indexRate: 0.08,
			discount: 0.02
		});
		expect(a.index.annualRate).toBe(0.08);
		expect(a.stock?.annualRate).toBeCloseTo(0.06, 12);
		expect(a.index.finalValue).toBeCloseTo(
			futureValue({ start: 1e7, monthly: 1e5, annualRate: 0.08, months: 120 }),
			6
		);
		expect(a.stock!.finalValue).toBeLessThan(a.index.finalValue);
		const none = sideBySide({
			start: 1e7,
			monthly: 1e5,
			months: 120,
			indexRate: 0.08,
			discount: null
		});
		expect(none.stock).toBeNull();
		expect(none.index.label).toBe('index');
	});
});
