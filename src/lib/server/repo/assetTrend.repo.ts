/**
 * t500 전체 자산 추이: portfolio_snapshots 읽기 + 사용자 세션(RLS)으로 오늘 1행 기록.
 * 보유(positions) 등 다른 표는 읽기만 하고 쓰지 않는다. 기록은 app_settings.asset_trend_recording = true 일 때만.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
import { serverCreateStamps } from './client';
import { upsertPortfolioSnapshot } from './market.repo';
import { TREND_MAX_POINTS, toTrendPoints, type TrendPoint } from '$lib/dashboard/assetTrend';

export const ASSET_TREND_SETTING_KEY = 'asset_trend_recording';

/** 원화 총 평가금액 기록(as_of 오름차순, 최근 TREND_MAX_POINTS개). 비어 있거나 0 이하 값은 버린다. */
export async function listPortfolioTrend(
	repo: RepoClient
): Promise<{ data: TrendPoint[]; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'portfolio_snapshots')
		.select('as_of, total_value')
		.eq('currency', 'KRW')
		.not('total_value', 'is', null)
		.order('as_of', { ascending: false })
		.limit(TREND_MAX_POINTS);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	return {
		data: toTrendPoints((data ?? []) as Array<{ as_of: unknown; total_value: unknown }>),
		error: null
	};
}

/** 자동 기록 스위치. 행이 없거나 못 읽으면 꺼짐(쓰지 않는 쪽이 기본). */
export async function isAssetTrendRecordingOn(repo: RepoClient): Promise<boolean> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'app_settings')
		.select('value')
		.eq('key', ASSET_TREND_SETTING_KEY)
		.limit(1);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.maybeSingle();
	if (error || !data) return false;
	return (data as { value: unknown }).value === true;
}

/** 오늘 총 평가금액 1행(같은 날은 덮어씀). */
export async function recordPortfolioTrendPoint(
	repo: RepoClient,
	row: { as_of: string; total_value: number; extra: Record<string, unknown> }
): Promise<{ error: Error | null }> {
	const res = await upsertPortfolioSnapshot(repo, { ...row, currency: 'KRW' });
	return { error: res.error };
}

/** 홈 백업 기록의 출처 표시(assetTrend.SNAPSHOT_SOURCE_HOME과 같은 값; repo는 $lib/dashboard를 값으로 가져오지 않는다) */
const HOME_SOURCE = 'web_home_view';

/**
 * 홈 백업 기록(B1 리뷰 L-1 경합 해소, 마이그레이션 없음). 피드 행은 절대 덮어쓰지 않는다.
 * ① 그날 행이 홈이 남긴 행(extra.source = web_home_view)일 때만 갱신 — 조건부 UPDATE라 그 사이 피드가 행을 바꿨으면
 *    (READ COMMITTED 재검사) 0행이 된다.
 * ② 갱신된 행이 없으면 INSERT … ON CONFLICT (owner_id, as_of) DO NOTHING — 그 사이 피드 행이 생겼으면 아무것도 안 한다.
 * 둘 다 사용자 세션(RLS: owner_id = auth.uid())의 기존 insert/update 정책 그대로. 피드는 계속 upsert로 덮어쓴다.
 */
export async function recordHomeTrendPoint(
	repo: RepoClient,
	row: { as_of: string; total_value: number; extra: Record<string, unknown> }
): Promise<{ written: boolean; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	const stamps = serverCreateStamps(repo.actor);
	const payload = {
		as_of: row.as_of,
		total_value: row.total_value,
		currency: 'KRW',
		extra: { ...row.extra, source: HOME_SOURCE },
		source_bot_id: stamps.source_bot_id
	};
	let upd = fromRepo(repo, 'portfolio_snapshots')
		.update({ total_value: payload.total_value, extra: payload.extra })
		.eq('as_of', row.as_of)
		.eq('currency', 'KRW')
		.eq('extra->>source', HOME_SOURCE);
	upd = withOwnerFilter(upd, ownerId);
	const u = await upd.select('id');
	if (u.error) return { written: false, error: u.error as Error };
	if (((u.data ?? []) as unknown[]).length > 0) return { written: true, error: null };
	const ins = await fromRepo(repo, 'portfolio_snapshots')
		.upsert(payload, { onConflict: 'owner_id,as_of', ignoreDuplicates: true })
		.select('id');
	if (ins.error) return { written: false, error: ins.error as Error };
	return { written: ((ins.data ?? []) as unknown[]).length > 0, error: null };
}

/**
 * 추정값 표시가 붙은 가격 행(B2 리뷰 M-1). 넘긴 (종목, 날짜) 쌍 중 price_snapshots.extra.feed_quality = 'estimated'인 것의
 * 키 `instrument_id|as_of` 집합. 홈 백업 기록은 보유 종목 최신가가 여기에 하나라도 있으면 기록하지 않는다.
 */
export async function listEstimatedPriceKeys(
	repo: RepoClient,
	pairs: ReadonlyArray<{ instrument_id: string; as_of: string }>
): Promise<{ data: Set<string>; error: Error | null }> {
	if (pairs.length === 0) return { data: new Set(), error: null };
	const ownerId = requireOwnerId(repo);
	const ids = [...new Set(pairs.map((p) => p.instrument_id))];
	const dates = [...new Set(pairs.map((p) => p.as_of))];
	let q = fromRepo(repo, 'price_snapshots')
		.select('instrument_id, as_of')
		.in('instrument_id', ids)
		.in('as_of', dates)
		.eq('extra->>feed_quality', 'estimated');
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q;
	if (error) return { data: new Set(), error: error as Error };
	const wanted = new Set(pairs.map((p) => `${p.instrument_id}|${p.as_of}`));
	const out = new Set<string>();
	for (const r of (data ?? []) as Array<{ instrument_id: string; as_of: string }>) {
		const k = `${r.instrument_id}|${r.as_of}`;
		if (wanted.has(k)) out.add(k);
	}
	return { data: out, error: null };
}

/** 한 날짜의 기록 1행(합계와 출처). 없거나 못 읽으면 null(쓰는 쪽은 "없음"으로 보고 진행하되 upsert라 안전). */
export async function getPortfolioTrendPointOn(
	repo: RepoClient,
	asOf: string
): Promise<{ data: { total: number; source: string | null } | null; error: Error | null }> {
	const ownerId = requireOwnerId(repo);
	let q = fromRepo(repo, 'portfolio_snapshots')
		.select('total_value, extra')
		.eq('currency', 'KRW')
		.eq('as_of', asOf)
		.limit(1);
	q = withOwnerFilter(q, ownerId);
	const { data, error } = await q.maybeSingle();
	if (error) return { data: null, error: error as Error };
	if (!data) return { data: null, error: null };
	const row = data as { total_value: unknown; extra: unknown };
	const total = row.total_value == null ? NaN : Number(row.total_value);
	const extra =
		row.extra && typeof row.extra === 'object' ? (row.extra as Record<string, unknown>) : {};
	return {
		data: {
			total: Number.isFinite(total) ? total : 0,
			source: typeof extra.source === 'string' ? extra.source : null
		},
		error: null
	};
}
