import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assessHold, type YearMonth } from './returnSeries';
import type { GoalSeries } from './sim/plan';
import { ready } from './sim/testSeries';
import { deriveEpisodeWindow, runStressTests, STRESS_EPISODES } from './stressTest';

/** 테스트용 연속 시계열 생성(지정 달에 수준값 덮어쓰기) */
function mkSeries(o: {
	key: string;
	name?: string;
	currency?: 'KRW' | 'USD';
	basis?: 'total_return' | 'price';
	dividends?: boolean;
	first: string;
	last: string;
	overrides?: Record<string, number | null>;
}): GoalSeries {
	const count =
		Number(o.last.slice(0, 4)) * 12 +
		Number(o.last.slice(5, 7)) -
		(Number(o.first.slice(0, 4)) * 12 + Number(o.first.slice(5, 7))) +
		1;
	const map = new Map<number, number | null>();
	for (const [ym, val] of Object.entries(o.overrides ?? {})) {
		const idx =
			Number(ym.slice(0, 4)) * 12 +
			Number(ym.slice(5, 7)) -
			(Number(o.first.slice(0, 4)) * 12 + Number(o.first.slice(5, 7)));
		if (idx >= 0 && idx < count) map.set(idx, val);
	}
	const levels: (number | null)[] = [];
	let cur: number = 100;
	for (let i = 0; i < count; i++) {
		if (map.has(i)) {
			const v = map.get(i)!;
			levels.push(v);
			if (v !== null) cur = v;
		} else {
			levels.push(cur);
		}
	}
	return {
		series_key: o.key,
		name: o.name ?? o.key,
		asset_class: o.key.startsWith('IDX:') ? 'index' : o.key.startsWith('FX:') ? 'fx' : 'stock',
		currency: o.currency ?? (o.key === 'IDX:KOSPI' || o.key.startsWith('KRX:') ? 'KRW' : 'USD'),
		basis: o.basis ?? (o.key === 'IDX:SP500TR' ? 'total_return' : 'price'),
		dividends_included: o.dividends ?? o.key === 'IDX:SP500TR',
		first_month: o.first,
		last_month: o.last,
		levels,
		fetchedAt: '2026-12-18T00:00:00Z',
		primary: 'fdr',
		crossCheck: 'stooq',
		krxRegularClose: o.key === 'IDX:KOSPI' || o.key.startsWith('KRX:'),
		sha8: 'abcd1234',
		hold: assessHold(
			{
				first_month: o.first,
				last_month: o.last,
				levels,
				quality: { flagged_months: [] as { month: YearMonth; diff_pp: number }[] }
			},
			'2026-12-18'
		)
	};
}

describe('deriveEpisodeWindow & runStressTests', () => {
	const fxFlat = mkSeries({
		key: 'FX:USDKRW',
		currency: 'KRW',
		first: '1990-01',
		last: '2026-11',
		overrides: {} // 모든 달 100(=환율 변동 0)
	});
	const spBench = mkSeries({
		key: 'IDX:SP500TR',
		name: 'S&P 500 TR',
		currency: 'USD',
		basis: 'total_return',
		dividends: true,
		first: '1988-01',
		last: '2026-11',
		overrides: {
			// 2000: 2000-08(120) -> 2002-09(66, -45%) -> 2006-10(120, 74개월 회복)
			'2000-08': 120,
			'2000-09': 115,
			'2001-09': 85,
			'2002-09': 66,
			'2006-10': 120,
			// 2008: 2007-10(150) -> 2009-02(75, -50%) -> 2012-03(150, 53개월 회복)
			'2007-10': 150,
			'2007-11': 140,
			'2008-10': 95,
			'2009-02': 75,
			'2012-03': 150,
			// 2022: 2021-12(200) -> 2022-09(150, -25%) -> 2023-12(205, 24개월 회복)
			'2021-12': 200,
			'2022-01': 190,
			'2022-09': 150,
			'2023-12': 205
		}
	});

	it('고점→바닥→회복을 데이터에서 직접 유도하고, 최저 잔액·회복 기간·손실 한도 초과 여부를 계산한다', () => {
		const r = runStressTests({
			series: ready([spBench, fxFlat]),
			holdingKey: null,
			assetClass: 'overseas_stock',
			start: 10_000_000,
			monthly: 0,
			lossLimit: 0.3
		});
		expect(r.status).toBe('ready');
		expect(r.episodes).toHaveLength(3);
		const [e00, e08, e22] = r.episodes;
		expect(e00).toMatchObject({
			status: 'ok',
			peakMonth: '2000-08',
			troughMonth: '2002-09',
			recoveryMonth: '2006-10',
			recoveryMonths: 74,
			lowestBalance: 5_500_000,
			lossLimitBreached: true,
			usedProxy: false
		});
		expect(e08).toMatchObject({
			status: 'ok',
			peakMonth: '2007-10',
			troughMonth: '2009-02',
			recoveryMonth: '2012-03',
			recoveryMonths: 53,
			lowestBalance: 5_000_000,
			lossLimitBreached: true
		});
		expect(e22).toMatchObject({
			status: 'ok',
			peakMonth: '2021-12',
			troughMonth: '2022-09',
			recoveryMonth: '2023-12',
			recoveryMonths: 24,
			lowestBalance: 7_500_000,
			lossLimitBreached: false
		});
	});

	it('보유 종목 이력이 짧으면 해당 구간만 기준 지수로 대체하고 "대체: 지수"(usedProxy=true)를 표시한다', () => {
		const shortStock = mkSeries({
			key: 'US:GOOGL',
			name: '알파벳',
			currency: 'USD',
			basis: 'price',
			dividends: false,
			first: '2004-08',
			last: '2026-11',
			overrides: {
				'2007-10': 140,
				'2009-02': 70,
				'2011-01': 145,
				'2021-12': 200,
				'2022-09': 140,
				'2024-03': 205
			}
		});
		const r = runStressTests({
			series: ready([shortStock, spBench, fxFlat]),
			holdingKey: 'US:GOOGL',
			assetClass: 'overseas_stock',
			start: 10_000_000,
			monthly: 500_000,
			lossLimit: 0.4
		});
		const [e00, e08, e22] = r.episodes;
		expect(e00).toMatchObject({ status: 'ok', seriesKey: 'IDX:SP500TR', usedProxy: true });
		expect(e08).toMatchObject({ status: 'ok', seriesKey: 'US:GOOGL', usedProxy: false });
		expect(e22).toMatchObject({ status: 'ok', seriesKey: 'US:GOOGL', usedProxy: false });
	});

	it('구간 안에 빠진 달(null)이 있으면 보간하지 않고 해당 구간을 "데이터 부족"으로 막는다', () => {
		const gappy = mkSeries({
			key: 'IDX:KOSPI',
			name: '코스피',
			currency: 'KRW',
			basis: 'price',
			dividends: false,
			first: '1995-05',
			last: '2026-11',
			overrides: {
				'1999-12': 120,
				'2001-09': 60,
				'2005-07': 125,
				// 2008 구간에 빠진 달 1개
				'2007-10': 150,
				'2008-06': null,
				'2009-02': 75,
				// 2022는 미회복 시나리오
				'2021-06': 200,
				'2022-09': 130
			}
		});
		const r = runStressTests({
			series: ready([gappy]),
			holdingKey: null,
			assetClass: 'domestic_stock',
			start: 10_000_000,
			monthly: 0,
			lossLimit: null
		});
		const [e00, e08, e22] = r.episodes;
		expect(e00).toMatchObject({ status: 'ok', dividendExcluded: true, lossLimitBreached: null });
		expect(e08).toMatchObject({ status: 'insufficient_data' });
		expect(e08.status === 'insufficient_data' && e08.reason).toContain('데이터 부족');
		expect(e22).toMatchObject({
			status: 'ok',
			recoveryMonth: null,
			recoveryMonths: null,
			dividendExcluded: true
		});
	});

	const sp500Path = '/workspace/mowa-goal/fdr-batch/runs/2026-12-18/series/IDX_SP500.json';
	it.skipIf(!existsSync(sp500Path))(
		'실제 월말 시계열(IDX_SP500, 2026-12-18 배치본) 교차 검증: 공개 낙폭(~49%/~57%/~25%)과 월말 종가 허용 오차 내 일치',
		() => {
			const j = JSON.parse(readFileSync(sp500Path, 'utf8')) as {
				first_month: string;
				levels: (number | null)[];
			};
			// 월말 종가 기준이라 일간 고점·저점 공개 수치(−49%, −57%, −25%) 대비 최대 ±5%p 차이 허용
			const expected = [
				{ id: 'dotcom', pub: 0.49, tol: 0.05 },
				{ id: 'gfc', pub: 0.57, tol: 0.05 },
				{ id: 'y2022', pub: 0.25, tol: 0.05 }
			] as const;
			for (const ex of expected) {
				const spec = STRESS_EPISODES.find((e) => e.id === ex.id)!;
				const win = deriveEpisodeWindow(j.levels, j.first_month, spec.searchFrom, spec.searchTo);
				expect(win.ok).toBe(true);
				if (win.ok) {
					expect(Math.abs(win.drawdown - ex.pub)).toBeLessThanOrEqual(ex.tol);
					expect(win.recoveryMonths).toBeGreaterThan(0);
				}
			}
			// 추가로 2000·2008·2022 모든 기준 시계열이 덮이는지 확인
			for (const f of ['IDX_SP500TR.json', 'US_SPY.json', 'US_QQQ.json', 'IDX_KOSPI.json']) {
				const p = '/workspace/mowa-goal/fdr-batch/runs/2026-12-18/series/' + f;
				const s = JSON.parse(readFileSync(p, 'utf8')) as {
					first_month: string;
					levels: (number | null)[];
				};
				for (const spec of STRESS_EPISODES) {
					const win = deriveEpisodeWindow(s.levels, s.first_month, spec.searchFrom, spec.searchTo);
					expect(win.ok, f + ' ' + spec.id).toBe(true);
				}
			}
		}
	);
});
