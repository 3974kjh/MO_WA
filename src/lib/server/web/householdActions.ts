/**
 * t502 자산·현금흐름 웹 액션(사용자 세션 RLS). 쓰기 경로 — 보유 기록(positions)은 건드리지 않는다.
 * - 항목 저장(새로 · 고치기) · 보관/복원 · 시트 칸 저장 · 가정값 저장. 삭제 액션은 없다(Q-01).
 * - 검사는 MCP와 같은 스키마($lib/server/household/schema). 연결 계좌·칸 대상은 서버에서 내 항목인지 다시 본다.
 * - 표가 아직 없으면 503 '준비 중'. DB 오류 원문은 내보내지 않는다(failFromDbError).
 */
import { fail } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
	forUser,
	getHouseholdSettings,
	insertHouseholdAccount,
	insertHouseholdFlow,
	listHouseholdRefs,
	setHouseholdArchived,
	updateHouseholdAccount,
	updateHouseholdFlow,
	upsertHouseholdCells,
	upsertHouseholdSettings,
	type RepoClient
} from '$lib/server/repo';
import { failFromDbError } from '$lib/server/web/actionErrors';
import {
	accountInputSchema,
	cellsSchema,
	flowInputSchema,
	mergeSettings,
	settingsPatchSchema,
	zodIssues,
	type HhIssue
} from '$lib/server/household/schema';
import {
	HH_MAX_ACCOUNTS,
	HH_MAX_FLOWS,
	SETTING_FIELDS,
	type HhSettings
} from '$lib/household/model';
import type { Database } from '$lib/types/database.types';

export const HH_INVALID = '입력한 내용을 확인해 주세요.';
export const HH_NOT_READY =
	'자산·현금흐름 저장소가 아직 준비 중이에요. 잠시 후 다시 시도해 주세요.';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const invalid = (issues: HhIssue[], message = HH_INVALID) =>
	fail(400, { ok: false as const, message, issues });
const notReady = () => fail(503, { ok: false as const, message: HH_NOT_READY, code: 'NOT_READY' });

const text = (f: FormData, k: string): string | null => {
	const v = f.get(k);
	return typeof v === 'string' ? v : null;
};
/** 폼 숫자: 빈 칸 → null, 쉼표 허용. 읽을 수 없으면 NaN(스키마가 거부) */
const numOrNull = (f: FormData, k: string): number | null => {
	const v = text(f, k);
	if (v == null || v.trim() === '') return null;
	const n = Number(v.replace(/[\s,]/g, ''));
	return Number.isFinite(n) ? n : NaN;
};
const blankNull = (v: string | null) => (v == null || v.trim() === '' ? null : v.trim());

async function refsOrFail(repo: RepoClient) {
	const refs = await listHouseholdRefs(repo);
	if (refs.missing) return { failure: notReady() };
	if (refs.error || !refs.data)
		return { failure: failFromDbError(503, refs.error ?? { message: 'no refs' }) };
	return { refs: refs.data };
}

function idOf(form: FormData): string | null | 'invalid' {
	const id = blankNull(text(form, 'id'));
	if (id == null) return null;
	return UUID_RE.test(id) ? id : 'invalid';
}

/** `?/saveAccount` — id 없으면 새로, 있으면 고치기 */
export async function handleSaveAccount(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	form: FormData
) {
	const id = idOf(form);
	if (id === 'invalid') return invalid([{ field: 'id', message: '항목을 찾을 수 없어요' }]);
	const parsed = accountInputSchema.safeParse({
		kind: text(form, 'kind') ?? '',
		name: text(form, 'name') ?? '',
		institution: text(form, 'institution'),
		annual_rate_pct: numOrNull(form, 'annual_rate_pct'),
		maturity_month: blankNull(text(form, 'maturity_month')),
		memo: text(form, 'memo'),
		sort_order: numOrNull(form, 'sort_order') ?? 0
	});
	if (!parsed.success) return invalid(zodIssues(parsed.error));
	const repo = forUser(supabase, ownerId);
	const r = await refsOrFail(repo);
	if (r.failure) return r.failure;
	if (id) {
		const cur = r.refs.accounts.get(id);
		if (!cur) return invalid([{ field: 'id', message: '항목을 찾을 수 없어요' }]);
		const res = await updateHouseholdAccount(repo, id, parsed.data);
		if (res.error || !res.data) return failFromDbError(400, res.error ?? { message: 'no row' });
		return { ok: true as const, id };
	}
	if (r.refs.accounts.size >= HH_MAX_ACCOUNTS)
		return invalid([
			{ field: 'name', message: `자산·부채는 ${HH_MAX_ACCOUNTS}개까지 등록할 수 있어요` }
		]);
	const res = await insertHouseholdAccount(repo, parsed.data);
	if (res.error || !res.data) return failFromDbError(400, res.error ?? { message: 'no row' });
	return { ok: true as const, id: res.data.id };
}

/** `?/saveFlow` — 수입·지출·저축 항목 */
export async function handleSaveFlow(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	form: FormData
) {
	const id = idOf(form);
	if (id === 'invalid') return invalid([{ field: 'id', message: '항목을 찾을 수 없어요' }]);
	const parsed = flowInputSchema.safeParse({
		direction: text(form, 'direction') ?? '',
		category: text(form, 'category') ?? '',
		name: text(form, 'name') ?? '',
		amount: numOrNull(form, 'amount') ?? NaN,
		cycle: text(form, 'cycle') ?? 'monthly',
		start_month: text(form, 'start_month') ?? '',
		end_month: blankNull(text(form, 'end_month')),
		account_id: blankNull(text(form, 'account_id')),
		grows: text(form, 'grows') !== '0',
		memo: text(form, 'memo'),
		sort_order: numOrNull(form, 'sort_order') ?? 0
	});
	if (!parsed.success) return invalid(zodIssues(parsed.error));
	const repo = forUser(supabase, ownerId);
	const r = await refsOrFail(repo);
	if (r.failure) return r.failure;
	const acc = parsed.data.account_id;
	if (acc != null) {
		const a = r.refs.accounts.get(acc);
		if (!a || a.archived)
			return invalid([{ field: 'account_id', message: '목록에 있는 계좌를 골라 주세요' }]);
	}
	if (id) {
		if (!r.refs.flows.has(id)) return invalid([{ field: 'id', message: '항목을 찾을 수 없어요' }]);
		const res = await updateHouseholdFlow(repo, id, parsed.data);
		if (res.error || !res.data) return failFromDbError(400, res.error ?? { message: 'no row' });
		return { ok: true as const, id };
	}
	if (r.refs.flows.size >= HH_MAX_FLOWS)
		return invalid([
			{ field: 'name', message: `수입·지출 항목은 ${HH_MAX_FLOWS}개까지 등록할 수 있어요` }
		]);
	const res = await insertHouseholdFlow(repo, parsed.data);
	if (res.error || !res.data) return failFromDbError(400, res.error ?? { message: 'no row' });
	return { ok: true as const, id: res.data.id };
}

/** `?/archiveItem` — table=account|flow, id, archived=1(보관)|0(복원) */
export async function handleArchiveItem(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	form: FormData
) {
	const table = text(form, 'table');
	const id = idOf(form);
	const archived = text(form, 'archived') !== '0';
	if ((table !== 'account' && table !== 'flow') || !id || id === 'invalid')
		return invalid([{ field: 'id', message: '항목을 찾을 수 없어요' }]);
	const repo = forUser(supabase, ownerId);
	const r = await refsOrFail(repo);
	if (r.failure) return r.failure;
	const known = table === 'account' ? r.refs.accounts.has(id) : r.refs.flows.has(id);
	if (!known) return invalid([{ field: 'id', message: '항목을 찾을 수 없어요' }]);
	const res = await setHouseholdArchived(
		repo,
		table === 'account' ? 'hh_accounts' : 'hh_flows',
		id,
		archived
	);
	if (res.error || !res.data) return failFromDbError(400, res.error ?? { message: 'no row' });
	return { ok: true as const, id, archived };
}

/** 칸 대상 확인(서버): 내 계좌·항목인지. 웹·MCP 공용 */
export function checkCellTargets(
	cells: ReadonlyArray<{ kind: 'balance' | 'flow'; id: string }>,
	refs: { accounts: Map<string, unknown>; flows: Map<string, unknown> }
): HhIssue[] {
	const issues: HhIssue[] = [];
	cells.forEach((c, i) => {
		const ok = c.kind === 'balance' ? refs.accounts.has(c.id) : refs.flows.has(c.id);
		if (!ok && issues.length < 20)
			issues.push({ field: `cells.${i}.id`, message: '목록에 없는 항목이에요' });
	});
	return issues;
}

/** 같은 칸이 두 번이면 마지막 값 */
export function dedupeCells<T extends { kind: string; id: string; month: string }>(
	cells: readonly T[]
): T[] {
	const m = new Map<string, T>();
	for (const c of cells) m.set(`${c.kind}|${c.id}|${c.month}`, c);
	return [...m.values()];
}

/** `?/saveCells` — cells=JSON [{kind, id, month, value|null}] */
export async function handleSaveCells(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	form: FormData
) {
	const raw = text(form, 'cells') ?? '';
	if (raw.length > 120_000) return invalid([{ field: 'cells', message: '한 번에 너무 많아요' }]);
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		return invalid([{ field: 'cells', message: '저장할 칸을 읽지 못했어요' }]);
	}
	const parsed = cellsSchema.safeParse(json);
	if (!parsed.success) return invalid(zodIssues(parsed.error, 'cells.'));
	const cells = dedupeCells(parsed.data);
	const repo = forUser(supabase, ownerId);
	const r = await refsOrFail(repo);
	if (r.failure) return r.failure;
	const bad = checkCellTargets(cells, r.refs);
	if (bad.length) return invalid(bad);
	const strip = (c: (typeof cells)[number]) => ({ id: c.id, month: c.month, value: c.value });
	const bal = await upsertHouseholdCells(
		repo,
		'balance',
		cells.filter((c) => c.kind === 'balance').map(strip)
	);
	if (bal.error) return failFromDbError(400, bal.error);
	const fv = await upsertHouseholdCells(
		repo,
		'flow',
		cells.filter((c) => c.kind === 'flow').map(strip)
	);
	if (fv.error) return failFromDbError(400, fv.error);
	return { ok: true as const, saved: bal.count + fv.count };
}

/** `?/saveSettings` — 가정값 */
export async function handleSaveSettings(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	form: FormData
) {
	const patch: Record<string, unknown> = {};
	for (const [k] of SETTING_FIELDS) {
		const v = numOrNull(form, k);
		if (v !== null) patch[k] = v;
	}
	const inc = text(form, 'include_stocks');
	if (inc != null) patch.include_stocks = inc !== '0';
	const parsed = settingsPatchSchema.safeParse(patch);
	if (!parsed.success) return invalid(zodIssues(parsed.error));
	const repo = forUser(supabase, ownerId);
	const cur = await getHouseholdSettings(repo);
	if (cur.missing) return notReady();
	if (cur.error) return failFromDbError(503, cur.error);
	const next: HhSettings = mergeSettings(cur.data, parsed.data);
	const res = await upsertHouseholdSettings(repo, next);
	if (res.error) return failFromDbError(400, res.error);
	return { ok: true as const, settings: next };
}
