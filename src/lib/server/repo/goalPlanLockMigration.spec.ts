/**
 * G10 마이그레이션 파일 고정(DB 없이): 승인 대상과 바이트 단위로 같아야 한다(sha256 고정).
 * goal_plans에 변경 칸 3개 + 트리거 함수 2개 교체 + goal_plan_checks에 화면용 thesis insert 권한·정책 하나.
 * journal_entries·positions 표 구조는 바꾸지 않는다(일지 행 추가는 트리거 안에서만, client_ref로 한 번).
 * 실제 DB 왕복(PG17, G5+G6 위에 적용)은 /workspace/mowa-goal/g10-pg/roundtrip.sh.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../../supabase/migrations/', import.meta.url);
const file = (n: string) => readFileSync(new URL('20261222090000_goal_plan_lock' + n, dir));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const code = (s: string) =>
	s
		.split('\n')
		.map((l) => l.replace(/--.*$/, ''))
		.join('\n')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();

/** 사용자 승인 대상 해시(G10 보고서에 같은 값) */
const APPROVED_SQL_SHA256 = '73372b134df406c0dd1151a035720df85af4437a9c37df45f6ec662a4f878d35';
const APPROVED_ROLLBACK_SHA256 = '0703edebc11e17987ae6f4a3ef35ba2bf1dfb20965941035d81e4c186a86e60d';

describe('G10 goal_plan_lock 마이그레이션 파일', () => {
	it('승인 대상과 바이트 단위로 같다(sha256 고정)', () => {
		expect(sha(file('.sql'))).toBe(APPROVED_SQL_SHA256);
		expect(sha(file('.rollback.sql.txt'))).toBe(APPROVED_ROLLBACK_SHA256);
	});
	it('앞 단계 확인 후 시작, 새 표 없음, goal_plans 칸 추가만, 기존 행 수정·삭제 없음', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.indexOf('g10 requires g5')).toBeLessThan(sql.indexOf('alter table'));
		expect(sql).not.toContain('create table');
		expect(sql).not.toMatch(/\balter table (?!public\.goal_plans )/);
		expect(sql).not.toMatch(/\b(delete from|truncate|drop table|drop column|update public)\b/);
		for (const t of ['positions', 'instruments', 'reports', 'decisions'])
			expect(sql).not.toMatch(new RegExp('public\\.' + t + '\\b'));
		expect(sql.match(/add column if not exists/g)).toHaveLength(3);
	});
	it('일지는 트리거 안에서 kind plan 한 건만(client_ref 충돌 시 추가 안 함), 수정 없음', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.match(/insert into public\.journal_entries/g)).toHaveLength(1);
		expect(sql).toContain('on conflict (owner_id, client_ref) do nothing');
		expect(sql).toContain("'plan'");
		expect(sql).not.toMatch(/update public\.journal_entries/);
		expect(sql).toContain('[r-goal-lock]');
	});
	it('권한: 화면 thesis insert는 정해진 칸만 + 본인·thesis·봇 아님 정책, update·delete 권한 없음, 함수 실행 권한 회수', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql).toContain(
			'grant insert (owner_id, plan_id, plan_version, as_of, kind, result, note, client_ref) on public.goal_plan_checks to authenticated'
		);
		expect(sql.match(/create policy/g)).toHaveLength(1);
		expect(sql).toMatch(/owner_id = auth\.uid\(\) and kind = 'thesis' and source_bot_id is null/);
		expect(sql).not.toMatch(/grant [^;]*\b(update|delete|all)\b/);
		expect(sql.match(/security definer/g)).toHaveLength(1);
		expect(sql.match(/revoke execute on function/g)).toHaveLength(2);
		expect(sql.match(/set search_path = public, pg_temp/g)).toHaveLength(2);
	});
	it('롤백: 정책·권한·함수 원복·칸 제거만(일지·변경 기록·점검 행은 남김)', () => {
		const sql = code(file('.rollback.sql.txt').toString('utf8'));
		expect(sql).toContain('drop policy if exists goal_plan_checks_owner_insert_thesis');
		expect(sql).toContain('revoke insert on public.goal_plan_checks from authenticated');
		expect(sql.match(/drop column if exists/g)).toHaveLength(3);
		expect(sql.match(/set search_path = public, pg_temp/g)).toHaveLength(2);
		expect(sql).not.toMatch(/\b(delete from|truncate|drop table)\b/);
	});
});
