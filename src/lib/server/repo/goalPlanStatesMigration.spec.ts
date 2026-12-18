import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const BASE = resolve('supabase/migrations/20261223090000_goal_plan_states');
const file = (ext: '.sql' | '.rollback.sql.txt') => readFileSync(BASE + ext);
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const code = (s: string) =>
	s
		.split('\n')
		.map((l) => l.replace(/--.*$/, ''))
		.join('\n')
		.toLowerCase();

describe('G14b migration 20261223090000_goal_plan_states', () => {
	it('pins sha256 of migration and rollback files', () => {
		expect(sha256(file('.sql'))).toBe(
			'2b40e909065f08e508c82474a461848a4d8bd088cbdec08c0189b5d5d8def0b3'
		);
		expect(sha256(file('.rollback.sql.txt'))).toBe(
			'36f575698be02e2aa132e15f5aa56c344a99ecf73ff8f0c31d1ff18739bbf8cb'
		);
	});

	it('enforces 4 states, single tracking index, AI auto-review trigger, and security invariants', () => {
		const sql = code(file('.sql').toString('utf8'));
		expect(sql).toContain(
			"status in ('inactive', 'pending_review', 'reviewed', 'tracking', 'archived')"
		);
		expect(sql).toContain('goal_plans_one_tracking_idx');
		expect(sql).toContain('ai_reviewed_version');
		expect(sql).toContain('goal_plan_checks_before_insert');
		expect(sql).toContain('goal_plan_checks_after_insert');
		expect(sql).toContain('activate_goal_plan_tracking');
		expect(sql).toContain(
			'grant execute on function public.activate_goal_plan_tracking(uuid) to authenticated'
		);
		expect(sql).toContain(
			'revoke execute on function public.activate_goal_plan_tracking(uuid) from anon, service_role'
		);
		expect(sql.match(/set search_path = public, pg_temp/g)).toHaveLength(5);
		expect(sql).not.toMatch(/\b(delete from|truncate|drop table)\b/);
	});

	it('rollback restores G10 state without deleting data', () => {
		const rb = code(file('.rollback.sql.txt').toString('utf8'));
		expect(rb).toContain('drop function if exists public.activate_goal_plan_tracking(uuid)');
		expect(rb).toContain('drop index if exists public.goal_plans_one_tracking_idx');
		expect(rb).toContain('goal_plans_one_active_idx');
		expect(rb).not.toMatch(/\b(delete from|truncate|drop table)\b/);
	});
});
