/**
 * G5 계획 저장: 서버 모양 검증(zod, D11). 화면이 보낸 초안과 DB에서 읽은 행을 둘 다 여기서 거른다.
 * 의미 검사(핵심 칸·범위·규칙)는 공용 checkPlanDraft가 한다.
 */
import { z } from 'zod';
import { EMPTY_FORM } from '$lib/goal/form';
import { MAX_TIERS } from '$lib/goal/rules';
import { validateProtectionConfig } from '$lib/goal/glidePath';
import { PLAN_MAX_INSTRUMENTS, type PlanDraft } from '$lib/goal/savedPlan';
import { FACTOR_IDS, WEIGHT_MAX_PP, WEIGHT_MIN_PP } from '$lib/goal/weights';

const cellStr = z.string().max(40);
const formShape: Record<string, z.ZodType> = {};
for (const [k, v] of Object.entries(EMPTY_FORM)) {
	if (typeof v === 'string') formShape[k] = cellStr;
}
formShape.targetKind = z.enum(['amount', 'annualReturn', 'totalReturn']);
formShape.targetReal = z.boolean();
formShape.assetClass = z.enum(['overseas_stock', 'domestic_stock']);
formShape.dividendOrigin = z.enum(['', 'us', 'other']);
formShape.holdingId = z.string().max(64);

export const formSchema = z.object(formShape).strict();

export const rulesSchema = z
	.object({
		refPrice: cellStr,
		tiers: z.array(z.object({ drop: cellStr, extra: cellStr }).strict()).max(MAX_TIERS),
		extraCap: cellStr,
		bufferTarget: cellStr,
		buffer: cellStr,
		maxWeight: cellStr,
		maxAi: cellStr
	})
	.strict();

export const instrumentSchema = z
	.object({
		holdingId: z.string().min(1).max(64),
		name: z.string().min(1).max(80),
		ticker: z.string().max(20).nullable(),
		currency: z.enum(['KRW', 'USD']),
		aiExposed: z.boolean()
	})
	.strict();

const factorOverrideSchema = z
	.object({
		retPp: z.number().finite().min(WEIGHT_MIN_PP).max(WEIGHT_MAX_PP).optional(),
		volPp: z.number().finite().min(WEIGHT_MIN_PP).max(WEIGHT_MAX_PP).optional()
	})
	.strict();

export const weightsSchema = z
	.object({
		valuationMode: z.enum(['off', 'conservative', 'custom']),
		overrides: z.partialRecord(z.enum(FACTOR_IDS), factorOverrideSchema)
	})
	.strict();

export const protectionSchema = z
	.object({
		glide: z
			.object({
				mode: z.enum(['off', 'linear', 'step']),
				startStockPct: z.number().finite().min(0).max(100).nullable(),
				endStockPct: z.number().finite().min(0).max(100).nullable(),
				safeAnnualRatePct: z.number().finite().min(-5).max(15).nullable(),
				steps: z.number().int().min(2).max(10).optional()
			})
			.strict(),
		earlyProfit: z
			.object({
				enabled: z.boolean(),
				triggerPct: z.number().finite().min(50).max(200).nullable(),
				shiftPct: z.number().finite().min(1).max(100).nullable()
			})
			.strict()
	})
	.strict()
	.superRefine((val, ctx) => {
		const msg = validateProtectionConfig(val);
		if (msg) ctx.addIssue({ code: 'custom', message: msg });
	});

export const draftSchema = z
	.object({
		title: z.string().max(80),
		form: formSchema,
		rules: rulesSchema,
		instruments: z.array(instrumentSchema).max(PLAN_MAX_INSTRUMENTS),
		weights: weightsSchema.optional(),
		protection: protectionSchema.optional()
	})
	.strict();

/** 저장 당시 KPI 글자 요약(화면에 보인 그대로). 숫자를 서버가 다시 만들지 않는다 */
export const lastResultSchema = z
	.partialRecord(z.enum(['required', 'probability', 'worst', 'asOf']), z.string().max(80))
	.refine((o) => Object.keys(o).length <= 4);

export function parseDraft(x: unknown): PlanDraft | null {
	const r = draftSchema.safeParse(x);
	return r.success ? (r.data as unknown as PlanDraft) : null;
}

/** DB instruments 한 항목(읽을 때 칸별로 거른다) */
export const instrumentDbSchema = z.object({
	holding_id: z.string().min(1).max(64),
	name: z.string().min(1).max(80),
	ticker: z.string().max(20).nullable(),
	currency: z.enum(['KRW', 'USD']),
	ai_exposed: z.boolean()
});
