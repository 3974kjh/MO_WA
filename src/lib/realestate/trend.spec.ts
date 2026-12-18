import { describe, expect, it } from 'vitest';
import {
	TREND_COLUMNS,
	buildTrendModel,
	formatTrendValue,
	metricsFor,
	parseTrendQuery,
	safeHttpUrl,
	publishedDay,
	shortDay,
	trendHref,
	type StatRow
} from './trend';

const row = (as_of: string, region: string, value: StatRow['value'], link: string | null = null) =>
	({ as_of, published_at: null, region, value, link }) as StatRow;

describe('trend 주소', () => {
	it('없거나 허용 밖 값은 부동산원·주간·매매', () => {
		expect(parseTrendQuery(new URLSearchParams(''))).toEqual({
			src: 'reb',
			cad: 'weekly',
			metric: 'sale'
		});
		expect(parseTrendQuery(new URLSearchParams('src=x&cad=daily&metric=zzz'))).toEqual({
			src: 'reb',
			cad: 'weekly',
			metric: 'sale'
		});
		expect(parseTrendQuery(new URLSearchParams('src=kb&cad=monthly&metric=jeonse'))).toEqual({
			src: 'kb',
			cad: 'monthly',
			metric: 'jeonse'
		});
	});

	it('매수우위는 KB 주간만 — 다른 조합이면 매매로 되돌린다', () => {
		expect(metricsFor('kb', 'weekly')).toContain('buyer_dominance');
		expect(metricsFor('reb', 'weekly')).not.toContain('buyer_dominance');
		expect(parseTrendQuery(new URLSearchParams('src=kb&metric=buyer_dominance')).metric).toBe(
			'buyer_dominance'
		);
		expect(parseTrendQuery(new URLSearchParams('src=reb&metric=buyer_dominance')).metric).toBe(
			'sale'
		);
		expect(
			parseTrendQuery(new URLSearchParams('src=kb&cad=monthly&metric=buyer_dominance')).metric
		).toBe('sale');
	});

	it('주소는 기본값을 빼고 만든다', () => {
		expect(trendHref('/realestate', {})).toBe('/realestate?tab=trend');
		expect(trendHref('/realestate', { src: 'kb', cad: 'monthly' })).toBe(
			'/realestate?tab=trend&src=kb&cad=monthly'
		);
		// 월간으로 바꾸면 매수우위는 매매로
		expect(trendHref('/realestate', { src: 'kb', cad: 'monthly', metric: 'buyer_dominance' })).toBe(
			'/realestate?tab=trend&src=kb&cad=monthly'
		);
	});
});

describe('buildTrendModel', () => {
	it('빈 입력·값 없는 행은 빈 모델', () => {
		expect(buildTrendModel([]).rows).toEqual([]);
		expect(
			buildTrendModel([row('2026-11-23', '서울', null), row('2026-11-23', '경기', 'abc')]).rows
		).toEqual([]);
	});

	it('열은 최근 기준일 6개(최신 먼저), 값은 지역·날짜 칸에 그대로', () => {
		const dates = [
			'2026-10-12',
			'2026-10-19',
			'2026-10-26',
			'2026-11-02',
			'2026-11-09',
			'2026-11-16',
			'2026-11-23'
		];
		const rows = dates.flatMap((d, i) => [row(d, '서울', i / 100), row(d, '서울 강남', -i / 10)]);
		const m = buildTrendModel(rows);
		expect(TREND_COLUMNS).toBe(6);
		expect(m.columns.map((c) => c.asOf)).toEqual(dates.slice(1).reverse());
		expect(m.asOf).toBe('2026-11-23');
		const seoul = m.rows.find((r) => r.region === '서울')!;
		expect(seoul.cells).toEqual([0.06, 0.05, 0.04, 0.03, 0.02, 0.01]);
		// 가장 오래된 기준일(10-12)은 열에 없다
		expect(m.rows.every((r) => r.cells.length === 6)).toBe(true);
	});

	it('numeric이 문자열로 와도 숫자로, 빈 칸은 null', () => {
		const m = buildTrendModel([
			row('2026-11-23', '서울', '0.010000'),
			row('2026-11-16', '서울 강남', '-0.300000')
		]);
		expect(m.rows.find((r) => r.region === '서울')!.cells).toEqual([0.01, null]);
		expect(m.rows.find((r) => r.region === '서울 강남')!.cells).toEqual([null, -0.3]);
	});

	it('행 순서: 서울·경기·인천 먼저, 나머지는 시도 순서 안에서 이름 순. 타일은 시도 3곳만', () => {
		const d = '2026-11-23';
		const m = buildTrendModel(
			['경기 군포', '인천', '서울 송파', '서울', '경기', '서울 강남'].map((r) => row(d, r, 0.1))
		);
		expect(m.rows.map((r) => r.region)).toEqual([
			'서울',
			'경기',
			'인천',
			'서울 강남',
			'서울 송파',
			'경기 군포'
		]);
		expect(m.tiles.map((t) => t.region)).toEqual(['서울', '경기', '인천']);
	});

	it('타일은 최신 값과 직전 값(없으면 null)', () => {
		const m = buildTrendModel([
			row('2026-11-23', '서울', 0.01),
			row('2026-11-16', '서울', 0.03),
			row('2026-11-23', '경기', 0.17)
		]);
		expect(m.tiles).toEqual([
			{ region: '서울', value: 0.01, prev: 0.03 },
			{ region: '경기', value: 0.17, prev: null }
		]);
	});

	it('출처 링크는 최신 기준일 것만, http(s)만, 중복 없이', () => {
		const m = buildTrendModel([
			row('2026-11-23', '서울', 0.01, 'https://www.example.com/a'),
			row('2026-11-23', '경기', 0.1, 'https://www.example.com/a'),
			row('2026-11-23', '인천', 0.1, 'javascript:alert(1)'),
			row('2026-11-23', '서울 강남', 0.1, 'not a url'),
			row('2026-11-23', '서울 송파', 0.1, 'http://news.example.org/b?x=1'),
			row('2026-11-16', '서울', 0.03, 'https://old.example.com/')
		]);
		expect(m.links).toEqual([
			{ href: 'https://www.example.com/a', host: 'example.com' },
			{ href: 'http://news.example.org/b?x=1', host: 'news.example.org' }
		]);
	});

	it('발표일은 기준일별로, 최신 기준일 것을 따로 낸다', () => {
		const m = buildTrendModel([
			{ ...row('2026-11-23', '서울', 0.01), published_at: '2026-11-26' },
			{ ...row('2026-11-16', '서울', 0.03), published_at: '2026-11-19' }
		]);
		expect(m.publishedAt).toBe('2026-11-26');
		expect(m.columns.map((c) => c.publishedAt)).toEqual(['2026-11-26', '2026-11-19']);
	});
});

describe('표기', () => {
	it('변동률은 부호 포함 2자리, 매수우위는 1자리, 빈 칸은 –', () => {
		expect(formatTrendValue('sale', 0.01)).toBe('+0.01');
		expect(formatTrendValue('sale', -0.5)).toBe('\u22120.50');
		expect(formatTrendValue('jeonse', 0)).toBe('0.00');
		expect(formatTrendValue('buyer_dominance', 51.1)).toBe('51.1');
		expect(formatTrendValue('sale', null)).toBe('–');
	});
	it('날짜·주소 도우미', () => {
		expect(shortDay('2026-11-23')).toBe('11/23');
		expect(shortDay(null)).toBe('');
	});
	it('§30 P0-4 발표일: 날짜 부분만 MM/DD, 달력에 없는 날짜는 —(리뷰 L-1)', () => {
		expect(publishedDay('2026-11-30T09:00:00+09:00')).toBe('11/30');
		expect(publishedDay('2026-11-30')).toBe('11/30');
		expect(publishedDay('2026-02-30')).toBe('—');
		expect(publishedDay('2026-02-29')).toBe('—');
		expect(publishedDay('2024-02-29')).toBe('02/29');
		expect(publishedDay('2026-04-31')).toBe('—');
		expect(publishedDay('2026-13-01')).toBe('—');
		expect(publishedDay('not a date')).toBe('—');
		expect(publishedDay(null)).toBe('—');
		expect(safeHttpUrl('ftp://x.y')).toBeNull();
		expect(safeHttpUrl(null)).toBeNull();
	});
});
