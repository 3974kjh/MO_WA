/** B12 SQL 파일 모양 고정(DB 없이): 더하기만 하는 마이그레이션, 칸만 지우는 롤백, true만 채우는 백필, 읽기 전용 미리보기. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../../supabase/migrations/', import.meta.url);
const read = (name: string) =>
	readFileSync(new URL(`20261210130000_market_indicators_estimated${name}`, dir), 'utf8');
/** 주석(-- …)을 뺀 SQL */
const code = (s: string) =>
	s
		.split('\n')
		.map((l) => l.replace(/--.*$/, ''))
		.join('\n')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();

describe('B12 migration files', () => {
	it('마이그레이션: boolean null 허용·기본값 없음 칸 하나, if not exists, 값을 바꾸는 문장 없음', () => {
		const sql = code(read('.sql'));
		expect(sql).toContain(
			'alter table public.market_indicators add column if not exists estimated boolean;'
		);
		expect(sql).not.toMatch(/not null|default/);
		expect(sql).not.toMatch(/\b(update|delete|drop|truncate|insert|policy|grant|revoke|trigger)\b/);
	});
	it('롤백: 그 칸 하나만 if exists로 지운다', () => {
		expect(code(read('.rollback.sql.txt'))).toBe(
			'alter table public.market_indicators drop column if exists estimated;'
		);
	});
	it('백필: usdkrw 피드 행의 null만 true로 바꾸는 UPDATE 하나(false는 채우지 않는다)', () => {
		const sql = code(read('.backfill.sql.txt'));
		expect(sql.match(/\bupdate public\.market_indicators\b/g)).toHaveLength(1);
		expect(sql).toContain('set estimated = true');
		expect(sql).not.toMatch(/estimated = false|\bdelete\b|\bdrop\b|\binsert\b/);
		expect(sql).toContain('mi.estimated is null');
		expect(sql).toContain("mi.key = 'usdkrw'");
		expect(sql).toContain("mi.source = 'fm:daily-feed'");
		expect(sql).toContain("a.tool = 'submit_daily_market_feed'");
	});
	it('미리보기: 읽기 전용(SELECT뿐)이고 백필과 같은 판정 CTE를 쓴다', () => {
		const pv = code(read('.preview.sql.txt'));
		expect(pv).not.toMatch(/\b(update|delete|drop|insert|alter|create|truncate)\b/);
		const bf = code(read('.backfill.sql.txt'));
		const cte = (s: string) => s.slice(s.indexOf('with calls as'), s.indexOf('verdict as'));
		expect(cte(pv)).toBe(cte(bf));
	});
});
