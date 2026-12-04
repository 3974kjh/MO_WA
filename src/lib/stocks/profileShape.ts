/**
 * 묶음5c — 종목 리포트 읽기 경로의 가벼운 모양 검사(zod 없음).
 *
 * 배경(L-r1-1): 상세를 열 때마다 payload 전체를 쓰기용 strict zod 스키마로 다시 검사했다(전형 19KB 웜 1~2ms,
 * 콜드 약 10ms). payload는 쓰기 때 이미 strict 검증·정규화(NFC·trim·길이·범위·마크업 거부)를 거쳐 저장되고
 * DB CHECK(≤96KB)가 크기를 지키므로, 읽기에서는 "화면이 던지지 않을 모양인가"만 본다.
 *
 * 이 검사가 하는 것(전부 O(n) typeof·Set 조회와 날짜 칸의 짧은 고정 정규식 하나, NFC·요청마다 클로저 생성 없음):
 * - 쓰기 스키마와 같은 타입 구조(객체·배열·문자열·숫자·불리언·null 허용, 열거형 값). 배열 원소까지 본다.
 * - 화면이 인덱스로 접근하는 정합성: ohlcv 날짜 엄격 오름차순(= 각 키 유일), bench.close 길이 = ohlcv 길이,
 *   metrics.key 유일, 재무표 row.values 길이 = periods 길이, 기간·행 key 유일.
 * 하지 않는 것: 길이·범위·마크업 검사, 모르는 키 거부. 그건 쓰기 경로(zod)의 몫이고, 화면은 텍스트 보간
 * (자동 이스케이프)·safeHref(링크)로만 그려서 읽기에서 다시 하지 않아도 안전하다. {@html}은 쓰지 않는다.
 * 쓰기 스키마와 타입이 어긋나지 않는지는 profileShape.spec.ts가 타입 변이 대조로 지킨다.
 */
import {
	BENCH_KEYS,
	FLOW_UNITS,
	METRIC_UNITS,
	SCHEDULE_KINDS,
	STOCK_PROFILE_SCHEMA_VERSION,
	VIEW_LENSES,
	VIEW_STATUSES
} from './profile';

type P = (v: unknown) => boolean;

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const isObj = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === 'object' && !Array.isArray(v);
const str: P = (v) => typeof v === 'string';
const num: P = (v) => typeof v === 'number' && Number.isFinite(v);
const bool: P = (v) => typeof v === 'boolean';
/** 달력 날짜 문자열(YYYY-MM-DD, Date가 읽을 수 있는 것). 차트·기간 계산이 Date로 바꾸므로 읽기에서도 본다 */
const isoDay: P = (v) =>
	typeof v === 'string' && v.length === 10 && ISO_DAY_RE.test(v) && !Number.isNaN(Date.parse(v));
const nul =
	(p: P): P =>
	(v) =>
		v === null || p(v);
/** 선택 필드: 없음·null·값 */
const opt =
	(p: P): P =>
	(v) =>
		v === undefined || v === null || p(v);
const oneOf = (list: readonly string[]): P => {
	const s = new Set<string>(list);
	return (v) => typeof v === 'string' && s.has(v);
};
const arrOf =
	(p: P): P =>
	(v) => {
		if (!Array.isArray(v)) return false;
		for (let i = 0; i < v.length; i++) if (!p(v[i])) return false;
		return true;
	};
const shape = (fields: Record<string, P>): P => {
	const keys = Object.keys(fields);
	const preds = keys.map((k) => fields[k]);
	return (v) => {
		if (!isObj(v)) return false;
		for (let i = 0; i < keys.length; i++) if (!preds[i](v[keys[i]])) return false;
		return true;
	};
};

const ohlcvRow: P = (v) =>
	Array.isArray(v) &&
	v.length === 6 &&
	isoDay(v[0]) &&
	num(v[1]) &&
	num(v[2]) &&
	num(v[3]) &&
	num(v[4]) &&
	num(v[5]);

const financialTable: P = shape({
	periods: arrOf(shape({ key: str, label: str, estimate: bool })),
	rows: arrOf(shape({ key: str, label: str, unit: str, values: arrOf(nul(num)) }))
});

const labelValue = shape({ label: str, value: str });

const payloadShape: P = shape({
	role: oneOf(['hold', 'watch']),
	header: shape({
		price: num,
		currency: oneOf(['KRW', 'USD']),
		change_pct: nul(num),
		prev_close: nul(num),
		day_high: nul(num),
		day_low: nul(num),
		high_52w: nul(num),
		low_52w: nul(num),
		volume: nul(num),
		market_time: nul(str)
	}),
	stance: nul(shape({ label: str, source: nul(str) })),
	memo: nul(str),
	metrics: arrOf(
		shape({
			key: str,
			label: str,
			value: nul(num),
			unit: oneOf(METRIC_UNITS),
			sector_avg: nul(num),
			note: nul(str)
		})
	),
	ohlcv: shape({ rows: arrOf(ohlcvRow) }),
	bench: arrOf(shape({ key: oneOf(BENCH_KEYS), close: arrOf(nul(num)) })),
	flows: arrOf(
		shape({
			date: isoDay,
			foreign_net: nul(num),
			inst_net: nul(num),
			indiv_net: nul(num),
			foreign_hold_pct: nul(num)
		})
	),
	flow_unit: opt(oneOf(FLOW_UNITS)),
	financials: nul(shape({ quarter: nul(financialTable), annual: nul(financialTable) })),
	product: nul(shape({ fields: arrOf(labelValue), lines: arrOf(str) })),
	schedule: arrOf(shape({ date: isoDay, label: str, kind: oneOf(SCHEDULE_KINDS) })),
	research: arrOf(
		shape({
			date: isoDay,
			broker: str,
			title: str,
			target_price: nul(num),
			opinion: nul(str),
			url: nul(str)
		})
	),
	views: arrOf(
		shape({
			lens: oneOf(VIEW_LENSES),
			label: str,
			mine: nul(str),
			text: str,
			status: oneOf(VIEW_STATUSES),
			source: nul(str)
		})
	),
	plan: nul(
		shape({
			status: str,
			alignment: nul(str),
			align_reason: nul(str),
			fields: arrOf(shape({ label: str, value: str })),
			steps: arrOf(shape({ label: str, ratio_pct: num, filled: bool, condition: nul(str) })),
			triggers: arrOf(shape({ price: num, direction: oneOf(['above', 'below']), label: str }))
		})
	),
	rationale: arrOf(shape({ heading: str, paragraphs: arrOf(str) })),
	sources: arrOf(shape({ label: str, publisher: nul(str), accessed_at: nul(str), url: nul(str) })),
	disclaimer: nul(str)
});

type Keyed = { key: unknown };
const uniqueKeys = (items: Keyed[]): boolean => {
	const seen = new Set<unknown>();
	for (const it of items) {
		if (seen.has(it.key)) return false;
		seen.add(it.key);
	}
	return true;
};

/** payloadShape를 통과한 값에 대한 정합성(화면이 인덱스·key로 접근하는 부분) */
function consistent(p: Record<string, unknown>): boolean {
	const rows = (p.ohlcv as { rows: [string, ...number[]][] }).rows;
	for (let i = 1; i < rows.length; i++) if (rows[i][0] <= rows[i - 1][0]) return false;
	const bench = p.bench as Array<{ key: string; close: unknown[] }>;
	for (const b of bench) if (b.close.length !== rows.length) return false;
	if (!uniqueKeys(bench) || !uniqueKeys(p.metrics as Keyed[])) return false;
	const fin = p.financials as {
		quarter: { periods: Keyed[]; rows: Array<Keyed & { values: unknown[] }> } | null;
		annual: { periods: Keyed[]; rows: Array<Keyed & { values: unknown[] }> } | null;
	} | null;
	if (fin) {
		for (const t of [fin.quarter, fin.annual]) {
			if (!t) continue;
			if (!uniqueKeys(t.periods) || !uniqueKeys(t.rows)) return false;
			for (const r of t.rows) if (r.values.length !== t.periods.length) return false;
		}
	}
	return true;
}

/**
 * 저장된 payload가 화면에 그려도 되는 모양인가. 예외를 던지지 않는다(false = 이 종목 리포트 카드만 오류 상태).
 * `schemaVersion`을 넘기면 지원 버전과 같은지도 본다(다르면 false).
 */
export function isRenderableProfile(raw: unknown, schemaVersion?: number): boolean {
	if (schemaVersion !== undefined && schemaVersion !== STOCK_PROFILE_SCHEMA_VERSION) return false;
	try {
		return payloadShape(raw) && consistent(raw as Record<string, unknown>);
	} catch {
		return false;
	}
}
