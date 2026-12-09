/**
 * t500 전체 자산 추이: portfolio_snapshots 읽기 + 사용자 세션(RLS)으로 오늘 1행 기록.
 * 보유(positions) 등 다른 표는 읽기만 하고 쓰지 않는다. 기록은 app_settings.asset_trend_recording = true 일 때만.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';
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
