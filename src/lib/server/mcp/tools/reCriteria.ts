/**
 * R2 매수 기준 MCP 도구(scope realestate:write, house-signal 키). 저장 위치 = app_settings(key = re_criteria), DDL 없음.
 * - get_re_criteria: 저장된 기준(없으면 null + 기본값)과 저장 시각·주체를 읽는다. 읽기 전용.
 * - set_re_criteria: 화면에서 바꾼 기준을 봇이 채팅 요청대로 바꿀 때만. dry_run 필수, expected_updated_at 이 지금 저장 시각과
 *   다르면 CONFLICT(화면 저장과 경합 방지 — 먼저 get_re_criteria 로 다시 읽기), 쓰기 전 감사 기록. 같은 값은 쓰지 않는다(멱등).
 * 적용 시점: house-signal 이 다음 루틴 시작 때 get_re_criteria 를 읽어 반영한다(이 도구는 설정만 저장).
 */
import { z } from 'zod';
import {
	DEFAULT_CRITERIA,
	cloneCriteria,
	sameCriteria,
	summarizeCriteria,
	validateCriteria,
	type CriteriaIssue
} from '$lib/realestate/criteria';
import {
	checkReCriteriaExpectation,
	getReJeonseCriteria,
	getReCriteria,
	saveReCriteria,
	type RepoClient
} from '$lib/server/repo';
import { DEFAULT_JEONSE_CRITERIA, summarizeJeonseCriteria } from '$lib/realestate/jeonseCriteria';
import { McpToolError } from '../errors';
import { filterToolsByScopes } from '../scopes';
import type { McpRuleIssue } from '../types';
import { unwrapDb } from './db-error';
import {
	registerAuditedTool,
	type ToolHandlerInput,
	type ToolHandlerOutcome,
	type ToolRegistrationContext
} from './register';

export const RE_CRITERIA_TOOLS = new Set<string>(['get_re_criteria', 'set_re_criteria']);
export const RE_CRITERIA_APPLY_NOTE = '다음 루틴(평일 08시)부터 적용돼요';

const RULE = { schema: 'R-RE-01', conflict: 'R-RE-05' } as const;
const issue = (rule: string, message: string, field?: string): McpRuleIssue => ({
	rule,
	message,
	...(field ? { field } : {})
});
const fail = (code: 'VALIDATION' | 'CONFLICT', ...issues: McpRuleIssue[]): never => {
	throw new McpToolError(code, issues);
};
function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for realestate criteria tool');
	return repo;
}
const fromIssues = (list: CriteriaIssue[]): McpRuleIssue[] =>
	list.map((i) => issue(RULE.schema, i.message, i.field ? 'criteria.' + i.field : 'criteria'));
const zIssues = (err: z.ZodError): McpRuleIssue[] =>
	err.issues.slice(0, 20).map((i) => issue(RULE.schema, i.message, i.path.map(String).join('.')));

const emptyArgs = z.strictObject({
	/** re-deal-type: jeonse 면 전세 기준(re_jeonse_criteria)을 읽는다. 보내지 않으면 매수 기준(기존과 같음) */
	deal_type: z.enum(['sale', 'jeonse']).optional()
});
const isoTime = z
	.string()
	.refine((s) => /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s)), 'ISO datetime');
const setArgs = z.strictObject({
	criteria: z.record(z.string(), z.unknown()),
	expected_updated_at: isoTime.nullable(),
	dry_run: z.boolean()
});

export async function getReCriteriaHandler(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	const p = emptyArgs.safeParse(input.args);
	if (!p.success) fail('VALIDATION', ...zIssues(p.error));
	if (p.data!.deal_type === 'jeonse') {
		const j = unwrapDb(await getReJeonseCriteria(requireRepo(input.repo)));
		const v = j ?? DEFAULT_JEONSE_CRITERIA;
		return {
			data: {
				deal_type: 'jeonse',
				criteria: j,
				is_default: !j,
				defaults: DEFAULT_JEONSE_CRITERIA,
				summary: summarizeJeonseCriteria(v)
			}
		};
	}
	const row = unwrapDb(await getReCriteria(requireRepo(input.repo)));
	return {
		data: {
			criteria: row?.criteria ?? null,
			is_default: !row?.criteria,
			defaults: DEFAULT_CRITERIA,
			updated_at: row?.updatedAt ?? null,
			updated_by: row?.updatedBy ?? null,
			// 저장된 값이 깨져 있으면(손으로 고친 경우 등) 기본값으로 보이게 하고 알린다
			...(row && !row.criteria ? { unreadable: true } : {}),
			apply_note: RE_CRITERIA_APPLY_NOTE
		}
	};
}

export async function setReCriteriaHandler(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	const p = setArgs.safeParse(input.args);
	if (!p.success) fail('VALIDATION', ...zIssues(p.error));
	const { criteria: rawCriteria, expected_updated_at, dry_run } = p.data!;
	const v = validateCriteria(rawCriteria);
	if (!v.ok) return fail('VALIDATION', ...fromIssues(v.issues));
	const r = requireRepo(input.repo);
	const chk = await checkReCriteriaExpectation(r, expected_updated_at);
	if (chk.error) unwrapDb({ data: null, error: chk.error });
	if (chk.conflict)
		return fail(
			'CONFLICT',
			issue(
				RULE.conflict,
				chk.cur
					? 'criteria changed since you read it (current updated_at=' +
							chk.cur.updatedAt +
							'); call get_re_criteria again and resend with its updated_at — nothing was written'
					: 'no criteria is saved yet but expected_updated_at is not null; resend with null — nothing was written',
				'expected_updated_at'
			)
		);
	const cur = chk.cur;
	const summary = summarizeCriteria(v.value);
	if (cur?.criteria && sameCriteria(cur.criteria, v.value))
		return {
			data: {
				dry_run,
				changed: false,
				updated_at: cur.updatedAt,
				summary,
				apply_note: RE_CRITERIA_APPLY_NOTE
			}
		};
	if (dry_run)
		return {
			data: {
				dry_run: true,
				changed: true,
				creates: !cur,
				criteria: cloneCriteria(v.value),
				summary,
				apply_note: RE_CRITERIA_APPLY_NOTE
			}
		};
	const by = 'bot:' + input.ctx.botName.replace(/[^\p{L}\p{N}_.-]/gu, '').slice(0, 20);
	await input.auditIntent([
		issue(
			'R-RE-00',
			'pre-write intent: set re_criteria ' +
				(cur ? 'update' : 'create') +
				' by=' +
				by +
				' — ' +
				summary
		)
	]);
	const w = await saveReCriteria(r, {
		criteria: v.value,
		updatedBy: by,
		expectedUpdatedAt: expected_updated_at
	});
	if (w.status === 'error') return unwrapDb({ data: null as never, error: w.error });
	if (w.status === 'conflict')
		return fail(
			'CONFLICT',
			issue(
				RULE.conflict,
				'criteria changed while saving; call get_re_criteria again and resend',
				'expected_updated_at'
			)
		);
	return {
		data: {
			dry_run: false,
			changed: w.status === 'saved',
			updated_at: w.updatedAt,
			summary,
			apply_note: RE_CRITERIA_APPLY_NOTE
		},
		affectedIds: [{ table: 'app_settings', id: 're_criteria' }],
		auditRequired: true
	};
}

export function registerReCriteriaTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([...RE_CRITERIA_TOOLS], reg.ctx));
	if (allowed.has('get_re_criteria'))
		registerAuditedTool(reg, {
			name: 'get_re_criteria',
			title: 'Read the real-estate buy criteria (매수 기준)',
			description:
				'사용자가 부동산 화면에서 정한 매수 기준(최대 가격 만원·최소 세대수·최소 거래 건수·시도/시군구·제외 시군구·평형)을 읽는다. 저장된 적이 없으면 criteria=null, is_default=true 와 defaults 를 준다. updated_at·updated_by(web 또는 bot:이름)는 set_re_criteria 의 expected_updated_at 에 쓴다. ' +
				'루틴 시작 때 읽어 criteria.json 에 반영하고, 못 읽으면 파일 값을 그대로 쓴다. 읽기 전용, realestate:write 키만. deal_type=jeonse 면 전세 기준(기본: 서울, 전세 4억 이하, 세대수·평형 제한 없음)을 읽는다.',
			inputSchema: { deal_type: z.enum(['sale', 'jeonse']).optional() },
			strictInput: true,
			annotations: { readOnlyHint: true },
			handler: getReCriteriaHandler
		});
	if (allowed.has('set_re_criteria'))
		registerAuditedTool(reg, {
			name: 'set_re_criteria',
			title: 'Change the real-estate buy criteria (사용자가 채팅으로 요청했을 때만)',
			description:
				'매수 기준 전체를 바꾼다(일부만 보내지 않는다 — get_re_criteria 로 읽은 criteria 를 고쳐서 통째로). ' +
				'범위: max_price_man 1000~1000000(만원 정수), min_households 1~20000, min_trades_180d 0~50, regions 1곳 이상({sido: 시도 정식 이름(서울특별시·경기도·인천광역시…), sigungu: [] = 시도 전체}), exclude_sigungu, areas(켜진 평형 1개 이상, 0 < min_m2 < max_m2 < 400). ' +
				'범위 밖 값은 저장하지 않고 오류로 돌려준다(고쳐서 저장하지 않음). updated_by 는 서버가 정한다. ' +
				'expected_updated_at = get_re_criteria 가 준 updated_at(저장된 적 없으면 null) — 지금 저장 시각과 다르면 CONFLICT(화면에서 방금 바꿨을 수 있음, 아무것도 쓰지 않음). ' +
				'같은 값이면 쓰지 않고 changed=false. 쓰기 전 감사 기록. dry_run 필수(true 면 검사만). 적용은 다음 루틴부터.',
			inputSchema: {
				criteria: z.record(z.string(), z.unknown()),
				expected_updated_at: isoTime.nullable(),
				dry_run: z.boolean()
			},
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: setReCriteriaHandler
		});
}
