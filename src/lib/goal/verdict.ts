/**
 * 판정 · 손실 한도 · 개별 종목 보수적 기대수익률. G2.
 *
 * 결정(2026-12-18 확정)
 * - 판정은 과거 분포 기준: 필요 수익률이 같은 길이 과거 구간 연환산 수익률의 중앙값 이하 = 현실적,
 *   75번째 백분위 이하 = 도전적, 그 위 = 비현실적. 경계값은 아래 등급에 넣는다(이하).
 * - 분포가 없거나 판단 보류면 등급을 만들지 않는다. 사용자가 직접 넣은 임시 기준이 있을 때만 '임시'로 표시해 판정.
 * - 손실 한도를 넘는 경로가 5%면(이상) 그 전략은 제외.
 * - 개별 종목 기대수익률 = 지수 기대수익률 − 사용자가 정한 할인폭. 할인폭을 모르면 숫자를 만들지 않는다.
 */
import { futureValue } from './math';

export type VerdictKind = 'realistic' | 'challenging' | 'unrealistic' | 'hold' | 'pending';

export interface HistoricalDistribution {
	/** 같은 길이 과거 구간의 연환산 수익률 분포(세금·수수료 전) */
	p50: number;
	p75: number;
	/** 구간 수(겹치는 구간 포함). 표시용 */
	windows: number;
	/** 시리즈 판단 보류 결과(returnSeries.assessHold). hold면 등급을 만들지 않는다. */
	hold?: { hold: boolean; reasons: readonly string[] };
}

export interface ManualThresholds {
	/** 이 값 이하 = 현실적 */
	realisticMax: number;
	/** 이 값 이하 = 도전적, 초과 = 비현실적 */
	challengingMax: number;
}

export interface Verdict {
	kind: VerdictKind;
	basis: 'distribution' | 'manual' | 'none';
	/** 사용자 임시 기준으로 낸 판정이면 true — 화면에 '임시'를 붙인다 */
	provisional: boolean;
	/** 비용·세금이 이미 반영된 세전 필요 수익률로 비교했는지(false면 비용 미반영 표시) */
	costsIncluded: boolean;
	reasons: readonly string[];
	thresholds: { realisticMax: number; challengingMax: number } | null;
}

const EPS = 1e-12;

function ok(n: number): boolean {
	return Number.isFinite(n);
}

function classify(
	required: number,
	t: { realisticMax: number; challengingMax: number }
): VerdictKind {
	if (required <= t.realisticMax + EPS) return 'realistic';
	if (required <= t.challengingMax + EPS) return 'challenging';
	return 'unrealistic';
}

export function judgeRequiredReturn(args: {
	/** 세전(수수료·세금 전) 필요 연 수익률. 닿을 수 없거나 모르면 null */
	required: number | null;
	distribution: HistoricalDistribution | null;
	manual?: ManualThresholds | null;
	costsIncluded: boolean;
}): Verdict {
	const { required, distribution, costsIncluded } = args;
	const none = (reasons: string[]): Verdict => ({
		kind: 'pending',
		basis: 'none',
		provisional: false,
		costsIncluded,
		reasons,
		thresholds: null
	});
	if (required === null || !ok(required)) return none(['REQUIRED_RATE_UNKNOWN']);
	if (distribution) {
		if (distribution.hold?.hold)
			return {
				kind: 'hold',
				basis: 'distribution',
				provisional: false,
				costsIncluded,
				reasons: distribution.hold.reasons,
				thresholds: null
			};
		if (ok(distribution.p50) && ok(distribution.p75) && distribution.p75 >= distribution.p50) {
			const t = { realisticMax: distribution.p50, challengingMax: distribution.p75 };
			return {
				kind: classify(required, t),
				basis: 'distribution',
				provisional: false,
				costsIncluded,
				reasons: [],
				thresholds: t
			};
		}
		return none(['DISTRIBUTION_INVALID']);
	}
	const m = args.manual;
	if (m && ok(m.realisticMax) && ok(m.challengingMax) && m.challengingMax >= m.realisticMax)
		return {
			kind: classify(required, m),
			basis: 'manual',
			provisional: true,
			costsIncluded,
			reasons: ['MANUAL_THRESHOLDS'],
			thresholds: { realisticMax: m.realisticMax, challengingMax: m.challengingMax }
		};
	return none(['NO_DISTRIBUTION']);
}

// ---------- 손실 한도 ----------

/** 손실 한도를 넘는 경로 비율이 이 값 이상이면 전략 제외 (사용자 확정 5%) */
export const LOSS_LIMIT_EXCLUDE_SHARE = 0.05;

export type LossLimitCheck =
	| { status: 'excluded'; breachShare: number }
	| { status: 'ok'; breachShare: number }
	| { status: 'unknown' };

/** breachShare: 경로 중 최대 낙폭이 사용자 손실 한도를 넘은 비율(0~1). 계산 못 했으면 null → unknown. */
export function lossLimitCheck(
	breachShare: number | null,
	excludeShare: number = LOSS_LIMIT_EXCLUDE_SHARE
): LossLimitCheck {
	if (breachShare === null || !ok(breachShare) || breachShare < 0 || breachShare > 1)
		return { status: 'unknown' };
	return breachShare >= excludeShare - EPS
		? { status: 'excluded', breachShare }
		: { status: 'ok', breachShare };
}

/** 경로별 최대 낙폭 목록과 사용자 한도(0~1, 예 0.3 = 고점 대비 -30%)로 초과 비율을 센다. 한도와 같으면 넘은 것이 아니다. */
export function breachShareOf(drawdowns: readonly number[], limit: number): number | null {
	if (drawdowns.length === 0 || !(limit > 0 && limit <= 1) || drawdowns.some((d) => !ok(d)))
		return null;
	let n = 0;
	for (const d of drawdowns) if (d > limit + EPS) n++;
	return n / drawdowns.length;
}

// ---------- 개별 종목 보수적 기대수익률 ----------

export interface ExpectedRow {
	label: 'index' | 'stock';
	annualRate: number;
	/** 같은 시작·적립으로 만기 가치(세금·수수료 전) */
	finalValue: number;
}

/** 지수 기대수익률에서 사용자가 정한 할인폭(소수, 예 0.02)을 뺀다. 할인폭을 모르면 null. */
export function conservativeStockRate(indexRate: number, discount: number | null): number | null {
	if (discount === null || !ok(indexRate) || !ok(discount) || discount < 0) return null;
	const r = indexRate - discount;
	return r > -1 ? r : null;
}

/** 지수 ETF와 개별 종목을 나란히. 종목 쪽 숫자는 할인폭이 있을 때만 */
export function sideBySide(args: {
	start: number;
	monthly: number;
	months: number;
	indexRate: number;
	discount: number | null;
}): { index: ExpectedRow; stock: ExpectedRow | null } {
	const { start, monthly, months, indexRate, discount } = args;
	const row = (label: 'index' | 'stock', annualRate: number): ExpectedRow => ({
		label,
		annualRate,
		finalValue: futureValue({ start, monthly, annualRate, months })
	});
	const s = conservativeStockRate(indexRate, discount);
	return { index: row('index', indexRate), stock: s === null ? null : row('stock', s) };
}
