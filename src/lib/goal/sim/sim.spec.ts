import { describe, expect, it } from 'vitest';
import { futureValue } from '../math';
import { blockBootstrap, BOOT_PATHS } from './bootstrap';
import { runHistory } from './engine';
import { quantile, shareAtLeast } from './paths';
import { planHistory } from './plan';
import { blendMonthly, historyMonthsOf, krwMonthlyReturns } from './series';
import { noisy, ready, synthSeries } from './testSeries';
import { rollingWindows, windowStarts } from './windows';

const close = (a: number, b: number, tol = 1e-9) =>
	Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

describe('series — 원화 월 수익률', () => {
	it('원화 시리즈: 빠진 달은 NaN(보간 없음), 앞뒤 수익률 모두 빠진다', () => {
		const s = {
			series_key: 'KRX:005930',
			currency: 'KRW' as const,
			first_month: '2020-01',
			levels: [100, 110, null, 121, 133.1]
		};
		const r = krwMonthlyReturns(s, null)!;
		expect(r.first).toBe('2020-02');
		expect(close(r.r[0], 0.1)).toBe(true);
		expect(Number.isNaN(r.r[1])).toBe(true);
		expect(Number.isNaN(r.r[2])).toBe(true);
		expect(close(r.r[3], 0.1)).toBe(true);
		expect(historyMonthsOf(r)).toBe(2);
	});
	it('달러 시리즈는 같은 달 환율과 (1+r)(1+fx)−1, 겹치는 달만', () => {
		const s = {
			series_key: 'US:SPY',
			currency: 'USD' as const,
			first_month: '2020-01',
			levels: [100, 110, 99]
		};
		const fx = {
			series_key: 'FX:USDKRW',
			currency: 'KRW' as const,
			first_month: '2020-02',
			levels: [1000, 1050]
		};
		const r = krwMonthlyReturns(s, fx)!;
		expect(r.first).toBe('2020-03');
		expect(r.r.length).toBe(1);
		expect(close(r.r[0], (1 - 0.1) * 1.05 - 1)).toBe(true);
		expect(krwMonthlyReturns(s, null)).toBeNull();
	});
	it('코어·위성: 위성에 생존 편향 할인 (1+r)/(1+d)^(1/12)−1, 겹치는 달만', () => {
		const core = { first: '2020-01', r: new Float64Array([0.01, 0.01, 0.01]) };
		const sat = { first: '2020-02', r: new Float64Array([0, 0, 0, 0]) };
		const b = blendMonthly(core, sat, 0.25, 0.04)!;
		expect(b.first).toBe('2020-02');
		expect(b.r.length).toBe(2);
		expect(close(b.r[0], 0.75 * 0.01 + 0.25 * (1 / Math.pow(1.04, 1 / 12) - 1))).toBe(true);
	});
});

describe('windows / bootstrap', () => {
	it('구간 시작은 빈 달이 낀 구간을 건너뛴다', () => {
		const r = new Float64Array([0.01, 0.01, NaN, 0.01, 0.01, 0.01]);
		expect(windowStarts(r, 2)).toEqual([0, 3, 4]);
		expect(windowStarts(r, 4)).toEqual([]);
	});
	it('수익률이 늘 같으면 모든 구간·경로의 만기 금액이 futureValue와 같다', () => {
		const m = 0.006;
		const r = new Float64Array(200).fill(m);
		const annual = Math.pow(1 + m, 12) - 1;
		const fv = futureValue({ start: 1e7, monthly: 1e6, annualRate: annual, months: 60 });
		const w = rollingWindows({ r, months: 60, start: 1e7, monthly: 1e6 })!;
		expect(w.n).toBe(141);
		expect(close(w.dcaSorted[0], fv, 1e-9)).toBe(true);
		expect(close(w.dcaSorted[w.n - 1], fv, 1e-9)).toBe(true);
		expect(close(quantile(w.cagrSorted, 0.5), annual, 1e-9)).toBe(true);
		const b = blockBootstrap({ r, months: 60, start: 1e7, monthly: 1e6, paths: 500 })!;
		expect(close(b.final.p5, fv, 1e-9) && close(b.final.p90, fv, 1e-9)).toBe(true);
		expect(b.drawdowns.every((d) => d === 0)).toBe(true);
	});
	it('고정 시드: 같은 입력은 같은 결과, 시드가 다르면 다르다(기본 10,000경로)', () => {
		const f = noisy(7, 0.007, 0.06);
		const r = Float64Array.from({ length: 240 }, (_, i) => f(i));
		const a = blockBootstrap({ r, months: 120, start: 1e7, monthly: 1e6 })!;
		const b = blockBootstrap({ r, months: 120, start: 1e7, monthly: 1e6 })!;
		const c = blockBootstrap({ r, months: 120, start: 1e7, monthly: 1e6, seed: 1 })!;
		expect(a.n).toBe(BOOT_PATHS);
		expect(Array.from(a.dcaSorted)).toEqual(Array.from(b.dcaSorted));
		expect(a.final.p50).not.toBe(c.final.p50);
		expect(a.final.p5).toBeLessThan(a.final.p50);
		expect(a.final.p50).toBeLessThan(a.final.p90);
	});
	it('shareAtLeast: 이상인 비율', () => {
		const s = new Float64Array([1, 2, 2, 3]);
		expect(shareAtLeast(s, 2)).toBe(0.75);
		expect(shareAtLeast(s, 3.1)).toBe(0);
		expect(shareAtLeast(s, 0)).toBe(1);
	});
	it('엔진: 같은 요청은 같은 결과, 코어·위성도 함께', () => {
		const f = noisy(3, 0.006, 0.05);
		const target = { first: '2006-01', r: Float64Array.from({ length: 240 }, (_, i) => f(i)) };
		const req = {
			key: 'k',
			months: 60,
			start: 1e7,
			monthly: 1e6,
			target,
			coresat: target,
			paths: 2000
		};
		const x = runHistory(req);
		const y = runHistory(req);
		expect(x.key).toBe('k');
		expect(x.boot!.final).toEqual(y.boot!.final);
		expect(x.coresat!.boot!.final).toEqual(x.boot!.final);
		expect(x.windows!.n).toBe(181);
	});
});

describe('planHistory — 판단 보류(R5·N4)와 대체', () => {
	const fx = synthSeries({ key: 'FX:USDKRW', n: 300, ret: noisy(11, 0.001, 0.02) });
	const spx = synthSeries({
		key: 'IDX:SP500TR',
		name: 'S&P 500 TR',
		n: 300,
		ret: noisy(1, 0.007, 0.05)
	});
	const kospi = synthSeries({
		key: 'IDX:KOSPI',
		name: '코스피',
		n: 300,
		ret: noisy(2, 0.005, 0.06)
	});
	const base = { months: 60, start: 1e7, monthly: 1e6, satellite: null };

	it('표가 없거나 비었으면 그대로(준비 중)', () => {
		expect(
			planHistory({
				...base,
				state: { status: 'unavailable' },
				holdingKey: null,
				assetClass: 'domestic_stock'
			}).status
		).toBe('unavailable');
		expect(
			planHistory({
				...base,
				state: { status: 'empty' },
				holdingKey: null,
				assetClass: 'domestic_stock'
			}).status
		).toBe('empty');
		expect(
			planHistory({ ...base, state: ready([]), holdingKey: null, assetClass: 'domestic_stock' })
				.status
		).toBe('empty');
	});
	it('종목을 안 고르면 자산 종류별 기준 지수(해외 SP500TR, 국내 KOSPI), 달러는 환율과 함께', () => {
		const o = planHistory({
			...base,
			state: ready([fx, spx, kospi]),
			holdingKey: null,
			assetClass: 'overseas_stock'
		});
		expect(o.status === 'ready' && o.used.key).toBe('IDX:SP500TR');
		expect(o.status === 'ready' && o.used.withFx).toBe(true);
		const d = planHistory({
			...base,
			state: ready([fx, spx, kospi]),
			holdingKey: null,
			assetClass: 'domestic_stock'
		});
		expect(d.status === 'ready' && d.used.key).toBe('IDX:KOSPI');
		expect(d.status === 'ready' && d.used.withFx).toBe(false);
	});
	it('달러 자산인데 환율이 없으면 FX_MISSING → 다음 지수(SPY)도 같아 판단 보류', () => {
		const spy = synthSeries({ key: 'US:SPY', n: 300, ret: noisy(5, 0.007, 0.05) });
		const p = planHistory({
			...base,
			state: ready([spx, spy]),
			holdingKey: null,
			assetClass: 'overseas_stock'
		});
		expect(p.status).toBe('hold');
		if (p.status === 'hold') {
			expect(p.tried.map((t) => t.key)).toEqual(['IDX:SP500TR', 'US:SPY']);
			expect(p.tried[0].reasons).toContain('FX_MISSING');
		}
	});
	it('고른 종목 이력이 120개월 미만이면 지수로 대체하고 이유를 남긴다', () => {
		const young = synthSeries({
			key: 'KRX:123456',
			name: '젊은 종목',
			n: 80,
			ret: noisy(9, 0.01, 0.08)
		});
		const p = planHistory({
			...base,
			state: ready([kospi, young]),
			holdingKey: 'KRX:123456',
			assetClass: 'domestic_stock',
			satellite: { weight: 0.2, discount: 0.02 }
		});
		expect(p.status).toBe('ready');
		if (p.status === 'ready') {
			expect(p.used.key).toBe('IDX:KOSPI');
			expect(p.fallbackFrom).toMatchObject({ key: 'KRX:123456', name: '젊은 종목' });
			expect(p.fallbackFrom?.reasons).toContain('SHORT_HISTORY');
			expect(p.coresat).toEqual({ status: 'blocked', reason: 'HOLDING_HOLD' });
		}
	});
	it('독립 구간 floor(M/H) < 3이면 보류(목표 기간이 너무 길다)', () => {
		const p = planHistory({
			...base,
			months: 101,
			state: ready([kospi]),
			holdingKey: null,
			assetClass: 'domestic_stock'
		});
		expect(p.status === 'hold' && p.tried[0].reasons).toEqual(['FEW_INDEPENDENT_WINDOWS']);
	});
	it('표시된 달이 2% 넘거나 2개월 넘게 낡으면 보류', () => {
		const flagged = synthSeries({
			key: 'IDX:KOSPI',
			n: 300,
			ret: noisy(2, 0.005, 0.06),
			flagged: Array.from({ length: 8 }, (_, i) => '2010-0' + (i + 1))
		});
		const stale = synthSeries({
			key: 'IDX:KOSPI',
			n: 300,
			ret: noisy(2, 0.005, 0.06),
			last: '2026-08'
		});
		const a = planHistory({
			...base,
			state: ready([flagged]),
			holdingKey: null,
			assetClass: 'domestic_stock'
		});
		const b = planHistory({
			...base,
			state: ready([stale]),
			holdingKey: null,
			assetClass: 'domestic_stock'
		});
		expect(a.status === 'hold' && a.tried[0].reasons).toContain('FLAGGED_OVER_2PCT');
		expect(b.status === 'hold' && b.tried[0].reasons).toContain('STALE');
	});
	it('종목·지수 모두 괜찮으면 종목으로 계산하고 코어·위성(지수 + 종목)도 준비', () => {
		const sam = synthSeries({
			key: 'KRX:005930',
			name: '삼성전자',
			n: 240,
			ret: noisy(4, 0.008, 0.09)
		});
		const p = planHistory({
			...base,
			state: ready([kospi, sam]),
			holdingKey: 'KRX:005930',
			assetClass: 'domestic_stock',
			satellite: { weight: 0.2, discount: 0.02 }
		});
		expect(p.status).toBe('ready');
		if (p.status === 'ready') {
			expect(p.used.key).toBe('KRX:005930');
			expect(p.fallbackFrom).toBeNull();
			expect(p.coresat.status).toBe('ready');
			expect(p.request.coresat?.r.length).toBe(240);
			expect(p.request.key).toContain('KRX:005930');
		}
		const n = planHistory({
			...base,
			state: ready([kospi]),
			holdingKey: null,
			assetClass: 'domestic_stock',
			satellite: { weight: 0.2, discount: 0.02 }
		});
		expect(n.status === 'ready' && n.coresat).toEqual({ status: 'blocked', reason: 'NO_HOLDING' });
	});
});
