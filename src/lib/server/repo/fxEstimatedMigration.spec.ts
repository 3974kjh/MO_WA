/** B12(+B13·B14) SQL 파일 모양 고정(DB 없이): 칸 하나 + 낡은 표시 방지 트리거 하나뿐인 마이그레이션, 그것만 지우는 롤백, true만 채우는 백필, 읽기 전용 미리보기. */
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
	it('마이그레이션: boolean null 허용·기본값 없음 칸 하나 + 낡은 표시 방지 트리거 하나, 데이터를 바꾸는 문장 없음', () => {
		const sql = code(read('.sql'));
		expect(sql).toContain(
			'alter table public.market_indicators add column if not exists estimated boolean;'
		);
		expect(sql).not.toMatch(/not null|default/);
		expect(sql).not.toMatch(/\b(delete|drop table|truncate|insert|policy|grant)\b/);
		// update는 트리거 이벤트(before update)로만, drop은 멱등 재생성용 drop trigger if exists로만
		expect(sql.match(/\bupdate\b/g)).toHaveLength(1);
		expect(sql).toContain('before update on public.market_indicators for each row');
		expect(sql.match(/\bdrop\b/g)).toHaveLength(1);
		expect(sql).toContain(
			'drop trigger if exists b_market_indicators_estimated_guard on public.market_indicators;'
		);
		expect(sql.match(/create (or replace )?(trigger|function)/g)).toEqual([
			'create or replace function',
			'create trigger'
		]);
		// 값이 바뀌는데 같은 문장이 estimated를 쓰지 않으면 null (L-1)
		expect(sql).toContain(
			'if new.value is distinct from old.value and new.estimated is not distinct from old.estimated then new.estimated := null;'
		);
		// 일반 함수(SECURITY DEFINER 아님)·고정 search_path·실행 권한 회수
		expect(sql).not.toContain('security definer');
		expect(sql).toContain('set search_path = public, pg_temp');
		expect(sql).toContain(
			'revoke execute on function public.market_indicators_estimated_guard() from public, anon, authenticated;'
		);
	});
	it('롤백: 트리거·함수·칸만 if exists로 지운다(트리거 먼저)', () => {
		expect(code(read('.rollback.sql.txt'))).toBe(
			'drop trigger if exists b_market_indicators_estimated_guard on public.market_indicators; ' +
				'drop function if exists public.market_indicators_estimated_guard(); ' +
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
	it('미리보기: 읽기 전용(SELECT뿐)이고, 블록 넷(요약·목록·남는 날·깨진 메모만 있는 날) 모두 백필과 같은 calls·parsed·verdict를 쓴다', () => {
		const pv = code(read('.preview.sql.txt'));
		expect(pv).not.toMatch(/\b(update|delete|drop|insert|alter|create|truncate)\b/);
		const bf = code(read('.backfill.sql.txt'));
		const part = (s: string, from: string, to: string) => s.slice(s.indexOf(from), s.indexOf(to));
		const verdictEnd = 'group by mi.id, mi.owner_id, mi.as_of, mi.feed_id )';
		const blocksOf = (text: string) => [
			part(text, 'with calls as', 'parsed as'),
			part(text, 'parsed as', 'verdict as'),
			text.slice(text.indexOf('verdict as'), text.indexOf(verdictEnd) + verdictEnd.length)
		];
		const bfBlocks = blocksOf(bf);
		const blocks = pv.split('with calls as').slice(1);
		expect(blocks).toHaveLength(4);
		for (const b of blocks) expect(blocksOf('with calls as' + b)).toEqual(bfBlocks);
		expect(bfBlocks.every((x) => x.length > 100)).toBe(true);
	});
	it('백필의 결정 단계(어느 행을 true로 바꾸나)와 미리보기가 같은 조건을 센다', () => {
		const bf = code(read('.backfill.sql.txt'));
		const decide = bf.slice(bf.indexOf('update public.market_indicators mi'));
		expect(decide).toBe(
			'update public.market_indicators mi set estimated = true from verdict v where mi.id = v.id and v.writers >= 1 and v.all_sure and mi.estimated is null;'
		);
		const pv = code(read('.preview.sql.txt'));
		expect(pv).toContain(
			'(select count(*) from verdict where writers >= 1 and all_sure) as backfill_will_set_true'
		);
		expect(pv).toContain(
			'select as_of, feed_id from verdict where writers >= 1 and all_sure order by as_of;'
		);
	});
	it('B13: 깨진 메모는 건너뛰되(캐스트 오류로 멈추지 않는다) 그 호출이 쓴 usdkrw 행은 확정하지 않는다', () => {
		const bf = code(read('.backfill.sql.txt'));
		// 캐스트 전에 유효성 검사(CASE 안이라 검사가 먼저), 깨진 호출은 broken으로 표시
		expect(bf).toContain(
			"case when s36.m like '{\"v\":1,%' and pg_input_is_valid(s36.m, 'jsonb') then s36.m::jsonb end as note"
		);
		// B14 L-2: v1 메모로 읽을 수 없는 R-FEED-36은 모두 깨진 것(접두사 없음·메시지 없음·feed_id/feed_date 없음 포함)
		expect(bf).toContain(
			"case when s36.m like '{\"v\":1,%' and pg_input_is_valid(s36.m, 'jsonb') then not coalesce(jsonb_typeof(s36.m::jsonb -> 'feed_id') = 'string' and jsonb_typeof(s36.m::jsonb -> 'feed_date') = 'string', false) else true end as broken"
		);
		// 캐스트는 모두 유효성 검사를 통과한 CASE 가지 안에만 있다(note 1 + broken 2)
		expect(bf.match(/::jsonb/g)).toHaveLength(3);
		expect(bf).toContain('from calls where not broken )');
		// 깨진 호출이 그 행을 쓴 적이 있으면 all_sure가 거짓
		expect(bf).toContain(
			"(coalesce(bool_and(p.sure), false) and not exists (select 1 from calls c where c.broken and c.owner_id = mi.owner_id and ('usdkrw:' || mi.as_of::text) = any (c.fx_ids))) as all_sure"
		);
		// 미리보기도 몇 건을 건너뛰는지 보여 준다
		expect(code(read('.preview.sql.txt'))).toContain(
			'(select count(*) from calls where broken) as skipped_broken_memo_calls'
		);
	});
	it('B14: 미리보기가 불가능한 feed_date에서 멈추지 않고(L-1), 깨진 메모만 있는 날을 [4]로 나열한다(L-3)', () => {
		const pv = code(read('.preview.sql.txt'));
		expect(
			pv.match(
				/case when p\.feed_date ~ '\^\[0-9\]\{4\}-\[0-9\]\{2\}-\[0-9\]\{2\}\$' and pg_input_is_valid\(p\.feed_date, 'date'\) then p\.feed_date::date end as as_of/g
			)
		).toHaveLength(2);
		expect(pv).toContain(
			'only_broken as ( select b.* from broken_days b where not exists (select 1 from parsed p'
		);
		expect(pv).toContain('array_agg(distinct o.audit_id order by o.audit_id) as audit_ids');
		// 소유자 ID는 내보내지 않는다
		expect(pv.slice(pv.lastIndexOf('select o.as_of'))).not.toContain('owner_id,');
	});
	it('B13: 미리보기의 남는 날 이유가 세분된다(ambiguous 하나로 뭉치지 않는다)', () => {
		const pv = code(read('.preview.sql.txt'));
		for (const r of [
			'no_row',
			'manual_or_no_feed_id',
			'broken_note',
			'no_audit_evidence',
			'corrected_other_day',
			'unmarked_writer',
			'multiple_marks',
			'unchanged_or_rejected',
			'multi_row_call',
			'ambiguous_other'
		])
			expect(pv).toMatch(new RegExp(`(then|else) '${r}'`));
		// 이유 단계는 미리보기 전용이고 백필에는 없다
		expect(code(read('.backfill.sql.txt'))).not.toContain('row_why');
	});
	it('미리보기 [1]·[3]의 "메모는 추정인데 남는 날"은 메모가 표시한 날에서 출발해 소유자·날짜로 이어 붙인다(feed_id 조건 없음; L-2)', () => {
		const pv = code(read('.preview.sql.txt'));
		expect(pv).toContain('memo_days as ( select distinct p.owner_id,');
		expect(pv).toContain('from parsed p where p.memo_est');
		expect(pv).toContain(
			"left join public.market_indicators mi on mi.owner_id = d.owner_id and mi.key = 'usdkrw' and mi.as_of = d.as_of"
		);
		expect(pv).toContain('left join verdict v on v.id = mi.id');
		// 마지막으로 쓴 호출의 feed_id로 묶던 옛 조인이 남아 있지 않다
		expect(pv).not.toMatch(/p\.feed_id = v\.feed_id/);
		expect(pv).toContain('as memo_marked_but_left_null');
	});
});
