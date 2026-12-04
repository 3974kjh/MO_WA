import { describe, expect, it } from 'vitest';
import { sampleKrProfile } from '$lib/fixtures/stockProfile';
import {
	boardProfileCells,
	bollinger,
	cumulativeReturn,
	dashboardHref,
	dateWd,
	flowUnitLabel,
	kstStamp,
	normalizePayload,
	isProfileStale,
	movingAverage,
	periodReturn,
	periodStartIndex,
	relReturnView,
	safeHref,
	staleThresholdMs,
	summarizeProfile,
	toChartData,
	toPageProfile
} from './profile';

const kst = (s: string) => Date.parse(`${s}+09:00`);

describe('stale rule (B-6: after 19:00 KST of the previous business day)', () => {
	it('Tue 08:00 → threshold Mon 19:00', () => {
		expect(staleThresholdMs(kst('2026-12-01T08:00:00'))).toBe(kst('2026-11-30T19:00:00'));
	});
	it('Mon morning → threshold Fri 19:00 (weekend values are normal)', () => {
		expect(staleThresholdMs(kst('2026-11-30T09:00:00'))).toBe(kst('2026-11-27T19:00:00'));
		expect(isProfileStale('2026-11-27T19:05:00+09:00', kst('2026-11-30T09:00:00'))).toBe(false);
		expect(isProfileStale('2026-11-27T18:55:00+09:00', kst('2026-11-30T09:00:00'))).toBe(true);
	});
	it('skips holidays', () => {
		const hol = (iso: string) => iso === '2026-11-30';
		expect(staleThresholdMs(kst('2026-12-01T08:00:00'), hol)).toBe(kst('2026-11-27T19:00:00'));
	});
	it('unparseable time counts as stale', () => {
		expect(isProfileStale('nope', Date.now())).toBe(true);
	});
});

describe('indicators', () => {
	it('moving average leaves the warm-up as NaN', () => {
		const ma = movingAverage([1, 2, 3, 4, 5], 3);
		expect(ma.slice(0, 2).every(Number.isNaN)).toBe(true);
		expect(ma.slice(2)).toEqual([2, 3, 4]);
	});
	it('bollinger bands are symmetric around the mean (population sd)', () => {
		const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
		expect(b.mid[7]).toBe(5);
		expect(b.upper[7]).toBe(9);
		expect(b.lower[7]).toBe(1);
	});
	it('cumulative and period returns', () => {
		// Nit-4: 기준은 창의 첫 값 — 비어 있으면 뒤로 밀지 않고 전부 NaN
		expect(cumulativeReturn([null, 100, 110])).toEqual([NaN, NaN, NaN]);
		expect(cumulativeReturn([100, null, 110])).toEqual([0, NaN, 10.000000000000009]);
		expect(periodReturn([100, 120], 1)).toBeCloseTo(20);
		expect(periodReturn([100], 5)).toBeNull();
	});
	it('summary: stance and 12M relative vs bench', () => {
		const s = summarizeProfile(sampleKrProfile());
		expect(s.stance).toBe('유지');
		expect(s.bench).toBe('KOSPI');
		expect(s.rel12m_pp).toBeCloseTo((s.ret12m_pct ?? 0) - (s.bench12m_pct ?? 0), 1);
	});
});

describe('dashboardHref', () => {
	it('builds only from a validated ticker', () => {
		expect(dashboardHref('035420')).toBe(
			'https://3974kjh.github.io/finance-dashboard/#stock-035420'
		);
		expect(dashboardHref('SGOV')).toContain('#stock-SGOV');
		expect(dashboardHref('"><x')).toBeNull();
	});
});

describe('normalizePayload · 날짜 표기', () => {
	it('정상 페이로드는 그대로 모양 유지', () => {
		const p = sampleKrProfile('2026-11-30', 30);
		const n = normalizePayload(JSON.parse(JSON.stringify(p)));
		expect(n?.ohlcv.rows.length).toBe(30);
		expect(n?.header.currency).toBe('KRW');
	});
	it('헤더·가격·통화가 이상하면 null(화면은 리포트 없음으로)', () => {
		expect(normalizePayload(null)).toBeNull();
		expect(normalizePayload('x')).toBeNull();
		expect(normalizePayload({ header: { price: '1', currency: 'KRW' } })).toBeNull();
		expect(normalizePayload({ header: { price: 1, currency: 'EUR' } })).toBeNull();
	});
	it('배열 아닌 필드·모양이 틀린 봉은 비우고 버림', () => {
		const n = normalizePayload({
			header: { price: 1, currency: 'USD' },
			metrics: 'x',
			ohlcv: { rows: [['2026-11-30', 1, 1, 1, 1, 1], ['bad']] }
		});
		expect(n?.metrics).toEqual([]);
		expect(n?.ohlcv.rows.length).toBe(1);
		expect(n?.plan).toBeNull();
	});
	it('dateWd · kstStamp', () => {
		expect(dateWd('2026-12-01')).toBe('12/1(화)');
		expect(kstStamp('2026-12-01T10:05:00Z')).toBe('12/1(화) 19:05 KST');
		expect(kstStamp('nope')).toBeNull();
	});
});

describe('boardProfileCells', () => {
	it('종목코드로 묶고, 이상한 summary는 빈 칸', () => {
		const now = Date.parse('2026-12-01T12:00:00Z');
		const out = boardProfileCells(
			[
				{
					instrument_id: 'a',
					generated_at: '2026-12-01T10:05:00Z',
					summary: { stance: '보유', bench: 'KOSPI', rel12m_pp: 2.5 }
				},
				{ instrument_id: 'b', generated_at: '2026-11-20T10:05:00Z', summary: 'x' },
				{ instrument_id: 'zz', generated_at: '2026-12-01T10:05:00Z', summary: {} }
			],
			new Map([
				['a', '035420'],
				['b', 'SGOV']
			]),
			now
		);
		expect(out['035420']).toEqual({
			stance: '보유',
			rel12m_pp: 2.5,
			bench: '코스피',
			stale: false
		});
		expect(out.SGOV).toEqual({ stance: null, rel12m_pp: null, bench: null, stale: true });
		expect(Object.keys(out)).toHaveLength(2);
	});
});

describe('relReturnView (R-1: 문장 = 표 = 차트 끝값)', () => {
	it('12개월을 채우면 문장은 12개월 수익률, 12M 행이 같은 값', () => {
		const p = sampleKrProfile('2026-11-30', 260);
		const v = relReturnView(p.ohlcv.rows, p.bench[0].close);
		expect(v.full12m).toBe(true);
		expect(v.label).toBe('12개월 수익률');
		const r12 = v.table.find((r) => r.k === '12M')!;
		expect(r12.a).not.toBeNull();
		expect(r12.a).toBe(v.mine);
		expect(r12.b).toBe(v.idx);
		expect(r12.d).toBe(v.diff);
		expect(summarizeProfile(p).ret12m_pct).toBeCloseTo(v.mine!, 2);
	});
	it('12개월에 못 미치면 최근 N거래일(실제 N), 12M 행은 —(null)', () => {
		const p = sampleKrProfile('2026-11-30', 250);
		const v = relReturnView(p.ohlcv.rows, p.bench[0].close);
		expect(v.full12m).toBe(false);
		expect(v.days).toBe(249);
		expect(v.label).toBe('최근 249거래일 수익률');
		const r12 = v.table.find((r) => r.k === '12M')!;
		expect(r12).toEqual({ k: '12M', a: null, b: null, d: null });
		expect(v.table.find((r) => r.k === '6M')!.a).not.toBeNull();
		// 문장 값은 가진 창 전체의 누적 수익률(차트 끝값)
		const c = p.ohlcv.rows.map((r) => r[4]);
		expect(v.mine).toBeCloseTo((c.at(-1)! / c[0] - 1) * 100, 6);
	});
	it('봉이 1개 이하면 문장·값 없음', () => {
		const p = sampleKrProfile('2026-11-30', 1);
		const v = relReturnView(p.ohlcv.rows, null);
		expect(v.label).toBe('');
		expect(v.mine).toBeNull();
	});
	it('Nit-4: 창 첫 값이 비면 그 기간은 null(뒤로 밀지 않음), 지수 길이가 다르면 지수 값 null', () => {
		const p = sampleKrProfile('2026-11-30', 260);
		const v0 = relReturnView(p.ohlcv.rows, p.bench[0].close);
		const close = [...p.bench[0].close];
		close[v0.from] = null;
		const v = relReturnView(p.ohlcv.rows, close);
		expect(v.idx).toBeNull();
		expect(v.diff).toBeNull();
		expect(v.mine).toBe(v0.mine);
		expect(v.table.find((r) => r.k === '12M')!.b).toBeNull();
		expect(v.table.find((r) => r.k === '1M')!.b).toBe(v0.table.find((r) => r.k === '1M')!.b);
		const short = relReturnView(p.ohlcv.rows, p.bench[0].close.slice(1));
		expect(short.idx).toBeNull();
		expect(short.table.every((r) => r.b === null)).toBe(true);
	});
	it('periodStartIndex: 달력 개월 + 휴장 허용 7일, 말일 보정', () => {
		expect(periodStartIndex(['2025-11-28', '2026-03-31', '2026-11-30'], 12)).toBe(0);
		expect(periodStartIndex(['2025-12-08', '2026-11-30'], 12)).toBeNull();
		expect(periodStartIndex(['2026-02-27', '2026-03-02', '2026-03-31'], 1)).toBe(0);
		expect(periodStartIndex(['2026-02-27', '2026-03-02', '2026-03-30', '2026-04-30'], 1)).toBe(2);
		expect(periodStartIndex(['2026-11-30'], 1)).toBeNull();
	});
});

describe('R-4 flow_unit', () => {
	it('알려진 단위만 통과, 나머지는 null(화면은 단위 정보 없음)', () => {
		const h = { header: { price: 1, currency: 'KRW' } };
		expect(normalizePayload({ ...h, flow_unit: 'shares' })?.flow_unit).toBe('shares');
		expect(normalizePayload({ ...h, flow_unit: '<b>' })?.flow_unit).toBeNull();
		expect(normalizePayload(h)?.flow_unit).toBeNull();
		expect(flowUnitLabel('shares')).toBe('주');
		expect(flowUnitLabel('krw_million')).toBe('백만원');
		expect(flowUnitLabel('toString')).toBeNull();
	});
});

describe('L-4 safeHref (렌더 직전 재검사: https만)', () => {
	it('https만 통과, 나머지는 null', () => {
		expect(safeHref('https://finance.naver.com/research/x?a=1')).toBe(
			'https://finance.naver.com/research/x?a=1'
		);
		for (const bad of [
			'javascript:alert(1)',
			'JAVASCRIPT:alert(1)',
			' https://a.com',
			'http://a.com',
			'data:text/html,<b>',
			'//a.com',
			'/x',
			'https://u:p@a.com',
			'https://a.com/\u0000x',
			'https://a.com/"x',
			'https://a.com/<x',
			null,
			42,
			'https://' + 'a'.repeat(300)
		]) {
			expect(safeHref(bad), String(bad)).toBeNull();
		}
	});
});

describe('L-3 board: 깨진 행 하나는 그 종목 칸만 비운다', () => {
	it('좋은 행들 사이 깨진 행', () => {
		const now = Date.parse('2026-12-01T12:00:00Z');
		const ids = new Map([
			['i1', '005930'],
			['i2', 'NVDA'],
			['i3', '000660'],
			['i4', 'AAPL']
		]);
		const good = {
			stance: '유지',
			rel12m_pp: 3.2,
			bench: 'KOSPI',
			ret12m_pct: 10,
			bench_ret12m_pct: 6.8
		};
		const cells = boardProfileCells(
			[
				{ instrument_id: 'i1', generated_at: '2026-12-01T19:00:00+09:00', summary: good },
				{
					instrument_id: 'i2',
					generated_at: 'garbage' as string,
					summary: { stance: 12, rel12m_pp: 'x', bench: 'toString' }
				},
				null as never,
				{ instrument_id: 7 as never, generated_at: '', summary: good },
				{ instrument_id: 'i4', generated_at: null as never, summary: [1, 2] },
				{ instrument_id: 'i3', generated_at: '2026-12-01T19:00:00+09:00', summary: good }
			],
			ids,
			now
		);
		expect(cells['005930']).toEqual({
			stance: '유지',
			rel12m_pp: 3.2,
			bench: '코스피',
			stale: false
		});
		expect(cells['000660']).toEqual(cells['005930']);
		expect(cells['NVDA']).toEqual({ stance: null, rel12m_pp: null, bench: null, stale: true });
		expect(cells['AAPL']).toEqual({ stance: null, rel12m_pp: null, bench: null, stale: true });
	});
});

describe('차트 배열 분리(toPageProfile·toChartData)', () => {
	it('페이지용 payload에는 ohlcv·bench가 없고 봉 수만 남는다. 나머지 필드는 그대로', () => {
		const full = normalizePayload(sampleKrProfile('2026-11-30', 250))!;
		const { payload, chartRows } = toPageProfile(full);
		expect(chartRows).toBe(250);
		expect('ohlcv' in payload).toBe(false);
		expect('bench' in payload).toBe(false);
		const { ohlcv: _o, bench: _b, ...rest } = full;
		void _o;
		void _b;
		expect(payload).toEqual(rest);
		// 직렬화 크기: 봉 배열이 빠지면 눈에 띄게 작아진다(CPU의 대부분이 이 배열이었다)
		expect(JSON.stringify(payload).length).toBeLessThan(JSON.stringify(full).length * 0.6);
	});
	it('차트 응답은 rows와 첫 지수 하나만', () => {
		const full = normalizePayload(sampleKrProfile('2026-11-30', 30))!;
		const d = toChartData(full, 'g');
		expect(d).toEqual({ generated_at: 'g', rows: full.ohlcv.rows, bench: full.bench[0] });
		expect(toChartData({ ...full, bench: [] }, 'g').bench).toBeNull();
	});
});
