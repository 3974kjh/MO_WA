/**
 * 실제 Postgres 검증(일회용 로컬 클러스터 전용). BACKFILL_TEST_DATABASE_URL이 없으면 건너뛴다.
 * 루프백 + mowa_local_* DB만 허용. 마이그레이션(local-stack-up.mjs)을 적용한 DB에서
 * run.mjs를 자식 프로세스로 실행해 dry-run → write → 재실행(쓰기 0) → rollback 복원을 확인한다.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RENDERER_VERSION, reportCacheKey } from '$lib/server/markdown/cacheRead';
import {
	buildWriteTimeCachedRender,
	cachedRenderToDbColumns
} from '$lib/server/mcp/tools/cached-render';

const URL_ = process.env.BACKFILL_TEST_DATABASE_URL;
const OWNER = '00000000-0000-4000-8000-00000000b0f1';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MD = (n: number) =>
	`# A. 요약\n:::kpi\n기준 종가, 봇 추정치 포함\n- 수익률: +${n}%\n- 매수 신호가 아님\n:::\n## 점검 ${n}\n본문\n# B. 상세\n## 근거\n끝`;

function guard(u: string) {
	const p = new URL(u);
	if (!['127.0.0.1', 'localhost', '::1'].includes(p.hostname)) throw new Error('loopback only');
	if (!/^\/mowa_local_\w+$/.test(p.pathname)) throw new Error('mowa_local_* only');
	if (['55433', '55435', '55437', '55439'].includes(p.port)) throw new Error('reserved port');
}

describe.skipIf(!URL_)('backfill run.mjs on a throwaway local PG', () => {
	const db = new pg.Client({ connectionString: URL_ });
	const dir = mkdtempSync(join(tmpdir(), 'backfill-'));
	const snap = join(dir, 'snap.jsonl');
	const run = (...args: string[]) => {
		let out: string;
		let code = 0;
		try {
			out = execFileSync('node', [resolve('scripts/backfill-render-cache/run.mjs'), ...args], {
				env: { ...process.env, DATABASE_URL: URL_ },
				encoding: 'utf8'
			});
		} catch (e) {
			const err = e as { stdout: string; status: number };
			out = err.stdout;
			code = err.status;
		}
		const json = JSON.parse(out.slice(out.indexOf('{')));
		return { code, out, json };
	};
	const state = async () =>
		(
			await db.query(
				`select id::text, version, body_md, body_blocks, toc, updated_at from public.reports where owner_id = $1 order by id`,
				[OWNER]
			)
		).rows;
	let before: Record<string, unknown>[] = [];
	let revisions0 = 0;

	beforeAll(async () => {
		guard(URL_!);
		await db.connect();
		await db.query(`delete from public.reports where owner_id = $1`, [OWNER]);
		await db.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [OWNER]);
		const ins = async (n: number, body: string, extra = '') => {
			await db.query(
				`insert into public.reports (id, owner_id, kind, domain, slug, title, report_date, body_md${extra ? ', ' + extra.split('=')[0] : ''})
				 values ($1, $2, $3, $4, $5, $6, '2026-11-29', $7${extra ? ', ' + extra.split('=')[1] : ''})`,
				[id(n), OWNER, n === 3 ? 'principles' : 'strategy', 'macro', `bf-${n}`, `t${n}`, body]
			);
		};
		for (let n = 1; n <= 5; n++) await ins(n, MD(n));
		await ins(6, '# A\n' + '긴 줄 '.repeat(5000)); // 24KB 초과
		await ins(7, 'a'.repeat(210 * 1024)); // 렌더 불가(200KB 초과)
		await ins(8, MD(8), 'archived_at=now()'); // 보관: 대상 아님
		// 1~6, 8: 직전 렌더러(fe15-r4) 캐시. 5는 캐시 없음
		for (const n of [1, 2, 3, 4, 6, 8]) {
			const c = buildWriteTimeCachedRender({
				id: id(n),
				version: 1,
				body_md: n === 6 ? 'x' : MD(n)
			})!;
			const cols = cachedRenderToDbColumns({
				...c,
				key: reportCacheKey({ id: id(n), version: 1 }, {}, 'fe15-r4')
			});
			await db.query('select public.mowa_set_report_render_cache($1,$2,$3,$4)', [
				id(n),
				OWNER,
				cols.body_blocks,
				JSON.stringify(cols.toc)
			]);
		}
		before = await state();
		revisions0 = Number(
			(await db.query(`select count(*) from public.report_revisions where owner_id=$1`, [OWNER]))
				.rows[0].count
		);
	}, 60_000);
	afterAll(async () => {
		await db.query(`delete from public.reports where owner_id = $1`, [OWNER]).catch(() => {});
		await db.end();
	});

	it('1) dry-run: 대상 집계만, DB는 그대로(읽기 전용 세션)', () => {
		const r = run('--batch', '3');
		expect(r.json).toMatchObject({
			mode: 'dry-run',
			renderer: RENDERER_VERSION,
			written: 0,
			upToDate: 0
		});
		expect(r.json.targets).toBeGreaterThanOrEqual(6);
		expect(r.json.overRerenderLimit.ids).toContain(id(6));
		expect(r.json.failures).toContainEqual({ id: id(7), reason: 'render-fallback' });
		expect(r.code).toBe(1); // 실패 행이 있으면 종료 코드 1
		expect(r.out).not.toContain(OWNER);
		expect(r.out).not.toContain(URL_!);
	}, 60_000);
	it('1b) dry-run 뒤 행이 바뀌지 않았다', async () => {
		expect(await state()).toEqual(before);
	});
	it('2) write: 캐시 열만 새 키로, body_md·version·이력 그대로, 스냅샷 600', async () => {
		const r = run('--write', '--batch', '2', '--snapshot', snap);
		expect(r.json.written).toBe(r.json.targets);
		expect(r.json.written).toBeGreaterThanOrEqual(6);
		expect(statSync(snap).mode & 0o777).toBe(0o600);
		expect(readFileSync(snap, 'utf8')).not.toContain(OWNER);
		const after = await state();
		for (const row of after) {
			const b = before.find((x) => x.id === row.id)!;
			expect([row.body_md, row.version]).toEqual([b.body_md, b.version]);
			const key = (row.body_blocks as { key?: string } | null)?.key;
			if (row.id === id(7)) expect(row.body_blocks).toEqual(b.body_blocks);
			else if (row.id === id(8)) expect(key).toContain(':fe15-r4:');
			else
				expect(key).toBe(reportCacheKey({ id: row.id as string, version: row.version as number }));
		}
		const a1 = after.find((x) => x.id === id(1))!.body_blocks as { bodyBlocks: { a: string } };
		expect(a1.bodyBlocks.a).toContain('매수 신호가 아님');
		expect(a1.bodyBlocks.a).toContain('봇 추정치');
		const revs = Number(
			(await db.query(`select count(*) from public.report_revisions where owner_id=$1`, [OWNER]))
				.rows[0].count
		);
		expect(revs).toBe(revisions0);
	}, 60_000);
	it('3) 다시 돌리면 쓰기 0(멱등)', async () => {
		const mid = await state();
		const r = run('--write', '--snapshot', join(dir, 'snap2.jsonl'));
		expect(r.json).toMatchObject({ targets: 0, written: 0 });
		expect(await state()).toEqual(mid);
	}, 60_000);
	it('4) rollback: 직전 캐시 값으로 복원', async () => {
		const r = run('--rollback', snap);
		expect(r.code).toBe(0);
		expect(r.json).toMatchObject({ mode: 'rollback', skippedChanged: 0, missing: 0 });
		expect(r.json.restored).toBe(r.json.entries);
		const after = await state();
		for (const row of after) {
			const b = before.find((x) => x.id === row.id)!;
			expect([row.body_blocks, row.toc, row.body_md, row.version]).toEqual([
				b.body_blocks,
				b.toc,
				b.body_md,
				b.version
			]);
		}
	}, 60_000);
});
