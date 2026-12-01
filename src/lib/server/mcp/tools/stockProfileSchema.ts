/**
 * 묶음5b — upsert_stock_profile 입력 계약(v1, zod strict).
 * - 모르는 키는 어디서든 거부(strictObject). 배열 길이·문자열 길이·숫자 범위 상한.
 * - 문자열: NFC 정규화 후 제어문자 금지(문단 필드만 \n 허용), '<태그' 형태 거부(HTML 오송신 차단),
 *   'javascript:'·'data:' 같은 스킴 문자열도 거부. URL은 https:// 만, 공백·따옴표·꺾쇠 없이 ≤300자.
 * - 저장은 숫자·평문뿐이다. 화면은 텍스트 보간과 자체 SVG로만 그린다(살균 파이프라인 불필요).
 */
import { z } from 'zod';
import {
	BENCH_KEYS,
	FLOW_UNITS,
	METRIC_UNITS,
	SCHEDULE_KINDS,
	STOCK_PROFILE_SCHEMA_VERSION,
	VIEW_LENSES,
	VIEW_STATUSES
} from '$lib/stocks/profile';
import { isRealIsoDate } from '../marketCalendar';

export const SP_RULES = {
	schema: 'R-SP-01',
	tooLarge: 'R-SP-02',
	markup: 'R-SP-03',
	ticker: 'R-SP-04',
	asOf: 'R-SP-05',
	stale: 'R-SP-06',
	series: 'R-SP-07',
	currency: 'R-SP-08',
	concurrent: 'R-SP-09',
	storage: 'R-SP-10',
	identity: 'R-PERM-03'
} as const;

/** '<a', '</x', '<!--', '<?x', '<svg' 등 브라우저가 태그로 읽는 꼴. 부등호 비교('PER < 10', '3<5', 'a < b')는 통과. */
export const MARKUP_RE = /<[/!?]?[A-Za-z]|<!--/;
const SCHEME_RE = /\b(?:javascript|vbscript|data)\s*:/i;
// eslint-disable-next-line no-control-regex
const CTRL_INLINE_RE = /[\u0000-\u001f\u007f\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const CTRL_PARA_RE = /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/;
/** 짝 없는 서러게이트: PG jsonb가 거부(22P05)하므로 앱에서 먼저 VALIDATION으로 막는다. */
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function text(max: number, opts: { min?: number; multiline?: boolean } = {}) {
	const ctrl = opts.multiline ? CTRL_PARA_RE : CTRL_INLINE_RE;
	return z
		.string()
		.max(max * 2) // 정규화 전 대략 상한(CPU 보호)
		.transform((s) => s.normalize('NFC').trim())
		.pipe(
			z
				.string()
				.min(opts.min ?? 1)
				.max(max)
				.refine((s) => !ctrl.test(s), { message: 'control characters are not allowed' })
				.refine((s) => !LONE_SURROGATE_RE.test(s), { message: 'unpaired surrogate is not allowed' })
				.refine((s) => !MARKUP_RE.test(s), {
					message: `${SP_RULES.markup}: markup/tag-like text is not allowed`
				})
				.refine((s) => !SCHEME_RE.test(s), {
					message: `${SP_RULES.markup}: script/data scheme text is not allowed`
				})
		);
}

const httpsUrl = z
	.string()
	.max(300)
	.refine(
		(s) => {
			// L-2: NUL 등 제어문자(\u0000-\u001f, \u007f)·짝 없는 서러게이트 제외 → DB 22P05(INTERNAL) 대신 VALIDATION
			// eslint-disable-next-line no-control-regex
			if (!/^https:\/\/[^\s"'<>`\\\u0000-\u001f\u007f]+$/.test(s)) return false;
			if (LONE_SURROGATE_RE.test(s)) return false;
			try {
				const u = new URL(s);
				return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.');
			} catch {
				return false;
			}
		},
		{ message: 'url must be an https:// URL without spaces, quotes or credentials' }
	);

const isoDate = z
	.string()
	.max(10)
	.refine((v) => isRealIsoDate(v), { message: 'must be a real ISO date YYYY-MM-DD' });

const isoDateTime = z.iso.datetime({ offset: true }).max(40);

/**
 * L-1: 0이 아닌 |x| < 1e-6은 거부. JS가 지수 표기(1e-7)로 보내는 수는 PG numeric 텍스트에서 길게 펼쳐져
 * (5e-324 → 300자+) 앱 크기와 DB 크기가 달라진다. 상한은 1e15라 큰 쪽 지수 표기(≥1e21)는 원래 없다.
 */
export const MIN_ABS_NONZERO = 1e-6;
const plainMagnitude = (v: number) => v === 0 || Math.abs(v) >= MIN_ABS_NONZERO;
const nz = { message: `non-zero numbers must have |x| >= ${MIN_ABS_NONZERO}` };
const num = (min = -1e15, max = 1e15) =>
	z.number().finite().min(min).max(max).refine(plainMagnitude, nz);
const pos = () => z.number().finite().gt(0).max(1e15).refine(plainMagnitude, nz);
const pct = () => z.number().finite().min(-100_000).max(100_000).refine(plainMagnitude, nz);

const ohlcvRow = z
	.tuple([
		isoDate,
		pos(),
		pos(),
		pos(),
		pos(),
		z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
	])
	.refine(([, o, h, l, c]) => h >= l && h >= Math.max(o, c) - 1e-9 && l <= Math.min(o, c) + 1e-9, {
		message: 'ohlcv row: high/low must bound open/close'
	});

const financialTable = z
	.strictObject({
		periods: z
			.array(
				z.strictObject({
					key: z.string().regex(/^\d{6}$/, 'period key YYYYMM'),
					label: text(12),
					estimate: z.boolean()
				})
			)
			.min(1)
			.max(8),
		rows: z
			.array(
				z.strictObject({
					key: z.string().regex(/^[a-z0-9_]{1,40}$/),
					label: text(20),
					unit: text(12, { min: 0 }),
					values: z.array(num().nullable()).max(8)
				})
			)
			.max(20)
	})
	.refine((t) => t.rows.every((r) => r.values.length === t.periods.length), {
		message: 'financials: every row.values must match periods length'
	});

const labelValue = z.strictObject({ label: text(30), value: text(120) });

export const stockProfilePayloadSchema = z
	.strictObject({
		role: z.enum(['hold', 'watch']),
		header: z.strictObject({
			price: pos(),
			currency: z.enum(['KRW', 'USD']),
			change_pct: pct().nullable(),
			prev_close: pos().nullable(),
			day_high: pos().nullable(),
			day_low: pos().nullable(),
			high_52w: pos().nullable(),
			low_52w: pos().nullable(),
			volume: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
			market_time: isoDateTime.nullable()
		}),
		stance: z.strictObject({ label: text(40), source: text(160).nullable() }).nullable(),
		memo: text(600, { multiline: true }).nullable(),
		metrics: z
			.array(
				z.strictObject({
					key: z.string().regex(/^[a-z0-9_]{1,40}$/),
					label: text(30),
					value: num().nullable(),
					unit: z.enum(METRIC_UNITS),
					sector_avg: num().nullable(),
					note: text(160).nullable()
				})
			)
			.max(40),
		ohlcv: z.strictObject({ rows: z.array(ohlcvRow).max(260) }),
		bench: z
			.array(z.strictObject({ key: z.enum(BENCH_KEYS), close: z.array(pos().nullable()).max(260) }))
			.max(2),
		flows: z
			.array(
				z.strictObject({
					date: isoDate,
					foreign_net: num().nullable(),
					inst_net: num().nullable(),
					indiv_net: num().nullable(),
					foreign_hold_pct: num(0, 100).nullable()
				})
			)
			.max(10),
		// R-4: 수급 단위(선택, 하위 호환). 없으면 화면은 '단위 정보 없음'
		flow_unit: z.enum(FLOW_UNITS).nullable().optional(),
		financials: z
			.strictObject({ quarter: financialTable.nullable(), annual: financialTable.nullable() })
			.nullable(),
		product: z
			.strictObject({ fields: z.array(labelValue).max(12), lines: z.array(text(200)).max(8) })
			.nullable(),
		schedule: z
			.array(z.strictObject({ date: isoDate, label: text(80), kind: z.enum(SCHEDULE_KINDS) }))
			.max(12),
		research: z
			.array(
				z.strictObject({
					date: isoDate,
					broker: text(40),
					title: text(120),
					target_price: pos().nullable(),
					opinion: text(20).nullable(),
					url: httpsUrl.nullable()
				})
			)
			.max(10),
		views: z
			.array(
				z.strictObject({
					lens: z.enum(VIEW_LENSES),
					label: text(20),
					mine: text(200).nullable(),
					text: text(400),
					status: z.enum(VIEW_STATUSES),
					source: text(160).nullable()
				})
			)
			.max(6),
		plan: z
			.strictObject({
				status: text(60),
				alignment: text(20).nullable(),
				align_reason: text(400).nullable(),
				fields: z.array(z.strictObject({ label: text(20), value: text(80) })).max(8),
				steps: z
					.array(
						z.strictObject({
							label: text(30),
							ratio_pct: num(0, 100),
							filled: z.boolean(),
							condition: text(80).nullable()
						})
					)
					.max(6),
				triggers: z
					.array(
						z.strictObject({ price: pos(), direction: z.enum(['above', 'below']), label: text(60) })
					)
					.max(6)
			})
			.nullable(),
		rationale: z
			.array(
				z.strictObject({
					heading: text(60),
					paragraphs: z
						.array(text(800, { multiline: true }))
						.min(1)
						.max(6)
				})
			)
			.max(8),
		sources: z
			.array(
				z.strictObject({
					label: text(80),
					publisher: text(60).nullable(),
					accessed_at: isoDateTime.nullable(),
					url: httpsUrl.nullable()
				})
			)
			.min(1)
			.max(20),
		disclaimer: text(200).nullable()
	})
	.superRefine((p, ctx) => {
		const rows = p.ohlcv.rows;
		for (let i = 1; i < rows.length; i++) {
			if (rows[i][0] <= rows[i - 1][0]) {
				ctx.addIssue({
					code: 'custom',
					path: ['ohlcv', 'rows', i, 0],
					message: `${SP_RULES.series}: ohlcv dates must be strictly ascending (no duplicates)`
				});
				break;
			}
		}
		p.bench.forEach((b, k) => {
			if (b.close.length !== rows.length) {
				ctx.addIssue({
					code: 'custom',
					path: ['bench', k, 'close'],
					message: `${SP_RULES.series}: bench.close length must equal ohlcv.rows length`
				});
			}
		});
		if (new Set(p.bench.map((b) => b.key)).size !== p.bench.length) {
			ctx.addIssue({ code: 'custom', path: ['bench'], message: 'bench keys must be unique' });
		}
		if (new Set(p.metrics.map((m) => m.key)).size !== p.metrics.length) {
			ctx.addIssue({ code: 'custom', path: ['metrics'], message: 'metric keys must be unique' });
		}
	});

/**
 * L-3: DB에서 읽은 payload를 쓰기와 같은 strict 스키마로 다시 검사한다. 깨진 행(수동 수정·옛 스키마 등)은 null →
 * 그 종목의 리포트 카드만 오류 상태가 되고 페이지(HTTP 200)·다른 종목은 영향 없다. 예외를 던지지 않는다.
 */
export function parseStoredProfilePayload(
	raw: unknown
): z.output<typeof stockProfilePayloadSchema> | null {
	try {
		const r = stockProfilePayloadSchema.safeParse(raw);
		return r.success ? r.data : null;
	} catch {
		return null;
	}
}

export const stockProfileInputShape = {
	ticker: z.string().max(12),
	as_of: isoDate,
	generated_at: isoDateTime,
	schema_version: z.literal(STOCK_PROFILE_SCHEMA_VERSION),
	dry_run: z.boolean(),
	// Nit-3: `__proto__`·`constructor`·`prototype` 키는 record 복사와 신원 정리 단계(DANGEROUS_KEYS)에서 조용히
	// 사라지므로, MCP SDK가 이 스키마로 원본을 검사할 때(핸들러보다 먼저) 거부한다. 루트 키는 strictObject가 거부.
	profile: z.preprocess(
		(v, ctx) => {
			const hit = findReservedKey(v, 'profile');
			if (hit)
				ctx.issues.push({
					code: 'custom',
					message: `reserved key is not allowed: ${hit}`,
					input: v
				});
			return v;
		},
		z.record(z.string(), z.unknown())
	)
};

export const stockProfileInputSchema = z.strictObject({
	...stockProfileInputShape,
	profile: stockProfilePayloadSchema
});

export type StockProfileInput = z.infer<typeof stockProfileInputSchema>;

/** Nit-3: 프로토타입 계열 키(zod가 조용히 버림). 원본 인자에서 own key로 찾아 거부한다. */
export const RESERVED_KEYS: ReadonlySet<string> = new Set([
	'__proto__',
	'constructor',
	'prototype'
]);
export function findReservedKey(value: unknown, path: string, depth = 0): string | null {
	if (depth > 16 || value === null || typeof value !== 'object') return null;
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++) {
			const hit = findReservedKey(value[i], `${path}.${i}`, depth + 1);
			if (hit) return hit;
		}
		return null;
	}
	for (const k of Object.keys(value)) {
		if (RESERVED_KEYS.has(k)) return `${path}.${k}`.slice(0, 80);
		const hit = findReservedKey((value as Record<string, unknown>)[k], `${path}.${k}`, depth + 1);
		if (hit) return hit;
	}
	return null;
}

/**
 * L-1: PG `jsonb::text` 출력과 바이트가 같은 직렬화. DB CHECK `octet_length(payload::text)`와 같은 기준으로
 * 앱이 크기를 재므로 dry_run 통과 == 실제 쓰기 통과.
 * - 구분자 `", "`·`": "`(jsonb 출력 규칙). 키 순서는 바이트 수와 무관해 정렬하지 않는다(jsonb는 길이→바이트 순).
 * - 문자열: JSON.stringify와 PG escape_json의 이스케이프 집합이 같다(\" \\ \b \f \n \r \t, 기타 <0x20은 \u00XX,
 *   비ASCII는 UTF-8 그대로). 짝 없는 서러게이트는 스키마가 막는다.
 * - 숫자: PG numeric 텍스트(지수 없는 10진). 스키마가 |x|<1e-6을 막아 실제로는 String(x)와 같지만, 방어적으로 펼친다.
 * - undefined 값의 키는 빠진다(JSON.stringify와 동일), 배열 안 undefined는 null.
 */
export function pgNumericText(n: number): string {
	if (n === 0) return '0';
	const s = String(n);
	const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
	if (!m) return s;
	const digits = m[2] + (m[3] ?? '');
	const point = 1 + Number(m[4]);
	if (point <= 0) return `${m[1]}0.${'0'.repeat(-point)}${digits}`;
	if (point >= digits.length) return `${m[1]}${digits}${'0'.repeat(point - digits.length)}`;
	return `${m[1]}${digits.slice(0, point)}.${digits.slice(point)}`;
}

export function jsonbText(value: unknown): string {
	if (value === null || value === undefined) return 'null';
	if (typeof value === 'number') return pgNumericText(value);
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	if (typeof value === 'string') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
	const obj = value as Record<string, unknown>;
	return `{${Object.keys(obj)
		.filter((k) => obj[k] !== undefined)
		.map((k) => `${JSON.stringify(k)}: ${jsonbText(obj[k])}`)
		.join(', ')}}`;
}

const utf8 = new TextEncoder();
/** DB CHECK와 같은 기준의 바이트 수 = octet_length(payload::text) */
export function jsonbTextBytes(value: unknown): number {
	return utf8.encode(jsonbText(value)).length;
}

/** 키 정렬 JSON(멱등 비교용 sha256 입력). 배열 순서는 의미가 있어 유지. */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	const obj = value as Record<string, unknown>;
	return `{${Object.keys(obj)
		.filter((k) => obj[k] !== undefined)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
		.join(',')}}`;
}
