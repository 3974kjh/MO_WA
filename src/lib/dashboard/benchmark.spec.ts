import { describe, expect, it } from 'vitest';
import { benchWaitingText, computeBenchmark, eligibleRows, type BenchRow } from './benchmark';

/** 연속 평일처럼 보이게 날짜를 만든다(2026-12-01부터 하루씩) */
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);
const row = (
	n: number,
	total: number,
	kospi: number | null,
	fp: string | null = 'aaaa'
): BenchRow => ({
	as_of: day(n),
	total,
	kospi,
	fp
});
/** n일치 같은 지문, 내 자산 +1%/일·코스피 +0.5%/일 */
const series = (n: number, fp = 'aaaa'): BenchRow[] =>
	Array.from({ length: n }, (_, i) => row(i, 1_000_000 * 1.01 ** i, 2500 * 1.005 ** i, fp));

describe('computeBenchmark — 준비 전', () => {
	it('9일이면 기다림(기록 n일 · 10일부터 비교)', () => {
		const r = computeBenchmark(series(9));
		expect(r).toEqual({ state: 'waiting', days: 9, need: 10 });
		expect(benchWaitingText(9)).toBe('기록 9일 · 10일부터 비교');
	});
	it('기록이 없으면 0일', () => {
		expect(computeBenchmark([])).toEqual({ state: 'waiting', days: 0, need: 10 });
	});
	it('10일이면 비교', () => {
		expect(computeBenchmark(series(10)).state).toBe('ready');
	});
});

describe('computeBenchmark — 계산', () => {
	it('누적 수익률은 구간 수익률을 곱해 이은 값', () => {
		const r = computeBenchmark(series(10));
		if (r.state !== 'ready') throw new Error('not ready');
		expect(r.usedPairs).toBe(9);
		expect(r.points[0]).toEqual({ as_of: day(0), mine: 0, kospi: 0 });
		expect(r.mine).toBeCloseTo((1.01 ** 9 - 1) * 100, 1);
		expect(r.kospi).toBeCloseTo((1.005 ** 9 - 1) * 100, 1);
		expect(r.diff).toBeCloseTo(r.mine - r.kospi, 1);
		expect(r.diff).toBeGreaterThan(0);
		expect([r.from, r.to]).toEqual([day(0), day(9)]);
	});
	it('내가 코스피보다 못하면 diff 음수', () => {
		const rows = Array.from({ length: 10 }, (_, i) =>
			row(i, 1_000_000 * 0.99 ** i, 2500 * 1.01 ** i)
		);
		const r = computeBenchmark(rows);
		if (r.state !== 'ready') throw new Error('not ready');
		expect(r.diff).toBeLessThan(0);
	});
});

describe('computeBenchmark — 보유 지문이 바뀐 날', () => {
	it('지문이 바뀐 구간은 두 선 모두 건너뛴다(매매로 오른 평가금액을 수익으로 세지 않음)', () => {
		const rows = series(12);
		// 7일째부터 지문이 바뀌고 평가금액이 매수로 2배가 된다
		for (let i = 7; i < 12; i++) {
			rows[i] = row(i, 2_000_000 * 1.01 ** (i - 7), 2500 * 1.005 ** i, 'bbbb');
		}
		const r = computeBenchmark(rows);
		if (r.state !== 'ready') throw new Error('not ready');
		expect(r.skipped).toEqual([{ as_of: day(7), reason: 'fp_changed' }]);
		expect(r.usedPairs).toBe(10); // 11개 구간 중 지문이 바뀐 1개를 뺀 수
		// 7일째에 점프가 없다: 6일째와 7일째의 누적이 같다
		expect(r.points[7]!.mine).toBe(r.points[6]!.mine);
		expect(r.points[7]!.kospi).toBe(r.points[6]!.kospi);
		// 내 수익은 1%/일로만 쌓였다(+100% 점프 없음)
		expect(r.mine).toBeCloseTo((1.01 ** 10 - 1) * 100, 1);
	});
	it('지문이 없는 날(옛 기록)은 비교일에서 빠지고 일수에도 안 센다', () => {
		const rows = [row(-1, 900_000, 2490, null), row(-2, 890_000, 2480, null), ...series(10)];
		const r = computeBenchmark(rows);
		expect(r.state).toBe('ready');
		expect(r.state === 'ready' && r.days).toBe(10);
		expect(eligibleRows(rows)).toHaveLength(10);
	});
	it('지문 없는 날 9일 + 지문 있는 날 9일 → 아직 기다림(지문 있는 9일만 센다)', () => {
		const rows = [
			...Array.from({ length: 9 }, (_, i) => row(i - 20, 1_000_000, 2500, null)),
			...series(9)
		];
		expect(computeBenchmark(rows)).toEqual({ state: 'waiting', days: 9, need: 10 });
	});
	it('지문이 매일 바뀌면 쓸 구간이 없다', () => {
		const rows = Array.from({ length: 10 }, (_, i) => row(i, 1_000_000, 2500, `f${i}`));
		expect(computeBenchmark(rows)).toEqual({ state: 'no_pairs', days: 10 });
	});
});

describe('computeBenchmark — 휴장·결측·공백', () => {
	it('코스피가 없는 날(휴장·결측)은 빠지고, 앞뒤 비교일이 이어진다', () => {
		const rows = series(12);
		rows[5] = row(5, rows[5]!.total!, null); // 5일째 코스피 결측
		const r = computeBenchmark(rows);
		if (r.state !== 'ready') throw new Error('not ready');
		expect(r.days).toBe(11);
		expect(r.points.map((p) => p.as_of)).not.toContain(day(5));
		// 4일 → 6일 구간: 내 자산은 이틀치(1.01²), 코스피도 이틀치(1.005²)가 한 구간으로
		expect(r.mine).toBeCloseTo((1.01 ** 11 - 1) * 100, 1);
		expect(r.kospi).toBeCloseTo((1.005 ** 11 - 1) * 100, 1);
	});
	it('주말·공휴일로 3~4일 벌어져도 이어진다', () => {
		const rows: BenchRow[] = [];
		let d = 0;
		for (let i = 0; i < 10; i++) {
			rows.push(row(d, 1_000_000 * 1.01 ** i, 2500 * 1.005 ** i));
			d += i % 3 === 2 ? 4 : 1;
		}
		const r = computeBenchmark(rows);
		if (r.state !== 'ready') throw new Error('not ready');
		expect(r.skipped).toEqual([]);
		expect(r.usedPairs).toBe(9);
	});
	it('7일을 넘게 벌어진 구간은 건너뛴다', () => {
		const rows = series(12);
		for (let i = 6; i < 12; i++) rows[i] = { ...rows[i]!, as_of: day(i + 10) }; // 5일 → 16일
		const r = computeBenchmark(rows);
		if (r.state !== 'ready') throw new Error('not ready');
		expect(r.skipped).toEqual([{ as_of: day(16), reason: 'gap' }]);
		expect(r.usedPairs).toBe(10);
	});
	it('코스피가 전부 없으면 기다림(0일)', () => {
		const rows = series(15).map((r) => ({ ...r, kospi: null }));
		expect(computeBenchmark(rows)).toEqual({ state: 'waiting', days: 0, need: 10 });
	});
	it('총평가가 0·음수·null인 날은 뺀다', () => {
		const rows = series(12);
		rows[3] = { ...rows[3]!, total: 0 };
		rows[4] = { ...rows[4]!, total: null };
		expect(eligibleRows(rows)).toHaveLength(10);
	});
	it('같은 날짜가 두 번 오면 하나로, 순서가 섞여도 날짜순', () => {
		const rows = [...series(10)].reverse();
		rows.push(row(9, 1_100_000, 2600));
		const e = eligibleRows(rows);
		expect(e).toHaveLength(10);
		expect(e.map((r) => r.as_of)).toEqual([...e.map((r) => r.as_of)].sort());
	});
});
