import { z } from 'zod';
import {
	PRINCIPLE_CLAUSES,
	SUGGESTED_STOP_PCT,
	type PrincipleClauseId
} from '../principles/clauses';
import { alignmentValues } from './equityMeta';

/**
 * Q-33 매수 계획서(`reports.subtype='buy_plan'`)의 `reports.meta` 구조 (IP-1, 투자원칙 8·9·12절).
 *
 * - **저장 계약은 그대로 자유형이다**(`buyPlanMetaSchema` = 아무 객체). 기존 초안 meta가 어떤 모양이든 저장·읽기가 깨지지 않는다.
 * - 구조는 `readBuyPlanMeta()`가 필드별로 따로 읽는다. 형식이 맞는 필드만 `fields`에 담고, 나머지는 WARN(BP-W*)으로만 알린다.
 *   **저장을 막지 않고, 값을 고치거나 채우지 않는다**(자동 변환·기본값 없음).
 * - 키 `alignment`는 Q-20 종목 컨텍스트(R-VAL-R15) 키라 쓰지 않는다. 시장관은 `market_view.alignment`.
 * - 퍼센트는 모두 "%" 단위 숫자다(30 = 30%). 손절 %는 음수(−20 = −20%).
 */
export const buyPlanMetaSchema = z.record(z.string(), z.unknown()).optional().nullable();
export type BuyPlanMeta = z.infer<typeof buyPlanMetaSchema>;

const text = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.refine((s) => {
		const d = new Date(`${s}T00:00:00Z`);
		return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
	}, 'invalid date');

export const buyPlanTrancheSchema = z.object({
	/** 회차 비중(이 종목 최대 투입액 대비 %) */
	weight_pct: z.number().gt(0).max(100),
	/** 회차 예정일(이 날이 지나야 집행 검토, 9절) */
	scheduled_date: isoDate.optional(),
	/** 집행 조건(예: 직전 매수가 미만 또는 외국인·기관 모두 순매수) */
	condition: text(500).optional()
});

/** 필드별 스키마. 키 = meta 키 */
export const buyPlanFieldSchemas = {
	/** 투자 기간: 단기/장기(손절 기준이 다름) + 자유 기간 표기 */
	horizon: z.object({
		term: z.enum(['short', 'long']),
		period: text(100).optional()
	}),
	/** 종목당 최대 투입액(시드 대비 %) */
	max_weight_pct: z.number().gt(0).max(100),
	/** 목표 수익률 T(%) */
	target_return_pct: z.number().gt(0).max(1000),
	/** 가격 손절선: % 또는 가격 중 하나 이상 */
	stop_line: z
		.object({
			pct: z.number().gte(-100).lt(0).optional(),
			price: z.number().positive().optional()
		})
		.refine((v) => v.pct !== undefined || v.price !== undefined, 'pct or price required'),
	/** 분할매수 회차(최대 10, R-FMT-14 :::tranche와 같은 상한) */
	tranches: z.array(buyPlanTrancheSchema).min(1).max(10),
	/** 회차 간 최소 간격(일). 선택 */
	min_interval_days: z.number().int().min(0).max(365),
	/** 논지(논거) */
	theses: z.array(text(500)).min(1).max(20),
	/** 논지가 깨지는 신호(12절) */
	thesis_break_signals: z.array(text(500)).min(1).max(20),
	/** 시장관 일치 점검(8절, 2026-10-28 개정) */
	market_view: z.object({
		alignment: z.enum(alignmentValues),
		note: text(500).optional()
	})
} as const;

export type BuyPlanFieldKey = keyof typeof buyPlanFieldSchemas;
export type BuyPlanFields = {
	[K in BuyPlanFieldKey]?: z.infer<(typeof buyPlanFieldSchemas)[K]>;
};
export const BUY_PLAN_FIELD_KEYS = Object.keys(buyPlanFieldSchemas) as BuyPlanFieldKey[];

/** 없으면 BP-W02(8절 필수 항목). min_interval_days·market_view는 따로(선택 / BP-W08) */
export const BUY_PLAN_REQUIRED_KEYS = [
	'horizon',
	'max_weight_pct',
	'target_return_pct',
	'stop_line',
	'tranches',
	'theses',
	'thesis_break_signals'
] as const satisfies readonly BuyPlanFieldKey[];

/** 점검 ID(코드 상수). 모두 WARN이며 저장을 막지 않는다. */
export const BUY_PLAN_WARN = {
	'BP-W01': { clause: 'TR-08-PLAN-FIELDS', what: '구조화된 계획서 항목이 없음' },
	'BP-W02': { clause: 'TR-08-PLAN-FIELDS', what: '필수 항목 없음' },
	'BP-W03': { clause: 'TR-08-PLAN-FIELDS', what: '항목 형식이 맞지 않음(값은 그대로 저장)' },
	'BP-W04': { clause: 'TR-09-TRANCHE-SHAPE', what: '회차 비중 합이 100%가 아님' },
	'BP-W05': { clause: 'TR-09-NO-MERGE', what: '회차 예정일이 앞 회차보다 늦지 않음' },
	'BP-W06': { clause: 'TR-09-TRANCHE-GATE', what: '집행 조건이 없는 회차' },
	'BP-W07': { clause: 'TR-12-STOP-LINE', what: '손절선이 원칙 제안 기준보다 느슨함' },
	'BP-W08': { clause: 'TR-08-MARKET-VIEW', what: '시장관 일치 점검 없음·미점검·반대인데 근거 없음' }
} as const satisfies Record<string, { clause: PrincipleClauseId; what: string }>;

export type BuyPlanWarnId = keyof typeof BUY_PLAN_WARN;

/**
 * O-6(PM 결정 2026-11-30): MCP upsert_report `meta` 설명에 싣는 buy_plan 안내. 위 상수(필드 키·필수 키·BP-W 목록)에서
 * **생성**하므로 코드와 어긋나지 않는다(문구 전용 — 검증·권한·저장 동작과 무관).
 */
export function buyPlanMetaGuide(): string {
	const required = new Set<string>(BUY_PLAN_REQUIRED_KEYS);
	const fields = BUY_PLAN_FIELD_KEYS.map((k) => (required.has(k) ? `${k}*` : k)).join(', ');
	const warns = (Object.keys(BUY_PLAN_WARN) as BuyPlanWarnId[])
		.map((id) => `${id} ${BUY_PLAN_WARN[id].what} (${BUY_PLAN_WARN[id].clause})`)
		.join('; ');
	return (
		`subtype='buy_plan'이면 원칙 8~12절 계획서 항목을 meta에 구조화해 쓴다(Q-33, 모든 키 선택; *=8절 필수 항목, 없으면 BP-W02): ${fields}. ` +
		`점검은 모두 WARN이며 저장을 막지 않고 값을 바꾸거나 채우지 않는다: ${warns}. ` +
		'`alignment` 키는 종목 컨텍스트(R-VAL-R15)용이므로 시장관은 `market_view.alignment`에 쓴다.'
	);
}
export type BuyPlanWarning = {
	id: BuyPlanWarnId;
	clause: PrincipleClauseId;
	field?: string;
	message: string;
};
export type BuyPlanView = { fields: BuyPlanFields; warnings: BuyPlanWarning[] };

function warn(id: BuyPlanWarnId, detail: string, field?: string): BuyPlanWarning {
	const { clause } = BUY_PLAN_WARN[id];
	const section = PRINCIPLE_CLAUSES[clause].section;
	return {
		id,
		clause,
		...(field ? { field } : {}),
		message: `[${clause} §${section}] ${detail}`
	};
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const has = (o: Record<string, unknown>, k: string) =>
	Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null;

/**
 * meta를 읽기만 한다(입력을 바꾸지 않음). `undefined` = 이번 쓰기에서 meta를 보내지 않음.
 * 결과 `fields`는 형식이 맞는 항목만, `warnings`는 순서가 고정(BP 번호·필드 순).
 */
export function readBuyPlanMeta(meta: unknown): BuyPlanView {
	if (meta === undefined) {
		return { fields: {}, warnings: [warn('BP-W01', 'meta not sent; buy-plan fields not checked')] };
	}
	if (!isPlainObject(meta) || !BUY_PLAN_FIELD_KEYS.some((k) => has(meta, k))) {
		return {
			fields: {},
			warnings: [warn('BP-W01', 'meta has no buy-plan fields (horizon, tranches, …)')]
		};
	}
	const fields: Record<string, unknown> = {};
	const warnings: BuyPlanWarning[] = [];
	const malformed: BuyPlanWarning[] = [];
	for (const key of BUY_PLAN_FIELD_KEYS) {
		if (!has(meta, key)) continue;
		const parsed = buyPlanFieldSchemas[key].safeParse(meta[key]);
		if (parsed.success) fields[key] = parsed.data;
		else {
			const at = parsed.error.issues[0]?.path.join('.') ?? '';
			malformed.push(warn('BP-W03', `${key} is malformed${at ? ` at ${at}` : ''}`, `meta.${key}`));
		}
	}
	const f = fields as BuyPlanFields;
	for (const key of BUY_PLAN_REQUIRED_KEYS) {
		if (!has(meta, key)) warnings.push(warn('BP-W02', `${key} is missing`, `meta.${key}`));
	}
	warnings.push(...malformed);

	if (f.tranches) {
		const sum = Math.round(f.tranches.reduce((s, t) => s + t.weight_pct, 0) * 10) / 10;
		if (sum !== 100) {
			warnings.push(warn('BP-W04', `tranche weights sum to ${sum}%`, 'meta.tranches'));
		}
		let prev: string | null = null;
		for (let i = 0; i < f.tranches.length; i++) {
			const d = f.tranches[i].scheduled_date;
			if (!d) continue;
			if (prev !== null && d <= prev) {
				warnings.push(
					warn(
						'BP-W05',
						`tranche ${i + 1} date is not after the previous one`,
						`meta.tranches.${i}`
					)
				);
			}
			prev = d;
		}
		const noCond = f.tranches.flatMap((t, i) => (t.condition ? [] : [i + 1]));
		if (noCond.length) {
			warnings.push(
				warn('BP-W06', `tranche ${noCond.join(', ')} has no condition`, 'meta.tranches')
			);
		}
	}

	if (f.stop_line?.pct !== undefined && f.horizon) {
		const limit = SUGGESTED_STOP_PCT[f.horizon.term];
		if (f.stop_line.pct < limit) {
			warnings.push(
				warn(
					'BP-W07',
					`stop ${f.stop_line.pct}% is looser than the suggested ${limit}% for ${f.horizon.term}`,
					'meta.stop_line'
				)
			);
		}
	}

	if (!has(meta, 'market_view')) {
		warnings.push(warn('BP-W08', 'market_view is missing', 'meta.market_view'));
	} else if (f.market_view?.alignment === 'unchecked') {
		warnings.push(warn('BP-W08', 'market_view is unchecked', 'meta.market_view'));
	} else if (f.market_view?.alignment === 'conflict' && !f.market_view.note) {
		warnings.push(
			warn(
				'BP-W08',
				'market_view conflicts without an independent reason (note)',
				'meta.market_view'
			)
		);
	}
	return { fields: f, warnings };
}
