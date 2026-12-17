/**
 * G7b 마이그레이션 파일 고정(DB 없이): 승인본과 바이트 단위로 같아야 한다(sha256 고정). 새 표 하나만 만들고
 * 보유 데이터(positions·journal_entries 등)를 건드리지 않으며, 롤백은 그 표만 지운다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../../supabase/migrations/', import.meta.url);
const file = (n: string) => readFileSync(new URL(`20261219090000_return_series${n}`, dir));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const code = (s: string) =>
	s
		.split('\n')
		.map((l) => l.replace(/--.*$/, ''))
		.join('\n')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();

/** 사용자 승인 대상으로 PM이 기록한 해시(초안 /workspace/mo_wa/plans/goal-g7b/ 와 같음) */
const APPROVED_SQL_SHA256 = 'e8682872908a931564fd4ef0ddb2032bc9752cec8c08db1bdec238b1532ca43e';
const APPROVED_ROLLBACK_SHA256 = 'b8df3fe8f90cb5dca2d0d1f13144ce33d5906f7d4c8cf20ccfafb970d1990eb2';

describe('G7b return_series 마이그레이션 파일', () => {
	it('승인본과 바이트 단위로 같다(sha256 고정)', () => {
		expect(sha(file('.sql'))).toBe(APPROVED_SQL_SHA256);
		expect(sha(file('.rollback.sql.txt'))).toBe(APPROVED_ROLLBACK_SHA256);
	});
	it('새 표 하나만: create table 1개, 다른 표에 대한 alter·insert·update·delete 없음', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql.match(/create table/g)).toHaveLength(1);
		expect(sql).toContain('create table if not exists public.return_series');
		expect(sql).not.toMatch(/\balter table (?!public\.return_series )/);
		expect(sql).not.toMatch(/\b(insert into|delete from|truncate|drop table|update public)\b/);
		for (const t of ['positions', 'journal_entries', 'instruments', 'reports', 'decisions'])
			expect(sql).not.toMatch(new RegExp(`public\\.${t}\\b`));
	});
	it('RLS: 주인 select만, authenticated 쓰기·anon 모두 없음, 봇 가드 트리거', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql).toContain('enable row level security');
		expect(sql.match(/create policy/g)).toHaveLength(1);
		expect(sql).toContain('for select to authenticated using (owner_id = auth.uid())');
		expect(sql).toContain('revoke all on public.return_series from anon;');
		expect(sql).toContain('grant select on public.return_series to authenticated;');
		expect(sql).not.toMatch(/grant (insert|update|delete|all)/);
		expect(sql).toContain('execute function public.mowa_bot_row_guard()');
		expect(sql).not.toContain('security definer');
	});
	it('롤백: return_series 표만 지운다', () => {
		const sql = code(file('.rollback.sql.txt').toString('utf8'));
		expect(sql.match(/drop table/g)).toHaveLength(1);
		expect(sql).toContain('drop table if exists public.return_series;');
	});
});
