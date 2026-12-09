/**
 * B5 내 수익률 대 코스피(순수 함수).
 * 입력은 하루 한 줄: 포트폴리오 스냅샷(총평가, 보유 지문) + 그날 코스피 종가.
 * - 비교할 수 있는 날 = 보유 지문이 있고 코스피 값도 있는 날. 지문이 없는 옛 기록·코스피가 없는 날(휴장·결측)은 뺀다.
 * - 이어진 두 비교일은 **보유 지문이 같을 때만** 하루 수익률로 쓴다. 지문이 바뀐 구간(사고판 날)은 평가금액 변화가
 *   수익이 아니라 매매이므로 두 선 모두 그 구간을 건너뛴다(제자리).
 * - 두 비교일 사이가 7일을 넘게 벌어지면(긴 공백) 그 구간도 건너뛴다.
 * - 시간가중 근사: 구간별 수익률을 곱해 이어 붙인 값. 달러 자산의 환율 변동은 원화 총평가에 이미 들어 있다.
 * - 비교일이 10일 미만이면 비교하지 않고 "기록 n일"만 알린다.
 */

export type BenchRow = {
	as_of: string;
	/** 원화 총평가 */
	total: number | null;
	/** 보유 종목·수량 지문(portfolio_snapshots.extra.holdings_fp). 없으면 null */
	fp: string | null;
	/** 그날 코스피 */
	kospi: number | null;
};

export const BENCH_MIN_DAYS = 10;
export const BENCH_MAX_GAP_DAYS = 7;

export type BenchPoint = { as_of: string; mine: number; kospi: number };
export type BenchSkip = { as_of: string; reason: 'fp_changed' | 'gap' };

export type BenchResult =
	| { state: 'waiting'; days: number; need: number }
	| { state: 'no_pairs'; days: number }
	| {
			state: 'ready';
			days: number;
			usedPairs: number;
			from: string;
			to: string;
			/** 누적 수익률 %, 첫 비교일 = 0 */
			points: BenchPoint[];
			skipped: BenchSkip[];
			mine: number;
			kospi: number;
			/** 내 − 코스피, %p */
			diff: number;
	  };

const DAY_MS = 86_400_000;
const dayNum = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const okNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** 비교할 수 있는 날만 날짜순으로(같은 날짜가 둘이면 뒤의 것) */
export type EligibleRow = { as_of: string; total: number; fp: string; kospi: number };
export function eligibleRows(rows: readonly BenchRow[]): EligibleRow[] {
	const byDay = new Map<string, EligibleRow>();
	for (const r of rows) {
		if (!r.fp || !okNum(r.total) || !okNum(r.kospi)) continue;
		if (!Number.isFinite(dayNum(r.as_of))) continue;
		byDay.set(r.as_of, { as_of: r.as_of, total: r.total, fp: r.fp, kospi: r.kospi });
	}
	return [...byDay.values()].sort((a, b) => (a.as_of < b.as_of ? -1 : 1));
}

export function computeBenchmark(rows: readonly BenchRow[]): BenchResult {
	const e = eligibleRows(rows);
	if (e.length < BENCH_MIN_DAYS) return { state: 'waiting', days: e.length, need: BENCH_MIN_DAYS };
	let mine = 1;
	let kos = 1;
	let usedPairs = 0;
	const skipped: BenchSkip[] = [];
	const points: BenchPoint[] = [{ as_of: e[0]!.as_of, mine: 0, kospi: 0 }];
	for (let i = 1; i < e.length; i++) {
		const prev = e[i - 1]!;
		const cur = e[i]!;
		if (prev.fp !== cur.fp) skipped.push({ as_of: cur.as_of, reason: 'fp_changed' });
		else if (dayNum(cur.as_of) - dayNum(prev.as_of) > BENCH_MAX_GAP_DAYS)
			skipped.push({ as_of: cur.as_of, reason: 'gap' });
		else {
			mine *= cur.total / prev.total;
			kos *= cur.kospi / prev.kospi;
			usedPairs += 1;
		}
		points.push({ as_of: cur.as_of, mine: r2((mine - 1) * 100), kospi: r2((kos - 1) * 100) });
	}
	if (usedPairs === 0) return { state: 'no_pairs', days: e.length };
	const last = points[points.length - 1]!;
	return {
		state: 'ready',
		days: e.length,
		usedPairs,
		from: e[0]!.as_of,
		to: last.as_of,
		points,
		skipped,
		mine: last.mine,
		kospi: last.kospi,
		diff: r2(last.mine - last.kospi)
	};
}

/** 아직 비교 못 할 때 보여 줄 한 줄 */
export function benchWaitingText(days: number, need = BENCH_MIN_DAYS): string {
	return `기록 ${days}일 · ${need}일부터 비교`;
}
