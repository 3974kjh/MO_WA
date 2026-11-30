/**
 * IP-1 투자 원칙 읽기(사용자 세션 RLS, owner 조건 강제). **쓰기 경로 없음** — principles 행은 사용자 소유이고
 * 개정은 principle_proposals 승인(RPC)으로만 새 버전이 생긴다(R-PERM-15).
 */
import { PRINCIPLES_KEY } from '$lib/principles/clauses';
import type { PrincipleVersionMeta } from '$lib/principles/versions';
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

type Res<T> = Promise<{ data: T; error: Error | null }>;

/** 버전 목록 상한(개정 이력이 이보다 많아지면 페이지를 나눈다 — 지금 2건) */
export const PRINCIPLE_VERSION_LIMIT = 100;

/**
 * 보관 안 된 published 원칙(slug=trading-rules) 판 목록 — **메타만**(review Info-1: 원문은 필요한 판만 getPrincipleBodies로).
 */
export async function listPrincipleVersions(repo: RepoClient): Res<PrincipleVersionMeta[]> {
	let q = fromRepo(repo, 'reports')
		.select('id, title, report_date, version, summary, updated_at')
		.eq('kind', PRINCIPLES_KEY.kind)
		.eq('slug', PRINCIPLES_KEY.slug)
		.eq('status', 'published')
		.is('archived_at', null);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q
		.order('report_date', { ascending: false })
		.order('updated_at', { ascending: false })
		.limit(PRINCIPLE_VERSION_LIMIT);
	return { data: (data ?? []) as PrincipleVersionMeta[], error: error as Error | null };
}

/** 한 번에 읽는 원문 수 상한(현행·선택·직전 + 부록 출처 후보) */
export const PRINCIPLE_BODY_LIMIT = 8;

/**
 * 지정한 판들의 원문(body_md) — **서버 계산 전용**(글자 수·'바뀜'·메모 줄 수·부록 출처 찾기). 화면 데이터에 싣지 않는다.
 * 같은 필터(principles·trading-rules·published·보관 제외·owner) + id 목록. 화면 본문은 렌더 캐시 경로(readBriefingBody).
 */
export async function getPrincipleBodies(
	repo: RepoClient,
	ids: readonly string[]
): Res<Array<{ id: string; body_md: string | null }>> {
	const want = [...new Set(ids)].slice(0, PRINCIPLE_BODY_LIMIT);
	if (!want.length) return { data: [], error: null };
	let q = fromRepo(repo, 'reports')
		.select('id, body_md')
		.eq('kind', PRINCIPLES_KEY.kind)
		.eq('slug', PRINCIPLES_KEY.slug)
		.eq('status', 'published')
		.is('archived_at', null)
		.in('id', want);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.limit(PRINCIPLE_BODY_LIMIT);
	return {
		data: (data ?? []) as Array<{ id: string; body_md: string | null }>,
		error: error as Error | null
	};
}
