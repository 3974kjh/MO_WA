/**
 * G7b — upsert_return_series 입력 스키마(zod, 서버 전용). 순수 도우미·타입은 `$lib/goal/returnSeries`.
 * 규칙은 DB 제약(20261219090000_return_series.sql)과 같은 기준으로 맞춘다: 앱이 먼저 거부해 DB CHECK(23514)는 백스톱.
 */
import { z } from 'zod';
import { MAX_LEVELS_JSON_BYTES, monthDiff, type ReturnSeriesRecord } from '$lib/goal/returnSeries';
import { jsonbTextBytes } from './stockProfileSchema';

export const RET_ITEMS_MAX = 8;
/** 소유자당 시리즈 행 수 상한 */
export const RET_OWNER_ROWS_MAX = 200;
/** 요청 전체 크기 선검사 상한(128KB). zod 전에 거부해 CPU를 아낀다. */
export const RET_MAX_REQUEST_BYTES = 131_072;
/** DB 안전망과 같은 기준(jsonb 텍스트 바이트) */
export const RET_LEVELS_DB_MAX = 24_576;
export const RET_SOURCE_DB_MAX = 4_096;
export const RET_QUALITY_DB_MAX = 32_768;

export const RET_RULES = {
	schema: 'R-RET-01',
	history: 'R-RET-02',
	size: 'R-RET-03',
	limits: 'R-RET-04',
	owned: 'R-RET-05',
	storage: 'R-RET-06',
	identity: 'R-PERM-03'
} as const;

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const SeriesKey = z.string().regex(/^(KRX|US|IDX|FX):[A-Z0-9^.-]{1,20}$/);
const DiffMonth = z.object({ month: Month, diff_pp: z.number().nonnegative() }).strict();

export const ReturnSeriesSource = z
	.object({
		primary: z.string().min(1).max(64),
		primary_column: z.string().max(32),
		fallback_used: z.boolean(),
		cross_check: z.string().max(64).nullable(),
		krx_regular_close: z.boolean(),
		nxt_excluded: z.boolean(),
		dividends: z.boolean(),
		month_end_rule: z.string().max(200),
		fdr_version: z.string().max(32),
		pandas_version: z.string().max(32),
		batch_version: z.string().max(32),
		fetched_at: z.string().datetime({ offset: true })
	})
	.strict();

export const ReturnSeriesQuality = z
	.object({
		flagged_months: z.array(DiffMonth).max(600),
		nxt_diff_months: z.array(DiffMonth).max(600),
		record_only_months: z.array(DiffMonth).max(1200).default([]),
		cross_check_coverage: z
			.object({
				compared_months: z.number().int().nonnegative(),
				from: Month.nullable(),
				to: Month.nullable()
			})
			.strict(),
		missing_months: z.array(Month).max(1200),
		dropped_rows: z
			.object({ nonpositive: z.number().int().nonnegative(), nan: z.number().int().nonnegative() })
			.strict(),
		flag_threshold_pp: z.number().positive()
	})
	.strict();

/** 한 항목. hold는 보내지 않는다 — 읽는 쪽이 오늘 날짜로 다시 계산. */
export const ReturnSeriesItem = z
	.object({
		series_key: SeriesKey,
		name: z.string().min(1).max(80),
		asset_class: z.enum(['stock', 'etf', 'index', 'fx']),
		market: z.string().min(1).max(16),
		currency: z.enum(['KRW', 'USD']),
		basis: z.enum(['total_return', 'price']),
		dividends_included: z.boolean(),
		first_month: Month,
		last_month: Month,
		levels: z.array(z.number().positive().finite().nullable()).min(2).max(1200),
		source: ReturnSeriesSource,
		quality: ReturnSeriesQuality,
		sha256: z.string().regex(/^[0-9a-f]{64}$/)
	})
	.strict()
	.superRefine((v, ctx) => {
		const add = (message: string, path: string[] = []) =>
			ctx.addIssue({ code: 'custom', message, path });
		if (monthDiff(v.first_month, v.last_month) + 1 !== v.levels.length)
			add('levels length != months between first_month and last_month', ['levels']);
		if (v.levels[0] === null || v.levels[v.levels.length - 1] === null)
			add('first/last level must be present', ['levels']);
		if (new TextEncoder().encode(JSON.stringify(v.levels)).length > MAX_LEVELS_JSON_BYTES)
			add('levels too large', ['levels']);
		// DB 제약(return_series_krx_no_div)과 같다: KRX 키는 배당 미포함(N3)
		if (v.series_key.startsWith('KRX:') && v.dividends_included)
			add('KRX series must not include dividends (N3)', ['dividends_included']);
	});

export const UpsertReturnSeriesInput = z
	.object({
		items: z.array(ReturnSeriesItem).min(1).max(RET_ITEMS_MAX),
		dry_run: z.boolean().optional()
	})
	.strict();
export type UpsertReturnSeriesInput = z.infer<typeof UpsertReturnSeriesInput>;

/** 계약 타입(순수 파일)과 zod 출력이 같은 모양인지 컴파일 때 확인 */
type _SameShape = z.infer<typeof ReturnSeriesItem> extends ReturnSeriesRecord ? true : never;
export const _sameShape: _SameShape = true;

/** 저장 형태(jsonb 텍스트) 크기 검사 결과: 넘는 칸 이름 목록 */
export function storedSizeViolations(item: z.infer<typeof ReturnSeriesItem>): string[] {
	const out: string[] = [];
	if (jsonbTextBytes(item.levels) > RET_LEVELS_DB_MAX) out.push('levels');
	if (jsonbTextBytes(item.source) > RET_SOURCE_DB_MAX) out.push('source');
	if (jsonbTextBytes(item.quality) > RET_QUALITY_DB_MAX) out.push('quality');
	return out;
}
