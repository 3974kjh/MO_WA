/**
 * 테스트 전용: 합성 월말 수준값으로 GoalSeries를 만든다(앱 코드는 import하지 않는다).
 */
import { assessHold, monthAdd, type YearMonth } from '../returnSeries';
import type { GoalSeries, GoalSeriesState } from './plan';

export const AS_OF = '2026-12-18';

/** n개 수익률 → n+1개 수준값(100에서 시작). 끝 달은 기본 2026-11(최신) */
export function synthSeries(o: {
	key: string;
	name?: string;
	currency?: 'KRW' | 'USD';
	n: number;
	ret: (i: number) => number;
	last?: string;
	gaps?: number[];
	flagged?: string[];
	asset_class?: GoalSeries['asset_class'];
	dividends_included?: boolean;
}): GoalSeries {
	const last = o.last ?? '2026-11';
	const first = monthAdd(last, -o.n);
	const levels: (number | null)[] = [100];
	for (let i = 0; i < o.n; i++) levels.push((levels[i] ?? 100) * (1 + o.ret(i)));
	for (const g of o.gaps ?? []) levels[g] = null;
	const fixed = levels;
	return {
		series_key: o.key,
		name: o.name ?? o.key,
		asset_class:
			o.asset_class ??
			(o.key.startsWith('IDX:') ? 'index' : o.key.startsWith('FX:') ? 'fx' : 'etf'),
		currency: o.currency ?? (o.key.startsWith('KRX:') || o.key === 'IDX:KOSPI' ? 'KRW' : 'USD'),
		basis: 'price',
		dividends_included: o.dividends_included ?? false,
		first_month: first,
		last_month: last,
		levels: fixed,
		fetchedAt: '2026-12-18T06:00:00.000Z',
		primary: 'fdr',
		crossCheck: 'stooq',
		krxRegularClose: o.key.startsWith('KRX:') || o.key === 'IDX:KOSPI',
		sha8: (o.key.replace(/[^A-Z0-9]/g, '') + '00000000').slice(0, 8).toLowerCase(),
		hold: assessHold(
			{
				first_month: first,
				last_month: last,
				levels: fixed,
				quality: {
					flagged_months: (o.flagged ?? []).map((m) => ({ month: m as YearMonth, diff_pp: 3 }))
				}
			},
			AS_OF
		)
	};
}

/** 결정적 잡음(시드 고정) 월 수익률: 평균 mu, 폭 ±amp */
export function noisy(seed: number, mu: number, amp: number): (i: number) => number {
	let s = seed >>> 0;
	const out: number[] = [];
	return (i) => {
		while (out.length <= i) {
			s = (s + 0x6d2b79f5) >>> 0;
			let t = s;
			t = Math.imul(t ^ (t >>> 15), t | 1);
			t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
			const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			out.push(mu + amp * (2 * u - 1));
		}
		return out[i];
	};
}

export const ready = (series: GoalSeries[]): GoalSeriesState => ({
	status: 'ready',
	asOf: AS_OF,
	series
});
