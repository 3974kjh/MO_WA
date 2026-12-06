/**
 * t502 가계 입력 검사(서버 전용 — 웹 액션과 MCP가 같은 스키마를 쓴다). DB CHECK와 같은 범위.
 * 평문만(제어 문자·태그꼴 '<x' 거부). 금액은 원 정수 0 이상.
 */
import { z } from 'zod';
import {
	ACCOUNT_KINDS,
	CYCLES,
	FLOW_DIRS,
	HH_CATEGORY_MAX,
	HH_DEFAULT_SETTINGS,
	HH_MAX_AMOUNT,
	HH_MAX_CELLS,
	HH_MEMO_MAX,
	HH_NAME_MAX,
	HH_NOTE_MAX,
	SETTING_FIELDS,
	isMonth,
	type HhSettings
} from '$lib/household/model';

// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MARKUP = /<[a-zA-Z!/?]/;

/** 변환 없는 검사(MCP JSON Schema로 표현 가능해야 한다). 앞뒤 공백 정리는 normText로 객체 단계에서. */
const plain = (max: number, min = 1) =>
	z
		.string()
		.refine((s) => [...s.trim()].length >= min && [...s.trim()].length <= max, {
			message: `${min}~${max}자로 써 주세요`
		})
		.refine((s) => !CTRL.test(s) && !MARKUP.test(s), { message: '평문만 쓸 수 있어요' });

const optText = (max: number) =>
	z
		.union([z.string(), z.null()])
		.optional()
		.refine((s) => s == null || [...s.trim()].length <= max, {
			message: `${max}자까지 쓸 수 있어요`
		})
		.refine((s) => s == null || (!CTRL.test(s) && !MARKUP.test(s)), {
			message: '평문만 쓸 수 있어요'
		});

const opt = (s: string | null | undefined) => (s == null ? null : s.trim() || null);

export const monthSchema = z.string().refine(isMonth, { message: 'YYYY-MM 형식(1990-01~2100-12)' });
const amount = z.number().int().min(0).max(HH_MAX_AMOUNT);
const uuid = z
	.string()
	.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, {
		message: 'uuid'
	});
const rate = z
	.number()
	.min(-50)
	.max(100)
	.refine(
		(v) => Math.round(v * 1000) === v * 1000 || Math.abs(Math.round(v * 1000) - v * 1000) < 1e-6,
		{
			message: '소수 셋째 자리까지'
		}
	);

export const accountInputShape = {
	kind: z.enum(ACCOUNT_KINDS),
	name: plain(HH_NAME_MAX),
	institution: optText(HH_NAME_MAX),
	annual_rate_pct: z.union([rate, z.null()]).optional().default(null),
	maturity_month: z.union([monthSchema, z.null()]).optional().default(null),
	memo: optText(HH_MEMO_MAX),
	sort_order: z.number().int().min(0).max(9999).optional().default(0)
};
export const accountInputSchema = z.strictObject(accountInputShape).transform((a) => ({
	...a,
	name: a.name.trim(),
	institution: opt(a.institution),
	memo: opt(a.memo)
}));
export type AccountInput = z.infer<typeof accountInputSchema>;

export const flowInputShape = {
	direction: z.enum(FLOW_DIRS),
	category: plain(HH_CATEGORY_MAX),
	name: plain(HH_NAME_MAX),
	amount,
	cycle: z.enum(CYCLES).optional().default('monthly'),
	start_month: monthSchema,
	end_month: z.union([monthSchema, z.null()]).optional().default(null),
	account_id: z.union([uuid, z.null()]).optional().default(null),
	grows: z.boolean().optional().default(true),
	memo: optText(HH_MEMO_MAX),
	sort_order: z.number().int().min(0).max(9999).optional().default(0)
};
export const flowInputSchema = z
	.strictObject(flowInputShape)
	.transform((f) => ({
		...f,
		category: f.category.trim(),
		name: f.name.trim(),
		memo: opt(f.memo)
	}))
	.refine((f) => f.end_month == null || f.end_month >= f.start_month, {
		message: '끝 달은 시작 달과 같거나 뒤여야 해요',
		path: ['end_month']
	});
export type FlowInput = z.infer<typeof flowInputSchema>;

export const cellShape = {
	kind: z.enum(['balance', 'flow']),
	id: uuid,
	month: monthSchema,
	value: z.union([amount, z.null()]),
	note: optText(HH_NOTE_MAX)
};
export const cellSchema = z.strictObject(cellShape).transform((c) => ({ ...c, note: opt(c.note) }));
export const cellsSchema = z.array(cellSchema).min(1).max(HH_MAX_CELLS);
export type CellInput = z.infer<typeof cellSchema>;

const settingShape = Object.fromEntries(
	SETTING_FIELDS.map(([k, , lo, hi]) => [
		k,
		k === 'projection_years'
			? z.number().int().min(lo).max(hi).optional()
			: z
					.number()
					.min(lo)
					.max(hi)
					.refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, {
						message: '소수 둘째 자리까지'
					})
					.optional()
	])
) as Record<Exclude<keyof HhSettings, 'include_stocks'>, z.ZodOptional<z.ZodNumber>>;
export const settingsPatchShape = { ...settingShape, include_stocks: z.boolean().optional() };
export const settingsPatchSchema = z.strictObject(settingsPatchShape);

/** 저장된 값(또는 기본값) 위에 바뀐 칸만 덮는다 */
export function mergeSettings(cur: HhSettings | null, patch: Partial<HhSettings>): HhSettings {
	const out: HhSettings = { ...HH_DEFAULT_SETTINGS, ...(cur ?? {}) };
	for (const [k, v] of Object.entries(patch))
		if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
	return out;
}

export type HhIssue = { field: string; message: string };
export function zodIssues(err: z.ZodError, prefix = ''): HhIssue[] {
	return err.issues.slice(0, 20).map((i) => ({
		field: (prefix + i.path.join('.')).slice(0, 80) || '(root)',
		message: i.message.slice(0, 160)
	}));
}
