import { describe, expect, it } from 'vitest';
import {
	axisLabel,
	axisTick,
	signedPct,
	buildHistory,
	inRange,
	lastValue,
	recordLabel,
	seriesChange,
	type HistoryRow
} from './history';

const row = (as_of: string, med: unknown = null, min: unknown = null, max: unknown = null) =>
	({ as_of, med_price: med, ask_min: min, ask_max: max }) as HistoryRow;

describe('buildHistory', () => {
	it('오름차순 · 같은 날 중복은 앞 행 · 틀린 날짜는 버림', () => {
		const m = buildHistory([
			row('2026-12-03', 100),
			row('2026-12-01', 90),
			row('2026-12-03', 999),
			row('2026-13-01', 1),
			row('2026-02-30', 1),
			row('12/05', 1)
		]);
		expect(m.points.map((p) => [p.d, p.med])).toEqual([
			['2026-12-01', 90],
			['2026-12-03', 100]
		]);
	});
	it('0·음수·소수·빈 문자열·문자 숫자: 그 칸만 null, 숫자 문자열은 수로', () => {
		const [p] = buildHistory([row('2026-12-01', '59600', 0, -5)]).points;
		expect(p).toEqual({ d: '2026-12-01', med: 59600, askMin: null, askMax: null });
		const [q] = buildHistory([row('2026-12-01', 1.5, '', 'abc')]).points;
		expect(q).toEqual({ d: '2026-12-01', med: null, askMin: null, askMax: null });
	});
	it('빈 입력', () => {
		expect(buildHistory([])).toEqual({ points: [], capped: false });
		expect(buildHistory([], true).capped).toBe(true);
	});
});

describe('기간·변화·표기', () => {
	const pts = buildHistory([
		row('2026-09-01', 100, 120),
		row('2026-10-10', 110, 130),
		row('2026-11-20', 120, null),
		row('2026-12-09', 130, 150)
	]).points;
	it('inRange: 마지막 기록일부터 거슬러', () => {
		expect(inRange(pts, 'all')).toHaveLength(4);
		expect(inRange(pts, '3m').map((p) => p.d)).toEqual(['2026-10-10', '2026-11-20', '2026-12-09']);
		expect(inRange(pts, '1m').map((p) => p.d)).toEqual(['2026-11-20', '2026-12-09']);
		expect(inRange([], '1m')).toEqual([]);
	});
	it('seriesChange: 첫·끝 값(값 있는 점만), 하나뿐이면 null', () => {
		const c = seriesChange(pts, 'askMin')!;
		expect([c.from, c.to, c.delta, c.days]).toEqual([120, 150, 30, 99]);
		expect(c.pct).toBeCloseTo(25);
		expect(seriesChange(pts.slice(0, 1), 'med')).toBeNull();
		expect(seriesChange(pts.slice(2, 3), 'askMin')).toBeNull();
	});
	it('lastValue: 마지막으로 값이 있는 점', () => {
		expect(lastValue(pts.slice(0, 3), 'askMin')).toBe(130);
		expect(lastValue([], 'med')).toBeNull();
	});
	it('recordLabel: 5일 미만은 쌓이는 중, 이상은 기간 · 상한이면 이상', () => {
		expect(recordLabel([])).toBe('기록 없음');
		expect(recordLabel(pts.slice(0, 3))).toBe('기록 3일 · 쌓이는 중');
		const many = buildHistory(
			Array.from({ length: 6 }, (_, i) => row(`2026-12-0${i + 1}`, 100 + i))
		).points;
		expect(recordLabel(many)).toBe('기록 6일 · 12/1 ~ 12/6');
		expect(recordLabel(many, true)).toContain('6일 이상');
	});
});

describe('표기 도우미(B3 리뷰 M-1·L-1·L-2)', () => {
	it('signedPct: 부호는 반올림 전 값으로 · 0.05% 미만은 <0.1% · 0은 0.0%', () => {
		expect(signedPct(5)).toBe('+5.0%');
		expect(signedPct(-2.94)).toBe('\u22122.9%');
		expect(signedPct(0.033)).toBe('+<0.1%');
		expect(signedPct(-0.01)).toBe('\u2212<0.1%');
		expect(signedPct(0.05)).toBe('+0.1%');
		expect(signedPct(0)).toBe('0.0%');
	});
	it('axisTick·axisLabel: 1억 이상은 0.1억 단위 짧은 표기, 그 아래는 만 원 · 라벨은 눈금 값 그대로', () => {
		expect(axisTick(161500)).toBe(162000);
		expect(axisLabel(161500)).toBe('16.2억');
		expect(axisLabel(axisTick(161500))).toBe('16.2억');
		expect(axisLabel(104888)).toBe('10.5억');
		expect(axisLabel(98000)).toBe('9.8억');
		expect(axisLabel(70000)).toBe('7억');
		expect(axisLabel(1234500)).toBe('123.5억');
		expect(axisTick(5900)).toBe(5900);
		expect(axisLabel(5900)).toBe('5,900만');
	});
});
