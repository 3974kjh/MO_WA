/**
 * PPMB-49 일지 쓰기 참고 자료 읽기(사용자 세션 RLS, owner 조건 강제). **쓰기 경로 없음.**
 * 새 테이블·RPC·마이그레이션 없이 기존 테이블만 읽는다. 큰 칸(payload 전체·meta 전체)은 받지 않고
 * PostgREST JSON 경로로 필요한 조각만 고른다(서버 CPU·전송량).
 */
import { PRINCIPLES_KEY } from '$lib/principles/clauses';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { isMissingRelationError } from './stockProfiles.repo';

type Res<T> = Promise<{ data: T; error: Error | null }>;

/** 종목 하나의 최신 시세 1건 */
export async function getLatestQuote(
	repo: RepoClient,
	instrumentId: string
): Res<{ close: number; as_of: string; change_pct: number | null; currency: string } | null> {
	let q = fromRepo(repo, 'price_snapshots')
		.select('close, as_of, change_pct, currency')
		.eq('instrument_id', instrumentId)
		.order('as_of', { ascending: false })
		.limit(1);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	const row = (
		(data ?? []) as Array<{
			close: number;
			as_of: string;
			change_pct: number | null;
			currency: string;
		}>
	)[0];
	return { data: row ?? null, error: error as Error | null };
}

/** 종목 리포트(stock_profiles)의 매수 계획 조각만(payload->plan). 테이블이 없으면 없음과 같다. */
export async function getProfilePlan(
	repo: RepoClient,
	instrumentId: string
): Res<{ as_of: string; schema_version: number; plan: unknown } | null> {
	let q = fromRepo(repo, 'stock_profiles')
		.select('as_of, schema_version, plan:payload->plan')
		.eq('instrument_id', instrumentId);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	if (isMissingRelationError(error)) return { data: null, error: null };
	return {
		data: (data as { as_of: string; schema_version: number; plan: unknown } | null) ?? null,
		error: error as Error | null
	};
}

export type RefReportRow = {
	id: string;
	kind: string;
	slug: string;
	title: string;
	report_date: string;
	subtype: string | null;
};

/** 이 종목이 든 최근 리포트(원칙 제외, 보관 제외). 본문 없이. */
export async function listTickerReports(
	repo: RepoClient,
	ticker: string,
	limit: number
): Res<RefReportRow[]> {
	// PPMB-50: 종목 분석(매수 계획서 포함) 먼저, 그다음 그 밖의 리포트 — 각각 최신순 limit건을 받아 rankRefReports로 합친다
	const base = () => {
		let q = fromRepo(repo, 'reports')
			.select('id, kind, slug, title, report_date, subtype')
			.is('archived_at', null)
			.contains('tickers', [ticker]);
		q = withOwnerFilter(q, requireOwnerId(repo));
		return q;
	};
	const [eq, rest] = await Promise.all([
		base().eq('kind', 'equity_analysis').order('report_date', { ascending: false }).limit(limit),
		base()
			.neq('kind', 'equity_analysis')
			.neq('kind', PRINCIPLES_KEY.kind)
			.order('report_date', { ascending: false })
			.limit(limit)
	]);
	return {
		data: rankRefReports(
			[...((eq.data ?? []) as RefReportRow[]), ...((rest.data ?? []) as RefReportRow[])],
			limit
		),
		error: (eq.error ?? rest.error) as Error | null
	};
}

/** 리포트 추천 순서: 종목 분석(매수 계획서 포함) → 그 밖, 같은 묶음 안에서는 날짜 최신순. 같은 id는 한 번만. */
export function rankRefReports(rows: RefReportRow[], limit: number): RefReportRow[] {
	const seen = new Set<string>();
	const uniq = rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
	const pri = (r: RefReportRow) => (r.kind === 'equity_analysis' ? 0 : 1);
	return uniq
		.sort(
			(a, b) =>
				pri(a) - pri(b) ||
				(a.report_date < b.report_date ? 1 : a.report_date > b.report_date ? -1 : 0)
		)
		.slice(0, limit);
}

export type RefEquityRow = RefReportRow & {
	horizon: unknown;
	target_return_pct: unknown;
	stop_line: unknown;
	tranches: unknown;
	body_md: string | null;
};

/**
 * 이 종목의 최신 매수 계획서 1건과 최신 기업분석 1건(같은 행일 수 있음): meta의 계획서 조각 + 본문(구조 블록 읽기용).
 * 본문은 서버 계산에만 쓰고 응답에 싣지 않는다.
 */
export async function listTickerEquityDocs(repo: RepoClient, ticker: string): Res<RefEquityRow[]> {
	const cols =
		'id, kind, slug, title, report_date, subtype, horizon:meta->horizon, target_return_pct:meta->target_return_pct, stop_line:meta->stop_line, tranches:meta->tranches, body_md';
	const base = () => {
		let q = fromRepo(repo, 'reports')
			.select(cols)
			.eq('kind', 'equity_analysis')
			.is('archived_at', null)
			.contains('tickers', [ticker]);
		q = withOwnerFilter(q, requireOwnerId(repo));
		return q;
	};
	const [plan, any] = await Promise.all([
		base().eq('subtype', 'buy_plan').order('report_date', { ascending: false }).limit(1),
		base().order('report_date', { ascending: false }).limit(1)
	]);
	const rows = [...((plan.data ?? []) as unknown as RefEquityRow[])];
	for (const r of (any.data ?? []) as unknown as RefEquityRow[]) {
		if (!rows.some((x) => x.id === r.id)) rows.push(r);
	}
	return { data: rows, error: (plan.error ?? any.error) as Error | null };
}

/** 현행 원칙(가장 최근 published) 원문 1건 — 서버에서 이 종목 줄만 찾는 데 쓰고 원문은 싣지 않는다. */
export async function getCurrentPrincipleBody(
	repo: RepoClient
): Res<{ report_date: string; body_md: string | null } | null> {
	let q = fromRepo(repo, 'reports')
		.select('report_date, body_md')
		.eq('kind', PRINCIPLES_KEY.kind)
		.eq('slug', PRINCIPLES_KEY.slug)
		.eq('status', 'published')
		.is('archived_at', null);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q
		.order('report_date', { ascending: false })
		.order('updated_at', { ascending: false })
		.limit(1);
	const row = ((data ?? []) as Array<{ report_date: string; body_md: string | null }>)[0];
	return { data: row ?? null, error: error as Error | null };
}

/** 일지 종목 하나(보관 포함 — 기존 일지가 가리키는 보관 종목도 참고 자료는 보인다) */
export async function getJournalInstrument(
	repo: RepoClient,
	id: string
): Res<{ id: string; ticker: string; name: string; market: string; asset_type: string } | null> {
	let q = fromRepo(repo, 'instruments').select('id, ticker, name, market, asset_type').eq('id', id);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	return {
		data:
			(data as {
				id: string;
				ticker: string;
				name: string;
				market: string;
				asset_type: string;
			} | null) ?? null,
		error: error as Error | null
	};
}
