/**
 * G5 마이그레이션 파일 고정(DB 없이): 승인 대상과 바이트 단위로 같아야 한다(sha256 고정). 새 표 두 개(goal_plans·goal_plan_revisions)만
 * 만들고 positions·journal_entries 등은 바꾸지 않는다(journal_entries는 FK 참조만). 롤백은 그 두 표와 함수만 지운다.
 * 실제 DB 왕복(PG17)은 /workspace/mowa-goal/g5-pg/roundtrip.sh.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../../supabase/migrations/', import.meta.url);
const file = (n: string) => readFileSync(new URL(`20261220090000_goal_plans${n}`, dir));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const code = (s: string) =>
	s
		.split('\n')
		.map((l) => l.replace(/--.*$/, ''))
		.join('\n')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();

/** 사용자 승인 대상 해시(G5 보고서에 같은 값) */
const APPROVED_SQL_SHA256 = 'fba15733a5f0a5a75ad5c3a0be8cbbda5efdb0d1af069d325af3f51c583b93d7';
const APPROVED_ROLLBACK_SHA256 = '399f27c895aa0abb879a4519cdf6600b684221af9a52f6478ae0b2917840188c';

describe('G5 goal_plans 마이그레이션 파일', () => {
	it('승인 대상과 바이트 단위로 같다(sha256 고정)', () => {
		expect(sha(file('.sql'))).toBe(APPROVED_SQL_SHA256);
		expect(sha(file('.rollback.sql.txt'))).toBe(APPROVED_ROLLBACK_SHA256);
	});
	it('새 표 두 개만, 기존 표 alter·쓰기 없음(journal_entries는 FK 참조만)', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.match(/create table/g)).toHaveLength(2);
		expect(sql).toContain('create table if not exists public.goal_plans (');
		expect(sql).toContain('create table if not exists public.goal_plan_revisions (');
		expect(sql).not.toMatch(/\balter table (?!public\.goal_plans |public\.goal_plan_revisions )/);
		expect(sql).not.toMatch(/\b(delete from|truncate|drop table|update public)\b/);
		const inserts = sql.match(/insert into [a-z_.]+/g) ?? [];
		expect(inserts.every((s) => s === 'insert into public.goal_plan_revisions')).toBe(true);
		for (const t of ['positions', 'instruments', 'reports', 'decisions'])
			expect(sql).not.toMatch(new RegExp(`public\\.${t}\\b`));
		expect(sql.match(/public\.journal_entries\b/g)).toHaveLength(1);
		expect(sql).toContain('references public.journal_entries(id) on delete set null');
	});
	it('권한: 주인만 읽기·만들기·고치기, 삭제 없음, revisions는 읽기만, anon 없음', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.match(/enable row level security/g)).toHaveLength(2);
		expect(sql.match(/create policy/g)).toHaveLength(4);
		expect(sql).toContain('revoke all on public.goal_plans from anon;');
		expect(sql).toContain('revoke all on public.goal_plan_revisions from anon;');
		expect(sql).toContain('grant select, insert, update on public.goal_plans to authenticated;');
		expect(sql).toContain('grant select on public.goal_plan_revisions to authenticated;');
		expect(sql).not.toMatch(/grant [^;]*\bdelete\b/);
		expect(sql).not.toMatch(/grant (all|[^;]*insert[^;]*on public\.goal_plan_revisions)/);
		expect(sql).toContain("where status = 'active'");
		expect(sql.match(/security definer/g)).toHaveLength(1);
		expect(sql).toContain('set search_path = public, pg_temp');
	});
	it('롤백: 두 표와 트리거 함수만 지운다', () => {
		const sql = code(file('.rollback.sql.txt').toString('utf8'));
		expect(sql.match(/drop table/g)).toHaveLength(2);
		expect(sql).toContain('drop table if exists public.goal_plan_revisions;');
		expect(sql).toContain('drop table if exists public.goal_plans;');
		expect(sql.match(/drop function/g)).toHaveLength(2);
		expect(sql).not.toMatch(/journal_entries|positions/);
	});
});
