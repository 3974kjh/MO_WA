/**
 * t502 가계 자산·현금흐름 MCP 도구. 읽기 = scope household:read, 쓰기 = household:write.
 * - 소유자는 키에서만(R-PERM-03). 웹과 같은 입력 스키마($lib/server/household/schema)·같은 계산($lib/household/calc).
 * - 봇은 삭제·보관·복원을 못 한다(도구 없음 + DB 가드). 칸 비우기는 value=null.
 * - 쓰기 도구는 dry_run=true면 검사만 하고 쓰지 않는다. 쓰기 전 감사 기록(auditIntent)을 못 남기면 쓰지 않는다.
 * - 주식 평가금액은 기존 valuation을 읽기만 한다(보유 기록은 쓰지 않는다). 미래 예상은 가정 기반이며 응답에 표시한다.
 * - import:all은 열지 않는다(좁은 키).
 */
import { z } from 'zod';
import {
	getHouseholdSettings,
	insertHouseholdAccount,
	insertHouseholdFlow,
	listHouseholdRefs,
	loadDashboardValuation,
	loadHousehold,
	updateHouseholdAccount,
	updateHouseholdFlow,
	upsertHouseholdCells,
	upsertHouseholdSettings,
	type RepoClient
} from '$lib/server/repo';
import {
	accountInputSchema,
	accountInputShape,
	cellShape,
	cellsSchema,
	flowInputSchema,
	flowInputShape,
	mergeSettings,
	monthSchema,
	settingsPatchSchema,
	settingsPatchShape,
	zodIssues
} from '$lib/server/household/schema';
import { checkCellTargets, dedupeCells } from '$lib/server/web/householdActions';
import {
	cellMap,
	latestBalances,
	monthCash,
	project,
	totals,
	type MonthCash
} from '$lib/household/calc';
import {
	HH_MAX_ACCOUNTS,
	HH_MAX_CELLS,
	HH_MAX_FLOWS,
	addMonths,
	kstMonth,
	monthIndex,
	type HhSettings
} from '$lib/household/model';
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

export const HOUSEHOLD_READ_TOOLS = ['list_household', 'get_household_summary'] as const;
export const HOUSEHOLD_WRITE_TOOLS = [
	'upsert_household_account',
	'upsert_household_flow',
	'record_household_values',
	'update_household_settings'
] as const;
export const HOUSEHOLD_TOOLS = new Set<string>([...HOUSEHOLD_READ_TOOLS, ...HOUSEHOLD_WRITE_TOOLS]);
/** list_household 기간 상한(달) */
export const HH_LIST_MAX_MONTHS = 60;
export const householdClock = { now: () => Date.now() };

const R = {
	schema: 'R-HH-01',
	notFound: 'R-HH-02',
	limit: 'R-HH-03',
	range: 'R-HH-04',
	storage: 'R-HH-05',
	identity: 'R-PERM-03'
} as const;

const issue = (rule: string, message: string, field?: string): McpRuleIssue => ({
	rule,
	message,
	...(field ? { field } : {})
});

function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for household tool');
	return repo;
}
function invalid(err: z.ZodError, prefix = ''): never {
	throw new McpToolError(
		'VALIDATION',
		zodIssues(err, prefix).map((i) => issue(R.schema, i.message, i.field))
	);
}
function notReady(): never {
	throw new McpToolError('INTERNAL', [
		issue(R.storage, 'household storage is not enabled yet; nothing was read or written')
	]);
}
function guardIdentity(input: ToolHandlerInput) {
	if (input.ruleIds.includes(R.identity)) {
		throw new McpToolError('VALIDATION', [
			issue(
				R.identity,
				'identity fields are server-owned; the owner comes from the key',
				'owner_id'
			)
		]);
	}
}
async function refs(repo: RepoClient) {
	const r = await listHouseholdRefs(repo);
	if (r.missing) notReady();
	return unwrapDb({ data: r.data, error: r.error as Error | null })!;
}

const cashOut = (c: MonthCash) => ({
	month: c.month,
	income: c.income,
	fixed: c.fixed,
	variable: c.variable,
	saving: c.saving,
	left: c.left,
	entered_items: c.actual,
	planned_items: c.planned
});

// ── 읽기
const listShape = {
	from_month: monthSchema.optional(),
	to_month: monthSchema.optional(),
	include_archived: z.boolean().optional()
};
const listSchema = z.strictObject(listShape);

export async function listHouseholdHandler(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	const p = listSchema.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const now = kstMonth(householdClock.now());
	const to = p.data.to_month ?? addMonths(now, 12);
	const from = p.data.from_month ?? addMonths(now, -11);
	if (from > to || monthIndex(to) - monthIndex(from) + 1 > HH_LIST_MAX_MONTHS) {
		throw new McpToolError('VALIDATION', [
			issue(
				R.range,
				`from_month..to_month must be ascending and at most ${HH_LIST_MAX_MONTHS} months`,
				'from_month'
			)
		]);
	}
	const repo = requireRepo(input.repo);
	const res = await loadHousehold(repo, { balancesFrom: from, valuesFrom: from, to });
	if (res.missing) notReady();
	const d = unwrapDb({ data: res.data, error: res.error as Error | null })!;
	const arch = p.data.include_archived === true;
	return {
		data: {
			from_month: from,
			to_month: to,
			accounts: d.accounts.filter((a) => arch || !a.archived),
			flows: d.flows.filter((f) => arch || !f.archived),
			settings: d.settings,
			settings_saved: d.settingsSaved,
			balances: d.balances.map((c) => ({ account_id: c.id, month: c.month, balance: c.value })),
			flow_values: d.flowValues.map((c) => ({ flow_id: c.id, month: c.month, amount: c.value })),
			truncated: d.truncated,
			units: 'KRW integer; months are YYYY-MM; missing cell = not entered'
		}
	};
}

const summaryShape = {
	month: monthSchema.optional(),
	projection_years: z.number().int().min(1).max(40).optional()
};
const summarySchema = z.strictObject(summaryShape);

export async function householdSummaryHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	const p = summarySchema.safeParse(input.args);
	if (!p.success) invalid(p.error);
	const month = p.data.month ?? kstMonth(householdClock.now());
	const repo = requireRepo(input.repo);
	const [res, val] = await Promise.all([
		loadHousehold(repo, {
			balancesFrom: addMonths(month, -119),
			valuesFrom: addMonths(month, -1),
			to: addMonths(month, 1)
		}),
		loadDashboardValuation(repo)
	]);
	if (res.missing) notReady();
	const d = unwrapDb({ data: res.data, error: res.error as Error | null })!;
	const stockKrw = val.error ? null : (val.data?.totalKrw ?? null);
	const bal = cellMap(d.balances);
	const fv = cellMap(d.flowValues);
	const latest = latestBalances(d.accounts, bal, month);
	const t = totals(d.accounts, latest, stockKrw);
	const settings: HhSettings = {
		...d.settings,
		...(p.data.projection_years ? { projection_years: p.data.projection_years } : {})
	};
	const proj = project({
		accounts: d.accounts,
		flows: d.flows,
		latest,
		stockKrw,
		settings,
		start: month
	});
	return {
		data: {
			month,
			totals: {
				assets: t.assets,
				liabilities: t.liabilities,
				net: t.net,
				stock_krw: t.stock,
				stock_note: val.error ? 'stock valuation unavailable' : 'portfolio valuation (read-only)',
				by_kind: t.byKind,
				accounts_without_balance: t.missing,
				oldest_balance_month: t.oldest
			},
			this_month: {
				...cashOut(monthCash(d.flows, fv, month, 'mixed')),
				basis: 'entered values, else planned amounts'
			},
			next_month: {
				...cashOut(monthCash(d.flows, fv, addMonths(month, 1), 'plan')),
				basis: 'planned amounts'
			},
			projection: {
				basis: 'assumption-based estimate (planned amounts + settings); not actual data',
				settings,
				settings_saved: d.settingsSaved,
				years: proj.map((x) => ({
					year: x.year,
					month: x.month,
					assets: x.assets,
					liabilities: x.liabilities,
					net: x.net,
					real_net: x.realNet,
					income: x.income,
					spend: x.spend,
					saved: x.saved
				}))
			}
		}
	};
}

// ── 쓰기
const withId = { id: z.string().uuid().optional(), dry_run: z.boolean() };
const accountToolShape = { ...withId, ...accountInputShape };
const flowToolShape = { ...withId, ...flowInputShape };

async function writeAccount(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const { id, dry_run, ...rest } = input.args as { id?: unknown; dry_run?: unknown };
	const idP = z.strictObject(withId).safeParse({ id, dry_run });
	if (!idP.success) invalid(idP.error);
	const p = accountInputSchema.safeParse(rest);
	if (!p.success) invalid(p.error);
	const repo = requireRepo(input.repo);
	const r = await refs(repo);
	const target = idP.data.id;
	if (target && !r.accounts.has(target))
		throw new McpToolError('NOT_FOUND', [
			issue(R.notFound, 'no account with this id for this owner', 'id')
		]);
	if (!target && r.accounts.size >= HH_MAX_ACCOUNTS)
		throw new McpToolError('VALIDATION', [issue(R.limit, `at most ${HH_MAX_ACCOUNTS} accounts`)]);
	const status = target ? 'updated' : 'created';
	if (idP.data.dry_run) return { data: { dry_run: true, status, account: p.data } };
	await input.auditIntent([
		issue('R-HH-00', `pre-write intent: account ${status} ${target ?? '(new)'}`)
	]);
	const w = target
		? await updateHouseholdAccount(repo, target, p.data)
		: await insertHouseholdAccount(repo, p.data);
	const row = unwrapDb({ data: w.data, error: w.error as Error | null });
	if (!row)
		throw new McpToolError('NOT_FOUND', [issue(R.notFound, 'account was not written', 'id')]);
	return {
		data: { dry_run: false, status, id: row.id },
		affectedIds: [{ table: 'hh_accounts', id: row.id }],
		auditRequired: true
	};
}

async function writeFlow(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const { id, dry_run, ...rest } = input.args as { id?: unknown; dry_run?: unknown };
	const idP = z.strictObject(withId).safeParse({ id, dry_run });
	if (!idP.success) invalid(idP.error);
	const p = flowInputSchema.safeParse(rest);
	if (!p.success) invalid(p.error);
	const repo = requireRepo(input.repo);
	const r = await refs(repo);
	const target = idP.data.id;
	if (target && !r.flows.has(target))
		throw new McpToolError('NOT_FOUND', [
			issue(R.notFound, 'no cash-flow item with this id for this owner', 'id')
		]);
	if (!target && r.flows.size >= HH_MAX_FLOWS)
		throw new McpToolError('VALIDATION', [
			issue(R.limit, `at most ${HH_MAX_FLOWS} cash-flow items`)
		]);
	const acc = p.data.account_id;
	if (acc != null) {
		const a = r.accounts.get(acc);
		if (!a || a.archived)
			throw new McpToolError('NOT_FOUND', [
				issue(R.notFound, 'account_id must be an active account of this owner', 'account_id')
			]);
	}
	const status = target ? 'updated' : 'created';
	if (idP.data.dry_run) return { data: { dry_run: true, status, flow: p.data } };
	await input.auditIntent([
		issue('R-HH-00', `pre-write intent: flow ${status} ${target ?? '(new)'}`)
	]);
	const w = target
		? await updateHouseholdFlow(repo, target, p.data)
		: await insertHouseholdFlow(repo, p.data);
	const row = unwrapDb({ data: w.data, error: w.error as Error | null });
	if (!row) throw new McpToolError('NOT_FOUND', [issue(R.notFound, 'flow was not written', 'id')]);
	return {
		data: { dry_run: false, status, id: row.id },
		affectedIds: [{ table: 'hh_flows', id: row.id }],
		auditRequired: true
	};
}

const valuesShape = {
	cells: z.array(z.strictObject(cellShape)).min(1).max(HH_MAX_CELLS),
	dry_run: z.boolean()
};

async function writeValues(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const p = z.strictObject({ cells: cellsSchema, dry_run: z.boolean() }).safeParse(input.args);
	if (!p.success) invalid(p.error);
	const cells = dedupeCells(p.data.cells);
	const repo = requireRepo(input.repo);
	const r = await refs(repo);
	const bad = checkCellTargets(cells, r);
	if (bad.length)
		throw new McpToolError(
			'NOT_FOUND',
			bad.map((b) => issue(R.notFound, b.message, b.field))
		);
	const balance = cells.filter((c) => c.kind === 'balance');
	const flow = cells.filter((c) => c.kind === 'flow');
	const summary = {
		balance_cells: balance.length,
		flow_cells: flow.length,
		cleared: cells.filter((c) => c.value == null).length
	};
	if (p.data.dry_run) return { data: { dry_run: true, ...summary } };
	await input.auditIntent([
		issue('R-HH-00', `pre-write intent: cells balance=${balance.length} flow=${flow.length}`)
	]);
	const strip = (c: (typeof cells)[number]) => ({
		id: c.id,
		month: c.month,
		value: c.value,
		note: c.note
	});
	const a = await upsertHouseholdCells(repo, 'balance', balance.map(strip));
	unwrapDb({ data: null, error: a.error as Error | null });
	const b = await upsertHouseholdCells(repo, 'flow', flow.map(strip));
	unwrapDb({ data: null, error: b.error as Error | null });
	const ids = [
		...new Set(
			cells.map((c) => `${c.kind === 'balance' ? 'hh_balances' : 'hh_flow_values'}|${c.id}`)
		)
	]
		.slice(0, 50)
		.map((k) => {
			const [table, id] = k.split('|');
			return { table, id };
		});
	return { data: { dry_run: false, ...summary }, affectedIds: ids, auditRequired: true };
}

const settingsToolShape = { ...settingsPatchShape, dry_run: z.boolean() };

async function writeSettings(input: ToolHandlerInput): Promise<ToolHandlerOutcome> {
	guardIdentity(input);
	const { dry_run, ...rest } = input.args as { dry_run?: unknown };
	if (typeof dry_run !== 'boolean')
		throw new McpToolError('VALIDATION', [
			issue(R.schema, 'dry_run is required (boolean)', 'dry_run')
		]);
	const p = settingsPatchSchema.safeParse(rest);
	if (!p.success) invalid(p.error);
	const repo = requireRepo(input.repo);
	const cur = await getHouseholdSettings(repo);
	if (cur.missing) notReady();
	const prev = unwrapDb({ data: cur.data, error: cur.error as Error | null });
	const next = mergeSettings(prev, p.data);
	if (dry_run) return { data: { dry_run: true, settings: next } };
	await input.auditIntent([
		issue('R-HH-00', `pre-write intent: settings keys=${Object.keys(p.data).join(',')}`)
	]);
	const w = await upsertHouseholdSettings(repo, next);
	unwrapDb({ data: null, error: w.error as Error | null });
	return {
		data: { dry_run: false, settings: next },
		affectedIds: [{ table: 'hh_settings', id: 'owner' }],
		auditRequired: true
	};
}

const COMMON =
	'금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. ';

export function registerHouseholdTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([...HOUSEHOLD_TOOLS], reg.ctx));
	if (allowed.has('list_household'))
		registerAuditedTool(reg, {
			name: 'list_household',
			title: 'List household accounts, cash-flow items and monthly values',
			description:
				'가계 자산·부채 계좌, 수입·고정지출·변동지출·저축 항목, 가정값, 기간 안의 월별 칸(잔액·실제 금액)을 읽는다. ' +
				`기본 기간 = 지난 11달~앞으로 12달, 최대 ${HH_LIST_MAX_MONTHS}달. 칸이 없으면 입력하지 않은 것(0이 아님). ` +
				COMMON,
			inputSchema: listShape,
			strictInput: true,
			annotations: { readOnlyHint: true },
			handler: listHouseholdHandler
		});
	if (allowed.has('get_household_summary'))
		registerAuditedTool(reg, {
			name: 'get_household_summary',
			title: 'Household totals, this/next month cash flow and projection',
			description:
				'총자산·부채·순자산(최근 입력 잔액 + 포트폴리오 주식 평가금액), 이번 달(입력값 우선·없으면 예정)·다음 달(예정) 수입·지출·저축·남는 돈, ' +
				'미래 예상(해마다, 가정 기반 — 실제 값이 아님). projection_years로 기간만 바꿔 볼 수 있다(저장 안 함). ' +
				COMMON,
			inputSchema: summaryShape,
			strictInput: true,
			annotations: { readOnlyHint: true },
			handler: householdSummaryHandler
		});
	if (allowed.has('upsert_household_account'))
		registerAuditedTool(reg, {
			name: 'upsert_household_account',
			title: 'Create or replace a household asset/liability account',
			description:
				'자산·부채 계좌 1개. id 없으면 새로 만들고, id가 있으면 그 계좌의 칸을 이 값으로 바꾼다(빠진 선택 칸은 비운다). ' +
				'kind: deposit 예금·savings 적금·insurance 보험(해지환급금)·pension 연금·cash 현금·real_estate 부동산·other 기타·loan 대출(부채). ' +
				`dry_run 필수. 계좌는 ${HH_MAX_ACCOUNTS}개까지. ` +
				COMMON,
			inputSchema: accountToolShape,
			strictInput: true,
			annotations: { idempotentHint: false, destructiveHint: false },
			handler: writeAccount
		});
	if (allowed.has('upsert_household_flow'))
		registerAuditedTool(reg, {
			name: 'upsert_household_flow',
			title: 'Create or replace a household cash-flow item',
			description:
				'수입·지출·저축 항목 1개(예정 금액·주기·기간). direction: income 수입·fixed 고정지출·variable 변동지출·saving 저축·투자. ' +
				'cycle: monthly 매달·yearly 매년(start_month의 달)·once 한 번(start_month). account_id(선택): 저축은 넣는 계좌, 고정지출은 갚는 대출. ' +
				`id가 있으면 바꾸기(빠진 선택 칸은 기본값). dry_run 필수. 항목은 ${HH_MAX_FLOWS}개까지. ` +
				COMMON,
			inputSchema: flowToolShape,
			strictInput: true,
			annotations: { idempotentHint: false, destructiveHint: false },
			handler: writeFlow
		});
	if (allowed.has('record_household_values'))
		registerAuditedTool(reg, {
			name: 'record_household_values',
			title: 'Record monthly household values (sheet cells)',
			description:
				'월별 칸 여러 개를 저장(있으면 덮어씀). kind=balance: 계좌 id의 그 달 말 잔액, kind=flow: 항목 id의 그 달 실제 금액. ' +
				`value=null이면 칸 비우기. 한 번에 ${HH_MAX_CELLS}칸까지, 같은 칸이 여러 번이면 마지막 값. dry_run 필수. 확실한 값만 보낸다(추정 금지). ` +
				COMMON,
			inputSchema: valuesShape,
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: writeValues
		});
	if (allowed.has('update_household_settings'))
		registerAuditedTool(reg, {
			name: 'update_household_settings',
			title: 'Update household projection assumptions',
			description:
				'미래 예상 가정값(연 %) 중 보낸 칸만 바꾼다: income_growth_pct 소득 인상률, inflation_pct 물가, invest_return_pct 주식 수익률, ' +
				'종류별 이율(deposit/savings/insurance/pension/cash/real_estate/other/loan _rate_pct), surplus_save_pct 남는 돈 모으는 비율, ' +
				'projection_years 기간(1~40), include_stocks. dry_run 필수. ' +
				COMMON,
			inputSchema: settingsToolShape,
			strictInput: true,
			annotations: { idempotentHint: true, destructiveHint: false },
			handler: writeSettings
		});
}
