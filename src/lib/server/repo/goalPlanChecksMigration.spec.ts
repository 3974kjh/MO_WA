/**
 * G6 마이그레이션 파일 고정(DB 없이): 승인 대상과 바이트 단위로 같아야 한다(sha256 고정). 새 표 goal_plan_checks 하나만 만들고
 * 기존 표는 바꾸지 않는다(G5 표는 service_role 권한만 select로 줄임). 롤백은 그 표와 함수만 지운다.
 * 실제 DB 왕복(PG17, G5 위에 적용)은 /workspace/mowa-goal/g6-pg/roundtrip.sh.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../../supabase/migrations/', import.meta.url);
const file = (n: string) => readFileSync(new URL('20261221090000_goal_plan_checks' + n, dir));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const code = (s: string) =>
	s
		.split('\n')
		.map((l) => l.replace(/--.*$/, ''))
		.join('\n')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();

/** 사용자 승인 대상 해시(G6 보고서에 같은 값) */
const APPROVED_SQL_SHA256 = '637cc87ed8363650c6fbb0eb14c3c0c1b2523f136c608bc5d056e2f1b79e4dc9';
const APPROVED_ROLLBACK_SHA256 = 'd8fd005d270b9bcd44347349aa17608aa703e4ca7c7989c8fbbf5798d540b26b';

describe('G6 goal_plan_checks 마이그레이션 파일', () => {
	it('승인 대상과 바이트 단위로 같다(sha256 고정)', () => {
		expect(sha(file('.sql'))).toBe(APPROVED_SQL_SHA256);
		expect(sha(file('.rollback.sql.txt'))).toBe(APPROVED_ROLLBACK_SHA256);
	});
	it('새 표 하나만, 기존 표 alter·쓰기 없음', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.match(/create table/g)).toHaveLength(1);
		expect(sql).toContain('create table if not exists public.goal_plan_checks (');
		expect(sql).not.toMatch(/\balter table (?!public\.goal_plan_checks )/);
		expect(sql).not.toMatch(/\b(delete from|truncate|drop table|update public|insert into)\b/);
		for (const t of ['positions', 'journal_entries', 'instruments', 'reports', 'decisions'])
			expect(sql).not.toMatch(new RegExp('public\\.' + t + '\\b'));
		expect(sql).toContain('references public.goal_plans (owner_id, id) on delete cascade');
		expect(sql).toContain('constraint goal_plan_checks_owner_ref unique (owner_id, client_ref)');
		expect(sql).toContain('octet_length(result::text) <= 8192');
	});
	it('권한: 화면은 자기 행 읽기만, 봇(service_role)은 읽기·추가만, 수정·삭제 없음, G5 표는 service_role 읽기만', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.match(/enable row level security/g)).toHaveLength(1);
		expect(sql.match(/create policy/g)).toHaveLength(1);
		expect(sql).toContain('for select to authenticated using (owner_id = auth.uid())');
		expect(sql).toContain('grant select on public.goal_plan_checks to authenticated;');
		expect(sql).toContain('grant select, insert on public.goal_plan_checks to service_role;');
		expect(sql).not.toMatch(/grant [^;]*\b(update|delete|all)\b/);
		expect(sql).toContain('revoke all on public.goal_plans from service_role;');
		expect(sql).toContain('grant select on public.goal_plans to service_role;');
		expect(sql).toContain('execute function public.mowa_bot_row_guard()');
		expect(sql).toContain('execute function public.goal_plan_checks_append_only()');
		expect(sql).not.toContain('security definer');
		expect(sql.match(/revoke execute on function/g)).toHaveLength(3);
	});
	it('롤백: 표 하나와 함수 하나만 지운다', () => {
		const sql = code(file('.rollback.sql.txt').toString('utf8'));
		expect(sql.match(/drop table/g)).toHaveLength(1);
		expect(sql).toContain('drop table if exists public.goal_plan_checks;');
		expect(sql.match(/drop function/g)).toHaveLength(1);
		expect(sql).not.toMatch(/journal_entries|positions|public\.goal_plans\b/);
	});
});
