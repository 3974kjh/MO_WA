/**
 * BE-11 / BE-19 enriched loads for web +page.server.ts.
 * Uses user-session RLS client via RepoClient. Never invents display_id.
 */
import { PORTFOLIO_STATUSES, type PortfolioStatus } from '$lib/portfolio/status';
import { countPending } from '$lib/approvals/pending';
import {
	attentionNeededFilter,
	evidenceChips,
	proposerDisplayName,
	versionFieldsForClient,
	type AttentionLike
} from '$lib/server/domain/proposals';
import { computeDashboardValuation } from '$lib/server/domain/dashboard/valuation';
import { toPageResult, type PageParams, type PageResult } from '$lib/server/domain/web/pagination';
import {
	applyBriefingFilter,
	applyJournalFilter,
	type BriefingListFilter,
	type JournalListFilter
} from '$lib/server/domain/web/listFilters';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { isReviewSchemaMissing } from './journalReview.repo';
import { pickBySlug, pickDailyForDate } from '$lib/routing/briefings';
import { JOURNAL_WEB_COLUMNS } from './journalWeb.repo';
import { requireOwnerId, withOwnerFilter } from './owner';
import {
	getLatestIndicator,
	kospiChangePctByDates,
	listLatestPrices,
	type MarketIndicatorLite,
	type PriceSnapshotLite
} from './market.repo';

export type ProposalCard = {
	id: string;
	display_id: string;
	change_type: string;
	status: string;
	calc_note: string | null;
	/** FE-07: 요청 이유(평문으로만 표시, 마크다운 렌더 안 함). */
	reason_md: string | null;
	/** FE-07: 결정 메모(고친 이유·거절 이유). */
	decision_note: string | null;
	proposed_by_type: string;
	proposer_name: string;
	evidence_chips: ReturnType<typeof evidenceChips>;
	attention_started_at: string | null;
	acknowledged_at: string | null;
	base_version: number | null;
	approval_version: number | null;
	would_conflict: boolean;
	proposed_values: Record<string, unknown>;
	applied_values: Record<string, unknown> | null;
	current_values: Record<string, unknown> | null;
	position_id: string | null;
	instrument_id: string | null;
	created_at: string;
	expires_at: string;
	held_at: string | null;
	decided_at: string | null;
};

export type PositionCard = {
	id: string;
	instrument_id: string;
	status: string;
	currency: 'KRW' | 'USD';
	qty: number | null;
	avg_price: number | null;
	approval_version: number;
	trigger_price: number | null;
	trigger_direction: 'below' | 'above';
	watch_only: boolean;
	latest_price: number | null;
	latest_price_as_of: string | null;
	latest_price_currency: string | null;
	/**
	 * 종목 이름·코드·자산 유형 — 포지션 조회에 instruments를 같이 붙여 받는다(종목 이름 전용 요청 없음).
	 * 종목을 읽지 못하면 null(보관된 종목도 이름은 그대로 온다).
	 */
	label: InstrumentLabel | null;
};

type RawProposal = AttentionLike & {
	id: string;
	display_id: string | null;
	change_type: string;
	calc_note: string | null;
	reason_md?: string | null;
	decision_note?: string | null;
	proposed_by_type: string;
	proposed_by: string | null;
	proposed_values: Record<string, unknown>;
	applied_values: Record<string, unknown> | null;
	current_values: Record<string, unknown> | null;
	evidence?: unknown;
	base_version: number | null;
	position_id: string | null;
	instrument_id: string | null;
	created_at: string;
	expires_at: string;
	held_at: string | null;
	decided_at: string | null;
};

/**
 * FE-07 Low-4: 변경 요청(position_proposals) 조회에서 toCard·attention 필터가 실제로 읽는 컬럼만.
 * owner_id·display_no·proposed_by_user·client_ref·decided_by·result_position_id·acknowledged_by·updated_at은 뺀다.
 * RawProposal·toCard에 필드를 더하면 여기에도 더해야 한다.
 */
export const POSITION_PROPOSAL_COLUMNS =
	'id, display_id, change_type, status, calc_note, reason_md, decision_note, proposed_by_type, proposed_by, evidence, attention_started_at, acknowledged_at, base_version, proposed_values, applied_values, current_values, position_id, instrument_id, created_at, expires_at, held_at, decided_at';

type CountedListResponse = { data: unknown; error: unknown; count: number | null };
type HeadCountResponse = { count: number | null; error: unknown };

/**
 * 쪽 목록과 전체 건수를 요청 한 번으로 받는다(select(..., { count: 'exact' }) — 건수 전용 요청을 따로 보내지 않음).
 * 쪽 범위가 전체 건수를 넘으면 PostgREST가 416(PGRST103)을 돌려주므로 그때만 건수를 따로 세어
 * 예전과 같은 결과(빈 쪽 + 실제 건수)를 낸다.
 */
async function listWithCount<Row>(
	list: PromiseLike<CountedListResponse>,
	headCount: () => PromiseLike<HeadCountResponse>
): Promise<{ rows: Row[]; count: number; error: Error | null }> {
	const res = await list;
	if (res.error && (res.error as { code?: unknown }).code === 'PGRST103') {
		const c = await headCount();
		if (c.error) return { rows: [], count: 0, error: c.error as Error };
		return { rows: [], count: c.count ?? 0, error: null };
	}
	if (res.error) return { rows: [], count: 0, error: res.error as Error };
	return { rows: (res.data ?? []) as Row[], count: res.count ?? 0, error: null };
}

async function botNameMap(repo: RepoClient, botIds: string[]): Promise<Map<string, string>> {
	const map = new Map<string, string>();
	const ids = [...new Set(botIds.filter(Boolean))];
	if (ids.length === 0) return map;
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'bot_clients').select('id, name').in('id', ids);
	q = withOwnerFilter(q, ownerId);
	const { data } = await q;
	for (const row of (data ?? []) as Array<{ id: string; name: string }>) {
		map.set(row.id, row.name);
	}
	return map;
}

async function approvalVersionMap(
	repo: RepoClient,
	positionIds: string[]
): Promise<Map<string, number>> {
	const map = new Map<string, number>();
	const ids = [...new Set(positionIds.filter(Boolean))];
	if (ids.length === 0) return map;
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'positions').select('id, approval_version').in('id', ids);
	q = withOwnerFilter(q, ownerId);
	const { data } = await q;
	for (const row of (data ?? []) as Array<{ id: string; approval_version: number }>) {
		map.set(row.id, row.approval_version);
	}
	return map;
}

function toCard(
	row: RawProposal,
	botNames: Map<string, string>,
	approvalVersions: Map<string, number>
): ProposalCard {
	const approval_version =
		row.position_id != null ? (approvalVersions.get(row.position_id) ?? null) : null;
	const versions = versionFieldsForClient(row.base_version, approval_version);
	return {
		id: row.id,
		display_id: row.display_id ?? '',
		change_type: row.change_type,
		status: row.status,
		calc_note: row.calc_note,
		reason_md: row.reason_md ?? null,
		decision_note: row.decision_note ?? null,
		proposed_by_type: row.proposed_by_type,
		proposer_name: proposerDisplayName({
			proposed_by_type: row.proposed_by_type,
			botName: row.proposed_by ? botNames.get(row.proposed_by) : null
		}),
		evidence_chips: evidenceChips(row.evidence ?? []),
		attention_started_at: row.attention_started_at ?? null,
		acknowledged_at: row.acknowledged_at ?? null,
		base_version: versions.base_version,
		approval_version: versions.approval_version,
		would_conflict: versions.would_conflict,
		proposed_values: (row.proposed_values ?? {}) as Record<string, unknown>,
		applied_values: (row.applied_values ?? null) as Record<string, unknown> | null,
		current_values: (row.current_values ?? null) as Record<string, unknown> | null,
		position_id: row.position_id,
		instrument_id: row.instrument_id,
		created_at: row.created_at,
		expires_at: row.expires_at,
		held_at: row.held_at,
		decided_at: row.decided_at
	};
}

async function enrichProposals(repo: RepoClient, rows: RawProposal[]): Promise<ProposalCard[]> {
	// 봇 이름과 승인 버전은 서로 의존하지 않는다.
	const [botNames, approvalVersions] = await Promise.all([
		botNameMap(
			repo,
			rows.filter((r) => r.proposed_by_type === 'bot' && r.proposed_by).map((r) => r.proposed_by!)
		),
		approvalVersionMap(
			repo,
			rows.map((r) => r.position_id).filter((id): id is string => id != null)
		)
	]);
	return rows.map((r) => toCard(r, botNames, approvalVersions));
}

/**
 * Nav 대기 pill 건수: pending 포지션 제안 + pending 원칙 제안. on_hold 등 다른 상태는 세지 않는다.
 * 어느 한쪽이라도 오류면 과소 집계하지 않고 0과 그 오류를 돌려준다.
 */
export async function countPendingProposals(
	repo: RepoClient
): Promise<{ data: number; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let posQ = fromRepo(repo, 'position_proposals').select('id', { count: 'exact', head: true });
	posQ = withOwnerFilter(posQ, ownerId).eq('status', 'pending');
	let prinQ = fromRepo(repo, 'principle_proposals').select('id', { count: 'exact', head: true });
	prinQ = withOwnerFilter(prinQ, ownerId).eq('status', 'pending');
	const [pos, prin] = await Promise.all([posQ, prinQ]);
	if (pos.error) return { data: 0, error: pos.error as Error };
	if (prin.error) return { data: 0, error: prin.error as Error };
	return { data: (pos.count ?? 0) + (prin.count ?? 0), error: null };
}

/** 홈 확인 대기 건수 조회에서 표마다 읽는 status 행 상한(넘으면 pending만 HEAD로 다시 센다). */
export const HOME_QUEUE_COUNT_ROWS = 200;

/**
 * 홈 첫 응답용 확인 대기 건수(목록 없이 건수만).
 * - total: pending + on_hold 합(포지션 + 원칙) — 카드 항목 수·스켈레톤 행 수를 정한다.
 * - pending: pending만(건수 pill, countPendingProposals와 같은 뜻).
 * 표마다 status 열만 읽는 GET 1번: 합은 count 헤더, pending은 읽힌 행에서 센다(요청 수는
 * countPendingProposals와 같다). 행이 상한에 걸려 잘렸으면 pending만 countPendingProposals로 다시 센다.
 */
export async function countHomeQueue(
	repo: RepoClient
): Promise<{ data: { total: number; pending: number } | null; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	const statusRows = (table: 'position_proposals' | 'principle_proposals') =>
		withOwnerFilter(
			fromRepo(repo, table)
				.select('status', { count: 'exact' })
				.in('status', ['pending', 'on_hold'])
				.limit(HOME_QUEUE_COUNT_ROWS),
			ownerId
		);
	const [pos, prin] = await Promise.all([
		statusRows('position_proposals'),
		statusRows('principle_proposals')
	]);
	if (pos.error) return { data: null, error: pos.error as Error };
	if (prin.error) return { data: null, error: prin.error as Error };
	const posRows = (pos.data ?? []) as Array<{ status: string }>;
	const prinRows = (prin.data ?? []) as Array<{ status: string }>;
	const posTotal = pos.count ?? posRows.length;
	const prinTotal = prin.count ?? prinRows.length;
	let pending = [...posRows, ...prinRows].filter((r) => r.status === 'pending').length;
	if (posTotal > posRows.length || prinTotal > prinRows.length) {
		const exact = await countPendingProposals(repo);
		if (exact.error) return { data: null, error: exact.error };
		pending = exact.data;
	}
	return { data: { total: posTotal + prinTotal, pending }, error: null };
}

/** pending + on_hold queue (portfolio #queue). Pending pill uses countPendingProposals. */
export async function listQueueProposals(
	repo: RepoClient,
	params: PageParams
): Promise<{ data: PageResult<ProposalCard>; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	const statuses = ['pending', 'on_hold'];
	let q = fromRepo(repo, 'position_proposals')
		.select(POSITION_PROPOSAL_COLUMNS, { count: 'exact' })
		.in('status', statuses)
		.order('created_at', { ascending: false })
		.range(params.offset, params.offset + params.limit - 1);
	q = withOwnerFilter(q, ownerId);
	const res = await listWithCount<RawProposal>(q, () =>
		withOwnerFilter(
			fromRepo(repo, 'position_proposals').select('id', { count: 'exact', head: true }),
			ownerId
		).in('status', statuses)
	);
	if (res.error) return { data: toPageResult([], 0, params), error: res.error };
	const cards = await enrichProposals(repo, res.rows);
	return { data: toPageResult(cards, res.count, params), error: null };
}

/** FE-07 '지난 내역' 상태(pending·on_hold가 아닌 종결 상태). */
export const PROPOSAL_HISTORY_STATUSES = [
	'approved',
	'rejected',
	'superseded',
	'cancelled',
	'expired',
	'conflict'
] as const;

/**
 * FE-07 '지난 내역' — 종결된 변경 요청(사용자 기록 수정 포함), 결정 시각 최신순. 읽기 전용.
 * 정렬(확인 필요 → 새 요청으로 바뀜·봇이 취소 → 반영됨·거절)은 화면에서 한다.
 */
export async function listProposalHistory(
	repo: RepoClient,
	params: PageParams
): Promise<{ data: PageResult<ProposalCard>; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'position_proposals')
		.select(POSITION_PROPOSAL_COLUMNS, { count: 'exact' })
		.in('status', [...PROPOSAL_HISTORY_STATUSES])
		.order('decided_at', { ascending: false, nullsFirst: false })
		.order('created_at', { ascending: false })
		.range(params.offset, params.offset + params.limit - 1);
	q = withOwnerFilter(q, ownerId);
	const res = await listWithCount<RawProposal>(q, () =>
		withOwnerFilter(
			fromRepo(repo, 'position_proposals').select('id', { count: 'exact', head: true }),
			ownerId
		).in('status', [...PROPOSAL_HISTORY_STATUSES])
	);
	if (res.error) return { data: toPageResult([], 0, params), error: res.error };
	const cards = await enrichProposals(repo, res.rows);
	return { data: toPageResult(cards, res.count, params), error: null };
}

/** FE-07: 원칙 개정 요청 카드(principle_proposals). 본문은 평문 미리보기만(앞부분). */
export type PrincipleCard = {
	id: string;
	display_id: string;
	status: string;
	clause_ref: string | null;
	body_preview: string;
	body_truncated: boolean;
	reason_md: string | null;
	decision_note: string | null;
	proposed_by_type: string;
	proposer_name: string;
	evidence_chips: ReturnType<typeof evidenceChips>;
	attention_started_at: string | null;
	acknowledged_at: string | null;
	base_version: number | null;
	created_at: string;
	held_at: string | null;
	decided_at: string | null;
};

/** 화면으로 보내는 원칙 본문 미리보기 최대 글자 수(본문은 최대 1MB라 전부 싣지 않는다). */
export const PRINCIPLE_BODY_PREVIEW_MAX = 2000;

const PRINCIPLE_LIST_COLUMNS =
	'id, display_id, status, clause_ref, proposed_body_md, reason_md, decision_note, proposed_by_type, proposed_by, evidence, attention_started_at, acknowledged_at, base_version, created_at, held_at, decided_at';

type RawPrinciple = {
	id: string;
	display_id: string | null;
	status: string;
	clause_ref: string | null;
	proposed_body_md: string | null;
	reason_md: string | null;
	decision_note: string | null;
	proposed_by_type: string;
	proposed_by: string | null;
	evidence?: unknown;
	attention_started_at: string | null;
	acknowledged_at: string | null;
	base_version: number | null;
	created_at: string;
	held_at: string | null;
	decided_at: string | null;
};

async function principleCards(repo: RepoClient, rows: RawPrinciple[]): Promise<PrincipleCard[]> {
	const botNames = await botNameMap(
		repo,
		rows.filter((r) => r.proposed_by_type === 'bot' && r.proposed_by).map((r) => r.proposed_by!)
	);
	return rows.map((r) => {
		const body = r.proposed_body_md ?? '';
		const chars = [...body];
		return {
			id: r.id,
			display_id: r.display_id ?? '',
			status: r.status,
			clause_ref: r.clause_ref,
			body_preview: chars.slice(0, PRINCIPLE_BODY_PREVIEW_MAX).join(''),
			body_truncated: chars.length > PRINCIPLE_BODY_PREVIEW_MAX,
			reason_md: r.reason_md,
			decision_note: r.decision_note,
			proposed_by_type: r.proposed_by_type,
			proposer_name: proposerDisplayName({
				proposed_by_type: r.proposed_by_type,
				botName: r.proposed_by ? botNames.get(r.proposed_by) : null
			}),
			evidence_chips: evidenceChips(r.evidence ?? []),
			attention_started_at: r.attention_started_at,
			acknowledged_at: r.acknowledged_at,
			base_version: r.base_version,
			created_at: r.created_at,
			held_at: r.held_at,
			decided_at: r.decided_at
		};
	});
}

async function listPrinciplesByStatus(
	repo: RepoClient,
	statuses: readonly string[],
	params: PageParams,
	orderByDecided: boolean
): Promise<{ data: PageResult<PrincipleCard>; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'principle_proposals')
		.select(PRINCIPLE_LIST_COLUMNS, { count: 'exact' })
		.in('status', [...statuses]);
	if (orderByDecided) q = q.order('decided_at', { ascending: false, nullsFirst: false });
	q = q
		.order('created_at', { ascending: false })
		.range(params.offset, params.offset + params.limit - 1);
	q = withOwnerFilter(q, ownerId);
	const res = await listWithCount<RawPrinciple>(q, () =>
		withOwnerFilter(
			fromRepo(repo, 'principle_proposals').select('id', { count: 'exact', head: true }),
			ownerId
		).in('status', [...statuses])
	);
	if (res.error) return { data: toPageResult([], 0, params), error: res.error };
	const cards = await principleCards(repo, res.rows);
	return { data: toPageResult(cards, res.count, params), error: null };
}

/** FE-07 확인 대기 — 원칙 개정 요청 pending + on_hold. 읽기 전용. */
export function listPrincipleQueue(repo: RepoClient, params: PageParams) {
	return listPrinciplesByStatus(repo, ['pending', 'on_hold'], params, false);
}

/** FE-07 지난 내역 — 원칙 개정 요청 종결 상태, 결정 시각 최신순. 읽기 전용. */
export function listPrincipleHistory(repo: RepoClient, params: PageParams) {
	return listPrinciplesByStatus(repo, PROPOSAL_HISTORY_STATUSES, params, true);
}

/** FE-07 '확인 필요' 목록 — 포지션·원칙 각 쿼리의 건수 상한. */
export const ATTENTION_NEEDED_LIMIT = 50;

/**
 * BE-19 '확인 필요' list — attention_started_at window only (R-PERM-13).
 * Also returns principle_proposals with the same filter.
 */
export async function listAttentionNeeded(
	repo: RepoClient,
	now: Date = new Date()
): Promise<{
	data: {
		positions: ProposalCard[];
		principles: PrincipleCard[];
		/** 상한과 무관한 실제 건수(포지션+원칙). 건수 조회가 하나라도 실패하면 null. */
		total: number | null;
	};
	/** 건수 조회 오류(목록은 정상). 목록 오류는 error. */
	countError: Error | null;
	error: Error | null;
}> {
	const filter = attentionNeededFilter(now);
	const ownerId = requireOwnerId(repo);

	// 실제 건수는 목록과 같은 요청으로 받는다(count=exact는 상한(limit)과 무관한 전체 건수 — 건수 전용 요청 없음).
	let pq = fromRepo(repo, 'position_proposals')
		.select(POSITION_PROPOSAL_COLUMNS, { count: 'exact' })
		.in('status', [...filter.statuses])
		.is('acknowledged_at', null)
		.gt('attention_started_at', filter.attentionStartedAfter)
		.order('attention_started_at', { ascending: false })
		.limit(ATTENTION_NEEDED_LIMIT);
	pq = withOwnerFilter(pq, ownerId);

	let rq = fromRepo(repo, 'principle_proposals')
		.select(PRINCIPLE_LIST_COLUMNS, { count: 'exact' })
		.in('status', [...filter.statuses])
		.is('acknowledged_at', null)
		.gt('attention_started_at', filter.attentionStartedAfter)
		.order('attention_started_at', { ascending: false })
		.limit(ATTENTION_NEEDED_LIMIT);
	rq = withOwnerFilter(rq, ownerId);

	const [posRes, prinRes] = await Promise.all([pq, rq]);
	if (posRes.error) {
		return {
			data: { positions: [], principles: [], total: null },
			countError: null,
			error: posRes.error as Error
		};
	}
	if (prinRes.error) {
		return {
			data: { positions: [], principles: [], total: null },
			countError: null,
			error: prinRes.error as Error
		};
	}
	// 건수 헤더가 없으면(목록은 정상) 지어내지 않고 null — 화면은 목록 길이로 대신한다.
	const countError: Error | null = null;
	const total = posRes.count == null || prinRes.count == null ? null : posRes.count + prinRes.count;

	// FE-07: 원칙은 확인 대기·지난 내역과 같은 매퍼(평문 미리보기 앞 2000자·잘림·조항).
	// 두 매핑(봇 이름·승인 버전 조회)은 서로 기다릴 이유가 없다 — 동시에 보낸다.
	const [positions, principles] = await Promise.all([
		enrichProposals(repo, (posRes.data ?? []) as RawProposal[]),
		principleCards(repo, (prinRes.data ?? []) as unknown as RawPrinciple[])
	]);

	return { data: { positions, principles, total }, countError, error: null };
}

/** PostgREST 다대일 임베드는 객체로 오지만, 타입 생성기·목은 배열로 줄 때가 있어 둘 다 받는다. */
function embeddedLabel(
	v: InstrumentLabel | InstrumentLabel[] | null | undefined
): InstrumentLabel | null {
	const one = Array.isArray(v) ? v[0] : v;
	if (!one || typeof one.id !== 'string') return null;
	return { id: one.id, name: one.name, ticker: one.ticker, asset_type: one.asset_type ?? null };
}

export async function listPositionCards(
	repo: RepoClient
): Promise<{ data: PositionCard[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'positions')
		.select(
			'id, instrument_id, status, currency, qty, avg_price, approval_version, trigger_price, trigger_direction, watch_only, archived_at, instruments(id, name, ticker, asset_type)'
		)
		.is('archived_at', null)
		.in('status', ['holding', 'planned']);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };

	const rows = (data ?? []) as Array<{
		id: string;
		instrument_id: string;
		status: string;
		currency: 'KRW' | 'USD';
		qty: number | null;
		avg_price: number | null;
		approval_version: number;
		trigger_price: number | null;
		trigger_direction: 'below' | 'above';
		watch_only: boolean;
		instruments: InstrumentLabel | InstrumentLabel[] | null;
	}>;
	const instrumentIds = rows.map((r) => r.instrument_id);
	const { data: prices, error: priceErr } = await listLatestPrices(repo, instrumentIds);
	if (priceErr) return { data: [], error: priceErr };
	const priceMap = new Map(prices.map((p) => [p.instrument_id, p]));

	return {
		data: rows.map((r) => {
			const p = priceMap.get(r.instrument_id);
			return {
				id: r.id,
				instrument_id: r.instrument_id,
				status: r.status,
				currency: r.currency,
				qty: r.qty,
				avg_price: r.avg_price,
				approval_version: r.approval_version,
				trigger_price: r.trigger_price,
				trigger_direction: r.trigger_direction,
				watch_only: r.watch_only,
				latest_price: p?.close ?? null,
				latest_price_as_of: p?.as_of ?? null,
				latest_price_currency: p?.currency ?? null,
				label: embeddedLabel(r.instruments)
			};
		}),
		error: null
	};
}

/** FE-05 포트폴리오 표 전용 읽기 값(보유·매수 계획·보유 종료). 쓰기 경로 없음. */
export type PortfolioPositionDetail = {
	id: string;
	instrument_id: string;
	status: PortfolioStatus;
	currency: 'KRW' | 'USD';
	qty: number | null;
	avg_price: number | null;
	breakeven: number | null;
	memo: string | null;
	trigger_price: number | null;
	trigger_direction: 'below' | 'above';
	watch_only: boolean;
	/** 종목 시장(통화 불일치 ⚠ 판정용). 종목을 못 읽으면 null */
	market: string | null;
};

/**
 * FE-05: 포트폴리오 표 행(보관 안 된 holding·planned·closed). 손익분기 가격·메모·감시 가격은 **읽기 전용**으로만 싣는다.
 * 종목 시장은 같은 요청에서 instruments(market)로 붙인다(요청 1번).
 */
export async function listPortfolioPositionDetails(
	repo: RepoClient
): Promise<{ data: PortfolioPositionDetail[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'positions')
		.select(
			'id, instrument_id, status, currency, qty, avg_price, breakeven, memo, trigger_price, trigger_direction, watch_only, instruments(market)'
		)
		.is('archived_at', null)
		.in('status', [...PORTFOLIO_STATUSES]);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	const rows = (data ?? []) as unknown as Array<
		Omit<PortfolioPositionDetail, 'market'> & {
			instruments: { market: string | null } | Array<{ market: string | null }> | null;
		}
	>;
	return {
		data: rows.map(({ instruments, ...r }) => {
			const inst = Array.isArray(instruments) ? instruments[0] : instruments;
			return {
				...r,
				trigger_direction: r.trigger_direction === 'above' ? 'above' : 'below',
				watch_only: Boolean(r.watch_only),
				market: inst?.market ?? null
			};
		}),
		error: null
	};
}

/** FE-05: 행 '확인 대기' 배지와 '보류 N건 별도'용. 제안 본문은 읽지 않는다. */
export type OpenProposalRefs = {
	/** position_id가 있는 pending·on_hold 포지션 제안 */
	positions: Array<{ position_id: string; status: 'pending' | 'on_hold' }>;
	/** 보류(on_hold) 건수: 포지션 제안 + 원칙 개정 요청 */
	holdCount: number;
};

/**
 * 한쪽(포지션 제안 / 원칙 개정 요청) 조회만 실패하면 성공한 쪽은 그대로 돌려주고 실패한 쪽은 빈 값으로 둔다
 * (error는 null, 실패한 쪽의 오류는 partialError로). 양쪽 모두 실패하면 error(전체 실패)다.
 * 보류 건수는 읽은 쪽만 합친 값이다.
 */
export async function listOpenProposalRefs(
	repo: RepoClient
): Promise<{ data: OpenProposalRefs; error: Error | null; partialError?: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let posQ = fromRepo(repo, 'position_proposals')
		.select('position_id, status')
		.in('status', ['pending', 'on_hold']);
	posQ = withOwnerFilter(posQ, ownerId);
	let prinQ = fromRepo(repo, 'principle_proposals').select('id', { count: 'exact', head: true });
	prinQ = withOwnerFilter(prinQ, ownerId).eq('status', 'on_hold');
	const [pos, prin] = await Promise.all([posQ, prinQ]);
	if (pos.error && prin.error) {
		return { data: { positions: [], holdCount: 0 }, error: pos.error as Error };
	}
	const rows = pos.error
		? []
		: ((pos.data ?? []) as Array<{ position_id: string | null; status: string }>);
	const partialError = (pos.error ?? prin.error ?? null) as Error | null;
	return {
		data: {
			positions: rows
				.filter((r) => r.position_id != null)
				.map((r) => ({
					position_id: r.position_id!,
					status: r.status === 'on_hold' ? 'on_hold' : 'pending'
				})),
			holdCount:
				rows.filter((r) => r.status === 'on_hold').length + (prin.error ? 0 : (prin.count ?? 0))
		},
		error: null,
		partialError
	};
}

/** 이미 읽은 환율(getLatestIndicator('usdkrw')) 결과. 넘기면 다시 읽지 않는다. */
export type PreloadedFx = { data: MarketIndicatorLite | null; error: Error | null };

/**
 * FE-03: 평가금액 계산. 포지션 카드(listPositionCards)에는 이미 최신가가 실려 있으므로
 * 가격은 다시 읽지 않는다(같은 종목 집합·같은 최신가 기준). 환율은 이미 읽은 값(preloadedFx)을
 * 넘기면 재사용하고, 넘기지 않으면 직접 읽는다. 포지션 카드를 넘기지 않으면 직접 읽는다.
 */
export async function loadDashboardValuation(
	repo: RepoClient,
	preloaded?: PositionCard[],
	preloadedFx?: PreloadedFx
) {
	let positions: PositionCard[];
	if (preloaded) {
		positions = preloaded;
	} else {
		const res = await listPositionCards(repo);
		if (res.error) return { data: null, error: res.error };
		positions = res.data;
	}

	const { data: usdkrw, error: fxErr } = preloadedFx ?? (await getLatestIndicator(repo, 'usdkrw'));
	if (fxErr) return { data: null, error: fxErr };

	// 카드의 latest_price*는 listLatestPrices 결과 그대로다(종목당 최신 1건, close > 0·as_of NOT NULL).
	const prices: PriceSnapshotLite[] = [];
	for (const p of positions) {
		if (p.latest_price == null || p.latest_price_as_of == null) continue;
		prices.push({
			instrument_id: p.instrument_id,
			close: p.latest_price,
			currency: p.latest_price_currency ?? '',
			as_of: p.latest_price_as_of
		});
	}

	const latestByInstrument = new Map(prices.map((p) => [p.instrument_id, p]));
	const positionInstrument = new Map(positions.map((p) => [p.id, p.instrument_id]));

	const valuation = computeDashboardValuation({
		positions: positions.map((p) => ({
			id: p.id,
			qty: p.qty,
			currency: p.currency,
			status: p.status
		})),
		latestByInstrument,
		positionInstrument,
		usdkrw: usdkrw ? { value: usdkrw.value, as_of: usdkrw.as_of } : null
	});

	return { data: valuation, error: null };
}

export type InstrumentLabel = {
	id: string;
	name: string;
	ticker: string;
	/** FE-11 종목명 링크(stock·etf만) 판단용. 테스트 목·옛 호출은 없을 수 있다 */
	asset_type?: string | null;
};

/** FE-03 홈 카드용 종목 이름·코드(id → label). 보관된 종목도 이름은 보여 준다. */
export async function listInstrumentLabels(
	repo: RepoClient,
	instrumentIds: string[]
): Promise<{ data: InstrumentLabel[]; error: Error | null }> {
	const ids = [...new Set(instrumentIds.filter(Boolean))];
	if (ids.length === 0) return { data: [], error: null };
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'instruments').select('id, name, ticker, asset_type').in('id', ids);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	return { data: (data ?? []) as InstrumentLabel[], error: null };
}

export type InstrumentMeta = Omit<InstrumentLabel, 'asset_type'> & { asset_type: string | null };

/** FE-07 변경 요청·기록 수정용 종목 이름·코드·자산 유형(수량 단위 확인용). 읽기 전용. */
export async function listInstrumentMeta(
	repo: RepoClient,
	instrumentIds: string[]
): Promise<{ data: InstrumentMeta[]; error: Error | null }> {
	const ids = [...new Set(instrumentIds.filter(Boolean))];
	if (ids.length === 0) return { data: [], error: null };
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'instruments').select('id, name, ticker, asset_type').in('id', ids);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	return { data: (data ?? []) as InstrumentMeta[], error: null };
}

export type BriefingListItem = {
	id: string;
	kind: string;
	slug: string;
	headline: string | null;
	/** 헤드라인이 없을 때 첫 줄을 대신 보인다(묶음 5, PM 결정 ②). 3줄 이하(DB CHECK). */
	summary: string | null;
	title: string;
	report_date: string;
	/** 주간 기간(일간은 보통 null) */
	period_start: string | null;
	period_end: string | null;
	tags: string[];
	/** G-6 kospi change_pct for report_date (null when missing). */
	kospi_change_pct: number | null;
};

const BRIEFING_LIST_COLUMNS =
	'id, kind, slug, headline, summary, title, report_date, period_start, period_end, tags';

export async function listBriefingsWithKospi(
	repo: RepoClient,
	params: PageParams,
	filter?: Partial<BriefingListFilter>
): Promise<{ data: PageResult<BriefingListItem>; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'reports')
		.select(BRIEFING_LIST_COLUMNS, { count: 'exact' })
		.in('kind', ['daily_brief', 'weekly_report'])
		.is('archived_at', null);
	q = applyBriefingFilter(q, filter);
	q = withOwnerFilter(q, ownerId);
	// 같은 날짜 안에서도 순서가 매번 같게(일간 → 주간, slug 순) — 상세의 이전·다음(compareBriefingDesc)과 같은 순서
	const pageQ = q
		.order('report_date', { ascending: false })
		.order('kind', { ascending: true })
		.order('slug', { ascending: true })
		.range(params.offset, params.offset + params.limit - 1);
	const res = await listWithCount<Omit<BriefingListItem, 'kospi_change_pct'>>(pageQ, () => {
		let countQ = fromRepo(repo, 'reports').select('id', { count: 'exact', head: true });
		countQ = withOwnerFilter(countQ, ownerId)
			.in('kind', ['daily_brief', 'weekly_report'])
			.is('archived_at', null);
		return applyBriefingFilter(countQ, filter);
	});
	if (res.error) return { data: toPageResult([], 0, params), error: res.error };

	const rows = res.rows;
	const { data: kospiMap, error: kospiErr } = await kospiChangePctByDates(
		repo,
		rows.map((r) => r.report_date)
	);
	if (kospiErr) return { data: toPageResult([], 0, params), error: kospiErr };

	const items: BriefingListItem[] = rows.map((r) => ({
		...r,
		summary: r.summary ?? null,
		period_start: r.period_start ?? null,
		period_end: r.period_end ?? null,
		tags: r.tags ?? [],
		kospi_change_pct: kospiMap.get(r.report_date) ?? null
	}));
	return { data: toPageResult(items, res.count, params), error: null };
}

export type BriefingSource = { label: string; publisher: string; accessed_at: string };

/**
 * FE-04 상세 메타(일간·주간, 날짜 하나 + slug). **본문(body_md)·렌더 결과(body_blocks·toc)는 받지 않는다.**
 * 운영 상세는 본문을 렌더하지 않는다(무료 Workers CPU 한도). 상세 본문은 getReportRenderColumns()로 저장된 캐시만 읽는다.
 * 이유: 무료 Workers는 요청당 CPU 10ms인데 markdown-it·parse5·sanitize 렌더는 24KB에서 최악 ~55ms라 한도를 넘는다.
 * 그래서 렌더는 쓰기 시점(upsert_report)과 PM 백필에서만 하고, 캐시가 아예 없을 때만 getReportBodyForRerender()로
 * body_md를 읽어 이스케이프 평문으로 보인다(I-6, staleRender.ts READ_RERENDER = false). 유료 플랜이 확인되어
 * READ_RERENDER를 켜면 렌더러 버전만 다를 때(Q-6) 그 리포트 하나만 다시 렌더한다.
 *
 * 묶음 5(PM 결정 ①): slug가 있으면 그 slug(같은 날 일간·주간이 겹치면 일간), 없으면(예전 주소)
 * 그날 일간 중 slug `daily` → 없으면 가장 최근에 고친 일간(pickDailyForDate).
 */
export type BriefingDetailMeta = {
	id: string;
	kind: string;
	slug: string;
	title: string;
	headline: string | null;
	summary: string | null;
	report_date: string;
	period_start: string | null;
	period_end: string | null;
	tags: string[];
	version: number;
	generated_at: string | null;
	updated_at: string;
	sources: BriefingSource[];
};

const BRIEFING_META_COLUMNS =
	'id, kind, slug, title, headline, summary, report_date, period_start, period_end, tags, version, generated_at, updated_at';
/** 한 날짜에 같은 종류 리포트가 이보다 많을 일은 없다(안전 상한). */
const SAME_DAY_MAX = 20;

export async function getBriefingMeta(
	repo: RepoClient,
	reportDate: string,
	slug: string | null
): Promise<{ data: BriefingDetailMeta | null; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'reports')
		.select(BRIEFING_META_COLUMNS)
		.in('kind', slug ? ['daily_brief', 'weekly_report'] : ['daily_brief'])
		.eq('report_date', reportDate)
		.is('archived_at', null);
	if (slug) q = q.eq('slug', slug);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.limit(SAME_DAY_MAX);
	if (error) return { data: null, error: error as Error };
	const rows = (data ?? []) as Array<Omit<BriefingDetailMeta, 'sources'>>;
	const row = slug ? pickBySlug(rows, slug) : pickDailyForDate(rows);
	if (!row) return { data: null, error: null };

	let sq = fromRepo(repo, 'report_sources')
		.select('label, publisher, accessed_at')
		.eq('report_id', row.id)
		.order('sort', { ascending: true });
	sq = withOwnerFilter(sq, ownerId);
	const { data: src, error: srcErr } = await sq;
	if (srcErr) return { data: null, error: srcErr as Error };
	return {
		data: {
			...row,
			period_start: row.period_start ?? null,
			period_end: row.period_end ?? null,
			tags: row.tags ?? [],
			sources: (src ?? []) as BriefingSource[]
		},
		error: null
	};
}

export type BriefingNeighbor = {
	kind: string;
	slug: string;
	report_date: string;
	title: string;
};

/** 이전·다음 계산용 후보 수(앞뒤 각각). 같은 날 여러 건이 있어도 이웃 날짜까지 닿게 여유를 둔다. */
const NEIGHBOR_WINDOW = 6;

/**
 * 상세의 이전·다음 브리핑 후보: 같은 종류(kind)에서 현재 날짜 이하 최신순 N건 + 이상 오래된순 N건(보관 제외).
 * 고르는 것은 adjacentBriefings(목록과 같은 순서). 실패해도 상세는 보인다(이웃만 없음).
 */
export async function listBriefingNeighbors(
	repo: RepoClient,
	kind: string,
	reportDate: string
): Promise<{ data: BriefingNeighbor[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	const base = () =>
		withOwnerFilter(
			fromRepo(repo, 'reports')
				.select('kind, slug, report_date, title')
				.eq('kind', kind)
				.is('archived_at', null),
			ownerId
		);
	const [older, newer] = await Promise.all([
		base()
			.lte('report_date', reportDate)
			.order('report_date', { ascending: false })
			.limit(NEIGHBOR_WINDOW),
		base()
			.gte('report_date', reportDate)
			.order('report_date', { ascending: true })
			.limit(NEIGHBOR_WINDOW)
	]);
	const err = older.error ?? newer.error;
	if (err) return { data: [], error: err as Error };
	return {
		data: [
			...((older.data ?? []) as BriefingNeighbor[]),
			...((newer.data ?? []) as BriefingNeighbor[])
		],
		error: null
	};
}

/**
 * FE-04 상세 본문: 저장된 렌더 캐시 컬럼만 읽는다(body_md는 받지 않음). 쓰기는 service_role RPC
 * `mowa_set_report_render_cache`만 한다(BE-07). 값 검사·키 비교는 호출부(cacheRead.readStoredRender)가 한다.
 */
export type ReportRenderColumns = { version: number; body_blocks: unknown; toc: unknown };

export async function getReportRenderColumns(
	repo: RepoClient,
	reportId: string
): Promise<{ data: ReportRenderColumns | null; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'reports')
		.select('version, body_blocks, toc')
		.eq('id', reportId)
		.is('archived_at', null);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.maybeSingle();
	if (error) return { data: null, error: error as Error };
	return { data: (data as ReportRenderColumns | null) ?? null, error: null };
}

/**
 * 읽기 경로 본문 읽기(DESIGN §3-10): 캐시가 없을 때 평문 대체(I-6), 또는 READ_RERENDER가 켜졌을 때 Q-6 재렌더용으로
 * **그 리포트 하나**의 body_md만 읽는다.
 * 소유자 필터·보관 제외는 getReportRenderColumns와 같다. version이 호출부 값과 다르면 null(그새 바뀐 리포트).
 */
export async function getReportBodyForRerender(
	repo: RepoClient,
	reportId: string,
	version: number
): Promise<{ data: string | null; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'reports')
		.select('version, body_md')
		.eq('id', reportId)
		.is('archived_at', null);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.maybeSingle();
	if (error) return { data: null, error: error as Error };
	const row = data as { version: number; body_md: unknown } | null;
	if (!row || row.version !== version || typeof row.body_md !== 'string') {
		return { data: null, error: null };
	}
	return { data: row.body_md, error: null };
}

export async function listJournalPage(
	repo: RepoClient,
	params: PageParams,
	filter?: Partial<JournalListFilter>
): Promise<{
	data: PageResult<Record<string, unknown>>;
	error: Error | null;
}> {
	const ownerId = requireOwnerId(repo);
	const run = (review: boolean) => {
		let q = fromRepo(repo, 'journal_entries')
			.select(JOURNAL_WEB_COLUMNS, { count: 'exact' })
			.is('archived_at', null);
		q = applyJournalFilter(q, filter, { review });
		q = withOwnerFilter(q, ownerId);
		const pageQ = q
			.order('entry_date', { ascending: false })
			.range(params.offset, params.offset + params.limit - 1);
		// 건수는 쪽 목록과 같은 요청으로 받는다(필터 탭 지연 한 왕복 줄임 — 건수 전용 요청 없음).
		return listWithCount<Record<string, unknown>>(pageQ, () => {
			let countQ = fromRepo(repo, 'journal_entries').select('id', { count: 'exact', head: true });
			countQ = withOwnerFilter(countQ, ownerId).is('archived_at', null);
			return applyJournalFilter(countQ, filter, { review });
		});
	};
	let res = await run(true);
	// B11: 검색어가 복기 본문(review_md)도 보는데, 그 칸이 아직 없는 DB(마이그레이션 전)면 복기 검색만 빼고 다시
	if (res.error && filter?.q && isReviewSchemaMissing(res.error)) res = await run(false);
	if (res.error) return { data: toPageResult([], 0, params), error: res.error };
	return { data: toPageResult(res.rows, res.count, params), error: null };
}

/** Re-export fixture helper for tests that still use status arrays. */
export { countPending };
