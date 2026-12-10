/**
 * B12 환율 '추정' 표시 칸(market_indicators.estimated) 읽기·쓰기.
 * - 배포 순서와 무관하게 안전: 칸이 아직 없으면(42703·PGRST204) 읽기는 missing:true로, 쓰기는 조용히 건너뛴다.
 *   부르는 쪽은 missing이거나 값이 null(모름)인 날을 예전처럼 피드 요약 메모(R-FEED-36)로 판단한다.
 * - 값의 뜻: true = 추정 / false = 추정 표시 없이 들어온 값(확정) / null·행 없음 = 모름.
 * - 모든 쿼리는 사용자(또는 봇 키) 세션의 owner 필터를 거친다.
 */
import { serverCreateStamps, type RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

/** 날짜 목록을 이 개수씩 끊어 묻는다(날짜당 1행이라 1,000행 한도에 걸리지 않음) */
export const FX_FLAG_DATES_PER_QUERY = 100;

type DbErr = { code?: string | null; message?: string | null } | null;

/** estimated 칸이 아직 없음(마이그레이션 전). 다른 칸이 없다는 오류와는 구분한다. */
export function isEstimatedColumnMissing(err: DbErr): boolean {
	if (!err) return false;
	const c = err.code ?? '';
	if (c !== '42703' && c !== 'PGRST204') return false;
	return /estimated/.test(err.message ?? '');
}

/**
 * 주어진 날짜들의 usdkrw 추정 표시. 행이 있고 칸에 true/false가 적힌 날만 맵에 들어간다
 * (null·행 없음은 '모름'이라 맵에 없다). 칸이 없으면 missing:true(맵은 빈 채).
 */
export async function readFxEstimatedFlags(
	repo: RepoClient,
	dates: readonly string[]
): Promise<{ data: Map<string, boolean>; missing: boolean; error: Error | null }> {
	const out = new Map<string, boolean>();
	const wanted = [...new Set(dates)].sort();
	if (wanted.length === 0) return { data: out, missing: false, error: null };
	const ownerId = requireOwnerId(repo);
	const chunks: string[][] = [];
	for (let i = 0; i < wanted.length; i += FX_FLAG_DATES_PER_QUERY)
		chunks.push(wanted.slice(i, i + FX_FLAG_DATES_PER_QUERY));
	const results = await Promise.all(
		chunks.map((chunk) => {
			let q = fromRepo(repo, 'market_indicators')
				.select('as_of, estimated')
				.eq('key', 'usdkrw')
				.in('as_of', chunk)
				.limit(chunk.length);
			q = withOwnerFilter(q, ownerId);
			return q;
		})
	);
	const asked = new Set(wanted);
	for (const { data, error } of results) {
		if (error) {
			if (isEstimatedColumnMissing(error)) return { data: new Map(), missing: true, error: null };
			return { data: new Map(), missing: false, error: error as Error };
		}
		for (const r of (data ?? []) as Array<{ as_of: string; estimated: unknown }>) {
			if (asked.has(r.as_of) && typeof r.estimated === 'boolean') out.set(r.as_of, r.estimated);
		}
	}
	return { data: out, missing: false, error: null };
}

/**
 * feed_id: 이 호출이 방금 값을 쓴 행(새 행·값이 바뀐 행)이면 그 feed_id. 있으면 UPDATE가 `feed_id = 이 값`인 행에만 적힌다 —
 * 그 사이 다른 호출이 값을 다시 덮어썼다면(경합) 늦게 도착한 표시가 남의 값 위에 적히지 않는다. 값이 그대로인 행(변경 없음에 추정 표시만 더하는 경우)은
 * 행의 feed_id가 옛 호출의 것이라 생략한다.
 */
export type FxFlagWrite = { as_of: string; estimated: boolean; feed_id?: string };

/**
 * 피드가 방금 쓴(또는 같은 값으로 다시 받은) usdkrw 행의 추정 표시를 적는다. 행마다 UPDATE 1번(보통 1건).
 * 이미 쓴 피드 값은 바꾸지 않고 estimated 칸만 건드린다(source_bot_id는 다른 봇 쓰기와 같이 호출 봇으로 찍는다). 칸이 없으면 조용히 건너뛴다(missing:true).
 * 실패해도 피드 자체는 성공이다: 값이 바뀐 행의 칸은 DB 트리거(b_market_indicators_estimated_guard)가 이미 null로 되돌려 놓았으므로
 * 읽는 쪽이 메모로 판단한다(트리거가 없는 DB라면 이 보장이 없다 — migration.sql 참고).
 */
export async function writeFxEstimatedFlags(
	repo: RepoClient,
	flags: readonly FxFlagWrite[]
): Promise<{ written: number; missing: boolean; error: Error | null }> {
	if (flags.length === 0) return { written: 0, missing: false, error: null };
	const ownerId = requireOwnerId(repo);
	const stamps = serverCreateStamps(repo.actor);
	const byDate = new Map<string, { estimated: boolean; feed_id?: string }>();
	// 같은 날짜가 둘이면 true가 이긴다(추정 표시는 지우지 않는다: B5 재리뷰 L-R1-1과 같은 규칙)
	for (const f of flags) {
		const prev = byDate.get(f.as_of);
		byDate.set(f.as_of, {
			estimated: (prev?.estimated ?? false) || f.estimated,
			feed_id: prev?.feed_id ?? f.feed_id
		});
	}
	const results = await Promise.all(
		[...byDate].map(async ([as_of, { estimated, feed_id }]) => {
			let q = fromRepo(repo, 'market_indicators')
				.update({ estimated, source_bot_id: stamps.source_bot_id })
				.eq('key', 'usdkrw')
				.eq('as_of', as_of);
			if (feed_id) q = q.eq('feed_id', feed_id);
			q = withOwnerFilter(q, ownerId);
			const { data, error } = await q.select('as_of');
			return { error, n: (data ?? []).length };
		})
	);
	let written = 0;
	for (const r of results) {
		if (r.error) {
			if (isEstimatedColumnMissing(r.error)) return { written: 0, missing: true, error: null };
			return { written, missing: false, error: r.error as Error };
		}
		written += r.n;
	}
	return { written, missing: false, error: null };
}
