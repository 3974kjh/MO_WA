/**
 * t502 가계 자산·현금흐름 저장소(hh_* 표). 웹은 사용자 세션(RLS), MCP는 봇 경로(service_role + 가드 트리거).
 * - owner_id는 fromRepo가 강제한다. 삭제 함수 없음(보관 archived_at · 칸 비우기 = 값 null).
 * - 표가 아직 없으면(마이그레이션 전) missing=true — 화면은 '준비 중'을 그리고 쓰기는 하지 않는다.
 * - 보유 기록(positions 등)은 이 파일에서 읽지도 쓰지도 않는다.
 */
import {
	dateToMonth,
	monthToDate,
	type AccountKind,
	type FlowCycle,
	type FlowDir,
	type HhAccount,
	type HhCell,
	type HhFlow,
	type HhSettings,
	type Month
} from '$lib/household/model';
import { HH_DEFAULT_SETTINGS } from '$lib/household/model';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { isMissingRelationError } from './stockProfiles.repo';

type DbErr = { message?: string; code?: string } | null;
type Res<T> = { data: T; error: DbErr; missing?: boolean };

const ACCOUNT_COLS =
	'id, kind, name, institution, annual_rate_pct, maturity_month, memo, sort_order, archived_at';
const FLOW_COLS =
	'id, direction, category, name, amount, cycle, start_month, end_month, account_id, grows, memo, sort_order, archived_at';
const SETTING_COLS =
	'income_growth_pct, inflation_pct, invest_return_pct, deposit_rate_pct, savings_rate_pct, insurance_rate_pct, pension_rate_pct, cash_rate_pct, real_estate_rate_pct, other_rate_pct, loan_rate_pct, surplus_save_pct, projection_years, include_stocks';

/** 읽기 상한(행) — 화면·MCP 응답 크기와 CPU를 묶는다 */
export const HH_READ_LIMIT = 6000;

const num = (v: unknown): number | null => {
	if (v == null || v === '') return null;
	const n = typeof v === 'number' ? v : Number(v);
	return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function toAccount(r: Record<string, unknown>): HhAccount {
	return {
		id: String(r.id),
		kind: r.kind as AccountKind,
		name: String(r.name ?? ''),
		institution: str(r.institution),
		annual_rate_pct: num(r.annual_rate_pct),
		maturity_month: dateToMonth(r.maturity_month),
		memo: str(r.memo),
		sort_order: num(r.sort_order) ?? 0,
		archived: r.archived_at != null
	};
}

export function toFlow(r: Record<string, unknown>): HhFlow {
	return {
		id: String(r.id),
		direction: r.direction as FlowDir,
		category: String(r.category ?? ''),
		name: String(r.name ?? ''),
		amount: num(r.amount) ?? 0,
		cycle: (r.cycle as FlowCycle) ?? 'monthly',
		start_month: dateToMonth(r.start_month) ?? '1990-01',
		end_month: dateToMonth(r.end_month),
		account_id: str(r.account_id),
		grows: r.grows !== false,
		memo: str(r.memo),
		sort_order: num(r.sort_order) ?? 0,
		archived: r.archived_at != null
	};
}

export function toSettings(r: Record<string, unknown> | null): HhSettings {
	const out: HhSettings = { ...HH_DEFAULT_SETTINGS };
	if (!r) return out;
	for (const k of Object.keys(out) as Array<keyof HhSettings>) {
		if (k === 'include_stocks') out.include_stocks = r.include_stocks !== false;
		else {
			const n = num(r[k]);
			if (n != null) out[k] = n;
		}
	}
	return out;
}

function toCells(rows: unknown[], idCol: string, valCol: string): HhCell[] {
	const out: HhCell[] = [];
	for (const raw of rows) {
		const r = raw as Record<string, unknown>;
		const month = dateToMonth(r.month);
		const value = num(r[valCol]);
		if (month && value != null) out.push({ id: String(r[idCol]), month, value });
	}
	return out;
}

export interface HouseholdData {
	accounts: HhAccount[];
	flows: HhFlow[];
	settings: HhSettings;
	/** 저장된 가정값 행이 있는지(없으면 기본 가정) */
	settingsSaved: boolean;
	balances: HhCell[];
	flowValues: HhCell[];
	/** 읽기 상한에 걸려 잘렸는지 */
	truncated: boolean;
}

const sortItems = <T extends { sort_order: number; name: string }>(a: T, b: T) =>
	a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'ko');

/** 한 번에 읽기: 계좌·항목 전부 + 가정값 + 기간 안의 칸(값 있는 것만). */
export async function loadHousehold(
	repo: RepoClient,
	range: { balancesFrom: Month; valuesFrom: Month; to: Month }
): Promise<Res<HouseholdData | null>> {
	const ownerId = requireOwnerId(repo);
	const [acc, fl, st, bal, fv] = await Promise.all([
		withOwnerFilter(fromRepo(repo, 'hh_accounts').select(ACCOUNT_COLS).limit(500), ownerId),
		withOwnerFilter(fromRepo(repo, 'hh_flows').select(FLOW_COLS).limit(1000), ownerId),
		withOwnerFilter(fromRepo(repo, 'hh_settings').select(SETTING_COLS), ownerId).maybeSingle(),
		withOwnerFilter(
			fromRepo(repo, 'hh_balances')
				.select('account_id, month, balance')
				.gte('month', monthToDate(range.balancesFrom))
				.lte('month', monthToDate(range.to))
				.not('balance', 'is', null)
				.order('month', { ascending: false })
				.limit(HH_READ_LIMIT),
			ownerId
		),
		withOwnerFilter(
			fromRepo(repo, 'hh_flow_values')
				.select('flow_id, month, amount')
				.gte('month', monthToDate(range.valuesFrom))
				.lte('month', monthToDate(range.to))
				.not('amount', 'is', null)
				.order('month', { ascending: false })
				.limit(HH_READ_LIMIT),
			ownerId
		)
	]);
	const firstErr =
		[acc, fl, st, bal, fv].map((r) => r.error as DbErr).find((e) => e != null) ?? null;
	if (firstErr) {
		const missing = [acc, fl, st, bal, fv].some((r) => isMissingRelationError(r.error));
		return { data: null, error: missing ? null : firstErr, missing };
	}
	const balRows = (bal.data ?? []) as unknown[];
	const fvRows = (fv.data ?? []) as unknown[];
	return {
		data: {
			accounts: ((acc.data ?? []) as Record<string, unknown>[]).map(toAccount).sort(sortItems),
			flows: ((fl.data ?? []) as Record<string, unknown>[]).map(toFlow).sort(sortItems),
			settings: toSettings((st.data as Record<string, unknown> | null) ?? null),
			settingsSaved: st.data != null,
			balances: toCells(balRows, 'account_id', 'balance'),
			flowValues: toCells(fvRows, 'flow_id', 'amount'),
			truncated: balRows.length >= HH_READ_LIMIT || fvRows.length >= HH_READ_LIMIT
		},
		error: null
	};
}

/** 쓰기 전 확인용: 내 계좌·항목 id와 보관 여부(가벼운 열만) */
export async function listHouseholdRefs(repo: RepoClient): Promise<
	Res<{
		accounts: Map<string, { kind: AccountKind; archived: boolean }>;
		flows: Map<string, { archived: boolean }>;
	} | null>
> {
	const ownerId = requireOwnerId(repo);
	const [acc, fl] = await Promise.all([
		withOwnerFilter(
			fromRepo(repo, 'hh_accounts').select('id, kind, archived_at').limit(500),
			ownerId
		),
		withOwnerFilter(fromRepo(repo, 'hh_flows').select('id, archived_at').limit(1000), ownerId)
	]);
	const err = (acc.error ?? fl.error) as DbErr;
	if (err)
		return {
			data: null,
			error: isMissingRelationError(err) ? null : err,
			missing: isMissingRelationError(err)
		};
	return {
		data: {
			accounts: new Map(
				((acc.data ?? []) as Record<string, unknown>[]).map((r) => [
					String(r.id),
					{ kind: r.kind as AccountKind, archived: r.archived_at != null }
				])
			),
			flows: new Map(
				((fl.data ?? []) as Record<string, unknown>[]).map((r) => [
					String(r.id),
					{ archived: r.archived_at != null }
				])
			)
		},
		error: null
	};
}

export type AccountWrite = {
	kind: AccountKind;
	name: string;
	institution: string | null;
	annual_rate_pct: number | null;
	maturity_month: Month | null;
	memo: string | null;
	sort_order: number;
};
export type FlowWrite = {
	direction: FlowDir;
	category: string;
	name: string;
	amount: number;
	cycle: FlowCycle;
	start_month: Month;
	end_month: Month | null;
	account_id: string | null;
	grows: boolean;
	memo: string | null;
	sort_order: number;
};

const accountRow = (w: Partial<AccountWrite>) => ({
	...w,
	...(w.maturity_month !== undefined
		? { maturity_month: w.maturity_month ? monthToDate(w.maturity_month) : null }
		: {})
});
const flowRow = (w: Partial<FlowWrite>) => ({
	...w,
	...(w.start_month !== undefined ? { start_month: monthToDate(w.start_month) } : {}),
	...(w.end_month !== undefined ? { end_month: w.end_month ? monthToDate(w.end_month) : null } : {})
});

async function insertOne(repo: RepoClient, table: string, row: Record<string, unknown>) {
	const { data, error } = await fromRepo(repo, table)
		.insert({ ...row, owner_id: requireOwnerId(repo) })
		.select('id')
		.single();
	return { data: (data as { id: string } | null) ?? null, error: error as DbErr };
}

async function updateOne(
	repo: RepoClient,
	table: string,
	id: string,
	row: Record<string, unknown>
) {
	let q = fromRepo(repo, table).update(row).eq('id', id);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.select('id').maybeSingle();
	return { data: (data as { id: string } | null) ?? null, error: error as DbErr };
}

export const insertHouseholdAccount = (repo: RepoClient, w: AccountWrite) =>
	insertOne(repo, 'hh_accounts', accountRow(w));
export const updateHouseholdAccount = (repo: RepoClient, id: string, w: Partial<AccountWrite>) =>
	updateOne(repo, 'hh_accounts', id, accountRow(w));
export const insertHouseholdFlow = (repo: RepoClient, w: FlowWrite) =>
	insertOne(repo, 'hh_flows', flowRow(w));
export const updateHouseholdFlow = (repo: RepoClient, id: string, w: Partial<FlowWrite>) =>
	updateOne(repo, 'hh_flows', id, flowRow(w));

/** 보관·복원(사용자만 — 봇 경로는 DB 가드가 거부한다) */
export function setHouseholdArchived(
	repo: RepoClient,
	table: 'hh_accounts' | 'hh_flows',
	id: string,
	archived: boolean
) {
	return updateOne(repo, table, id, { archived_at: archived ? new Date().toISOString() : null });
}

export type CellWrite = { id: string; month: Month; value: number | null; note?: string | null };

/** 시트 칸 저장(있으면 덮어씀, 값 null = 비우기). 한 번에 한 표. */
export async function upsertHouseholdCells(
	repo: RepoClient,
	kind: 'balance' | 'flow',
	cells: readonly CellWrite[]
): Promise<{ count: number; error: DbErr }> {
	if (cells.length === 0) return { count: 0, error: null };
	const owner_id = requireOwnerId(repo);
	const table = kind === 'balance' ? 'hh_balances' : 'hh_flow_values';
	const idCol = kind === 'balance' ? 'account_id' : 'flow_id';
	const valCol = kind === 'balance' ? 'balance' : 'amount';
	const rows = cells.map((c) => ({
		owner_id,
		[idCol]: c.id,
		month: monthToDate(c.month),
		[valCol]: c.value,
		...(c.note !== undefined ? { note: c.note } : {})
	}));
	const { error } = await fromRepo(repo, table).upsert(rows, {
		onConflict: `owner_id,${idCol},month`
	});
	return { count: error ? 0 : rows.length, error: error as DbErr };
}

export async function upsertHouseholdSettings(
	repo: RepoClient,
	s: HhSettings
): Promise<{ error: DbErr }> {
	const { error } = await fromRepo(repo, 'hh_settings').upsert(
		{ owner_id: requireOwnerId(repo), ...s },
		{ onConflict: 'owner_id' }
	);
	return { error: error as DbErr };
}

/** 가정값만(저장된 행이 없으면 null) */
export async function getHouseholdSettings(repo: RepoClient): Promise<Res<HhSettings | null>> {
	const ownerId = requireOwnerId(repo);
	const { data, error } = await withOwnerFilter(
		fromRepo(repo, 'hh_settings').select(SETTING_COLS),
		ownerId
	).maybeSingle();
	if (error) {
		const missing = isMissingRelationError(error);
		return { data: null, error: missing ? null : (error as DbErr), missing };
	}
	return { data: data ? toSettings(data as Record<string, unknown>) : null, error: null };
}
