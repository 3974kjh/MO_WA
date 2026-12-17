/**
 * 점수 근거 쓰기 검증(zod, 서버 전용). 계약 = /workspace/mo_wa/plans/re-rationale/PLAN.md §4.
 * scores: 9키 정확히·0–100. rationale: v1, JSON.stringify(UTF-8) ≤ 20,000바이트, 모르는 키 거절.
 * 항목 사이 일치(rationale 이면 scores 필수, items.score = scores, rationale.as_of = 호출 as_of)는 crossCheckRationale 이 본다.
 * 글 전부 NUL(\u0000) 거절(jsonb 거부 → 묶음 부분 쓰기 방지), 한 항목 안 링크 URL 중복 거절(화면 each key).
 */
import { z } from 'zod';
import {
	RATIONALE_KINDS,
	RATIONALE_LIMITS as L,
	RATIONALE_MAX_BYTES,
	RATIONALE_SLUG,
	SCORE_KEYS,
	type ScoreKey
} from '$lib/realestate/rationale';
import type { McpRuleIssue } from '../types';

const ymd = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
	.refine((s) => {
		const t = Date.parse(s + 'T00:00:00Z');
		return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
	}, 'not a real date');
const score100 = z.number().min(0).max(100);
const delta100 = z.number().min(-100).max(100);
/** NUL(\u0000)은 Postgres jsonb 가 거부한다 — 검증(dry_run 포함)에서 미리 거절해 묶음 부분 쓰기를 막는다 */
const NUL = '\u0000';
const noNul = (v: string) => !v.includes(NUL);
const text = (max: number) =>
	z.string().trim().min(1).max(max).refine(noNul, 'NUL (\\u0000) not allowed');
/** 링크 중복 비교용(URL 정규화, 실패하면 원문) */
export function linkUrlKey(u: string): string {
	try {
		return new URL(u.trim()).href;
	} catch {
		return u.trim();
	}
}

const keyShape = <T extends z.ZodType>(t: T) =>
	z.strictObject({
		transit: t,
		job: t,
		infra: t,
		school: t,
		dev: t,
		complex: t,
		price: t,
		opinion: t,
		liq: t
	});

export const scoresSchema = keyShape(score100);

const link = z.strictObject({
	label: text(L.linkLabel),
	url: z
		.string()
		.trim()
		.max(L.linkUrl)
		.refine((v) => /^https:\/\//i.test(v), 'https link only')
		.refine(noNul, 'NUL (\\u0000) not allowed')
});
const item = z.strictObject({
	key: z.enum(SCORE_KEYS),
	score: score100,
	weight: z.number().int().min(0).max(100),
	kind: z.enum(RATIONALE_KINDS),
	value: text(L.value).optional(),
	method: text(L.method).optional(),
	text: text(L.text).optional(),
	links: z.array(link).max(L.links).optional(),
	delta: delta100.nullable().optional()
});

export const rationaleSchema = z
	.strictObject({
		v: z.literal(1),
		as_of: ymd,
		weights: keyShape(z.number().int().min(0).max(100)),
		total: z.strictObject({
			score: score100,
			delta: delta100.nullable().optional(),
			rank: z.number().int().min(1).max(500).nullable().optional(),
			stars: z
				.number()
				.min(1)
				.max(5)
				.refine((v) => Number.isInteger(v * 2), 'stars must be a multiple of 0.5')
				.nullable()
				.optional()
		}),
		items: z.array(item).length(SCORE_KEYS.length),
		flow: z.array(text(L.flowText)).max(L.flow).optional(),
		report: z
			.strictObject({
				date: ymd,
				slug: z.literal(RATIONALE_SLUG),
				anchor: text(L.anchor).optional()
			})
			.optional(),
		prev_as_of: ymd.nullable().optional(),
		notes: z.array(text(L.noteText)).max(L.notes).optional()
	})
	.superRefine((v, ctx) => {
		const sum = SCORE_KEYS.reduce((s, k) => s + v.weights[k], 0);
		if (sum !== 100)
			ctx.addIssue({ code: 'custom', message: 'weights must sum to 100', path: ['weights'] });
		const seen = new Set<string>();
		v.items.forEach((it, i) => {
			if (seen.has(it.key))
				ctx.addIssue({ code: 'custom', message: 'duplicate item key', path: ['items', i, 'key'] });
			seen.add(it.key);
			const urls = new Set<string>();
			(it.links ?? []).forEach((l, j) => {
				const k = linkUrlKey(l.url);
				if (urls.has(k))
					ctx.addIssue({
						code: 'custom',
						message: 'duplicate link url in items.' + i + '.links',
						path: ['items', i, 'links', j, 'url']
					});
				urls.add(k);
			});
			if (it.weight !== v.weights[it.key])
				ctx.addIssue({
					code: 'custom',
					message: 'item weight must equal weights.' + it.key,
					path: ['items', i, 'weight']
				});
		});
		const bytes = new TextEncoder().encode(JSON.stringify(v)).length;
		if (bytes > RATIONALE_MAX_BYTES)
			ctx.addIssue({
				code: 'custom',
				message: 'rationale max ' + RATIONALE_MAX_BYTES + ' bytes (got ' + bytes + ')',
				path: []
			});
	});

export type RationaleInput = z.infer<typeof rationaleSchema>;
export type ScoresInput = z.infer<typeof scoresSchema>;

/** 점수 비교 허용 오차(부동소수 표기 차이만 봐줌) */
const EPS = 0.01;
/** 총점 검산 경고 기준(거절하지 않음) */
export const TOTAL_WARN_DIFF = 0.5;

/**
 * 항목 사이 일치 검사. 어긋나면 거절(VALIDATION) 사유를, 총점 검산 차이는 warnings 로 돌려준다.
 * idx = 호출 안 items 위치(오류 필드 경로용).
 */
export function crossCheckRationale(
	rule: string,
	idx: number,
	asOf: string,
	it: { scores?: ScoresInput; rationale?: RationaleInput; total_score?: number | null }
): { issues: McpRuleIssue[]; warnings: string[] } {
	const issues: McpRuleIssue[] = [];
	const warnings: string[] = [];
	const r = it.rationale;
	if (!r) return { issues, warnings };
	const f = (s: string) => 'items.' + idx + '.' + s;
	if (r.as_of !== asOf)
		issues.push({
			rule,
			message: 'rationale.as_of must equal the call as_of (' + asOf + ')',
			field: f('rationale.as_of')
		});
	if (!it.scores) {
		issues.push({
			rule,
			message:
				'rationale requires scores in the same item (item scores are checked against scores, so the stored scores and rationale stay consistent)',
			field: f('scores')
		});
	} else {
		r.items.forEach((x, i) => {
			if (Math.abs(x.score - it.scores![x.key as ScoreKey]) > EPS)
				issues.push({
					rule,
					message: 'rationale item score must equal scores.' + x.key,
					field: f('rationale.items.' + i + '.score')
				});
		});
	}
	if (it.total_score != null) {
		const sum = r.items.reduce((s, x) => s + (x.weight * x.score) / 100, 0);
		if (Math.abs(sum - it.total_score) > TOTAL_WARN_DIFF)
			warnings.push(
				f('total_score') +
					': differs from the weighted sum of items (' +
					it.total_score +
					' vs ' +
					Math.round(sum * 10) / 10 +
					'); stored as sent'
			);
	}
	return { issues, warnings };
}
