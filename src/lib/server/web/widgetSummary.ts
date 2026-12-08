/**
 * t516u KWGT 위젯 요약 JSON 만들기(순수 함수, 읽기만).
 * 계산은 홈과 같은 함수를 쓴다: computeDashboardValuation(평가금액), holdingSummary(총자산·평가손익).
 * 값이 없으면 지어내지 않고 null(숫자) / '-'(글자)로 둔다. 숫자 필드는 소수 원 단위만 반올림한다.
 *
 * 평가손익(pnl_*)  = 평균단가 대비. 홈의 '평가손익'과 같은 값.
 * 오늘 손익(day_*) = 종목별로 저장된 전일 대비(%)로 어제 평가금액을 되짚어 구한 합계.
 *                    평가금액이 있는 보유 종목 모두에 전일 대비가 있을 때만 값을 낸다(하나라도 없으면 null).
 *                    달러 종목의 환율 변동분은 넣지 않는다(환율 전일 대비를 쓰지 않음).
 */
import { holdingSummary, positionLabel, returnPct, type HomePosition } from '$lib/dashboard/home';
import { formatWon, MINUS as MINUS_SIGN } from '$lib/format/money';
import { computeDashboardValuation } from '$lib/server/domain/dashboard/valuation';
import type { WidgetHolding } from '$lib/server/repo/widget.repo';

export const WIDGET_TOP_COUNT = 5;
const MINUS = '-';
const NA = '-';

export type WidgetSign = -1 | 0 | 1;

export type WidgetTop = {
	name: string;
	ticker: string | null;
	/** 평가금액(원). 금액 숨김이면 null */
	value_krw: number | null;
	value_text: string;
	/** 전일 대비(%) — 저장된 값 그대로 */
	chg: number | null;
	chg_text: string;
	chg_sign: WidgetSign;
	/** 평균단가 대비 수익률(%) */
	ret: number | null;
	ret_text: string;
	ret_sign: WidgetSign;
};

export type WidgetSummary = {
	v: 1;
	/** 이 응답을 만든 시각(KST) 'M/D HH:MM' */
	updated: string;
	updated_iso: string;
	/** 보유 종목 중 가장 최근 시세 기준일 `YYYY-MM-DD`(없으면 null) */
	asof: string | null;
	asof_text: string;
	/** 보유 종목 수 / 평가금액이 계산된 종목 수 */
	count: number;
	priced: number;
	usdkrw: number | null;
	total_krw: number | null;
	total_text: string;
	total_full: string;
	pnl_krw: number | null;
	pnl_text: string;
	pnl_pct: number | null;
	pnl_pct_text: string;
	pnl_sign: WidgetSign;
	day_krw: number | null;
	day_text: string;
	day_pct: number | null;
	day_pct_text: string;
	day_sign: WidgetSign;
	top: WidgetTop[];
};

function sgn(v: number | null, decimals: number): WidgetSign {
	if (v == null || !Number.isFinite(v)) return 0;
	const r = Math.round(Math.abs(v) * 10 ** decimals);
	if (r === 0) return 0;
	return v > 0 ? 1 : -1;
}

/** '+1.23%' / '-0.50%' / '0.00%' — ASCII 부호(위젯 글꼴에서 깨지지 않게). */
export function pctText(v: number | null): string {
	if (v == null || !Number.isFinite(v)) return NA;
	const s = sgn(v, 2);
	return `${s > 0 ? '+' : s < 0 ? MINUS : ''}${Math.abs(v).toFixed(2)}%`;
}

/** 앱과 같은 '만 원'·'억' 축약(formatWon 그대로) + ASCII 부호. */
export function wonText(v: number | null, plus = false): string {
	if (v == null || !Number.isFinite(v)) return NA;
	const f = formatWon(v, { plus });
	return `${f.text}${f.unit}`.replaceAll(MINUS_SIGN, MINUS);
}

/** 전체 원 단위 정확한 값(축약 없음). */
function wonFull(v: number | null): string {
	if (v == null || !Number.isFinite(v)) return NA;
	return formatWon(v).exact.replaceAll(MINUS_SIGN, MINUS);
}

const round0 = (v: number | null): number | null => (v == null ? null : Math.round(v));
const round4 = (v: number | null): number | null => (v == null ? null : Math.round(v * 1e4) / 1e4);

/** KST 벽시계 값(UTC+9 고정, 서머타임 없음). */
function kstParts(now: Date) {
	const k = new Date(now.getTime() + 9 * 3_600_000);
	const p = (n: number) => String(n).padStart(2, '0');
	return {
		md: `${k.getUTCMonth() + 1}/${k.getUTCDate()}`,
		hm: `${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`,
		iso: `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())}T${p(k.getUTCHours())}:${p(k.getUTCMinutes())}:${p(k.getUTCSeconds())}+09:00`
	};
}

export type BuildWidgetOptions = {
	/** false면 금액(원) 필드를 비운다(퍼센트만). 기본 true. */
	amounts?: boolean;
	now?: Date;
};

export function buildWidgetSummary(
	holdings: readonly WidgetHolding[],
	usdkrw: { value: number; as_of: string } | null,
	opts: BuildWidgetOptions = {}
): WidgetSummary {
	const amounts = opts.amounts !== false;
	const now = opts.now ?? new Date();

	const valuation = computeDashboardValuation({
		positions: holdings.map((h) => ({
			id: h.id,
			qty: h.qty,
			currency: h.currency,
			status: 'holding'
		})),
		latestByInstrument: new Map(
			holdings
				.filter((h) => h.price != null && h.price_as_of != null)
				.map((h) => [
					h.instrument_id,
					{
						instrument_id: h.instrument_id,
						close: h.price as number,
						currency: h.currency,
						as_of: h.price_as_of as string
					}
				])
		),
		positionInstrument: new Map(holdings.map((h) => [h.id, h.instrument_id])),
		usdkrw
	});
	const valueById = new Map(valuation.positions.map((p) => [p.id, p.valueKrw]));

	const homeLike: HomePosition[] = holdings.map((h) => ({
		id: h.id,
		instrument_id: h.instrument_id,
		name: h.name,
		ticker: h.ticker,
		status: 'holding',
		currency: h.currency,
		qty: h.qty,
		avg_price: h.avg_price,
		trigger_price: null,
		trigger_direction: 'below',
		watch_only: false,
		price: h.price,
		price_as_of: h.price_as_of,
		value_krw: valueById.get(h.id) ?? null
	}));
	const sum = holdingSummary(homeLike, usdkrw && usdkrw.value > 0 ? usdkrw.value : null);

	// 오늘 손익: 평가금액이 있는 모든 종목에 전일 대비가 있을 때만.
	let dayKrw: number | null = null;
	let dayPct: number | null = null;
	const priced = homeLike.filter((p) => p.value_krw != null);
	if (
		priced.length > 0 &&
		holdings.every(
			(h) =>
				valueById.get(h.id) == null ||
				(h.change_pct != null && Number.isFinite(h.change_pct) && h.change_pct > -100)
		)
	) {
		let now_ = 0;
		let prev = 0;
		for (const h of holdings) {
			const value = valueById.get(h.id);
			if (value == null) continue;
			now_ += value;
			prev += value / (1 + (h.change_pct as number) / 100);
		}
		dayKrw = now_ - prev;
		dayPct = prev > 0 ? (dayKrw / prev) * 100 : null;
	}

	const asof =
		holdings
			.map((h) => h.price_as_of)
			.filter((d): d is string => d != null)
			.toSorted()
			.at(-1) ?? null;
	const asofM = asof ? /^\d{4}-(\d{2})-(\d{2})/.exec(asof) : null;

	const top: WidgetTop[] = homeLike
		.filter((p) => p.value_krw != null)
		.toSorted((a, b) => (b.value_krw as number) - (a.value_krw as number))
		.slice(0, WIDGET_TOP_COUNT)
		.map((p) => {
			const h = holdings.find((x) => x.id === p.id) as WidgetHolding;
			const ret = returnPct(p);
			return {
				name: positionLabel(p),
				ticker: p.ticker,
				value_krw: amounts ? round0(p.value_krw) : null,
				value_text: amounts ? wonText(p.value_krw) : NA,
				chg: round4(h.change_pct),
				chg_text: pctText(h.change_pct),
				chg_sign: sgn(h.change_pct, 2),
				ret: round4(ret),
				ret_text: pctText(ret),
				ret_sign: sgn(ret, 2)
			};
		});

	const t = kstParts(now);
	const show = (v: number | null) => (amounts ? v : null);
	return {
		v: 1,
		updated: `${t.md} ${t.hm}`,
		updated_iso: t.iso,
		asof,
		asof_text: asofM ? `${Number(asofM[1])}/${Number(asofM[2])}` : NA,
		count: holdings.length,
		priced: sum.priced,
		usdkrw: usdkrw && usdkrw.value > 0 ? usdkrw.value : null,
		total_krw: round0(show(sum.totalKrw)),
		total_text: amounts ? wonText(sum.totalKrw) : NA,
		total_full: amounts ? wonFull(sum.totalKrw) : NA,
		pnl_krw: round0(show(sum.pnlKrw)),
		pnl_text: amounts ? wonText(sum.pnlKrw, true) : NA,
		pnl_pct: round4(sum.pnlPct),
		pnl_pct_text: pctText(sum.pnlPct),
		pnl_sign: sgn(sum.pnlPct ?? sum.pnlKrw, 2),
		day_krw: round0(show(dayKrw)),
		day_text: amounts ? wonText(dayKrw, true) : NA,
		day_pct: round4(dayPct),
		day_pct_text: pctText(dayPct),
		day_sign: sgn(dayPct ?? dayKrw, 2),
		top
	};
}
