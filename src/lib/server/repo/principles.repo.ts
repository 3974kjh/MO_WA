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

export type PrincipleVersionRow = PrincipleVersionMeta & { body_md: string | null };

/**
 * 보관 안 된 published 원칙(slug=trading-rules) 판 목록 + 원문(body_md). 원문은 **서버 계산 전용**
 * (글자 수·'바뀜'·개정 메모 줄 수·부록 출처 찾기) — 화면 데이터에 싣지 않는다. 화면 본문은 렌더 캐시 경로.
 */
export async function listPrincipleVersions(repo: RepoClient): Res<PrincipleVersionRow[]> {
	let q = fromRepo(repo, 'reports')
		.select('id, title, report_date, version, summary, updated_at, body_md')
		.eq('kind', PRINCIPLES_KEY.kind)
		.eq('slug', PRINCIPLES_KEY.slug)
		.eq('status', 'published')
		.is('archived_at', null);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q
		.order('report_date', { ascending: false })
		.order('updated_at', { ascending: false })
		.limit(PRINCIPLE_VERSION_LIMIT);
	return { data: (data ?? []) as PrincipleVersionRow[], error: error as Error | null };
}
