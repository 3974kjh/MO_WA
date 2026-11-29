/**
 * 실제 Postgres 검증(일회용 로컬 클러스터 전용). BACKFILL_TEST_DATABASE_URL이 없으면 건너뛴다.
 * 루프백 + mowa_local_* DB + 예약 포트(55433/55435/55437/55439) 아님만 허용. 마이그레이션(local-stack-up.mjs)을 적용한 DB에서
 * - run.mjs를 자식 프로세스로 실행해 dry-run → write → 재실행(쓰기 0) → rollback 복원
 * - 코드 리뷰 M-3: 읽기와 쓰기 사이에 upsert(v2)가 끼어들면 덮지 않고 건너뜀(순서 끼워 넣기 + 실제 행 잠금 대기)
 * 을 확인한다. 판정은 이 파일이 만든 행(OWNER)으로만 한다(N-8: DB에 다른 행이 있어도 된다).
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
import { pgStore, runBackfill, runRollback, storedKey, type SnapshotEntry } from './core';

const URL_ = process.env.BACKFILL_TEST_DATABASE_URL;
const OWNER = '00000000-0000-4000-8000-00000000b0f1';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOISE = '00000000-0000-4000-8000-00000000b0f2';
const FIXTURE = [1, 2, 3, 4, 5, 6, 7, 8].map(id);
const MD = (n: number) =>
	`# A. 요약\n:::kpi\n기준 종가, 봇 추정치 포함\n- 수익률: +${n}%\n- 매수 신호가 아님\n:::\n## 점검 ${n}\n본문\n# B. 상세\n## 근거\n끝`;

function guard(u: string) {
	const p = new URL(u);
	if (!['127.0.0.1', 'localhost', '::1'].includes(p.hostname)) throw new Error('loopback only');
	if (!/^\/mowa_local_\w+$/.test(p.pathname)) throw new Error('mowa_local_* only');
	if (['55433', '55435', '55437', '55439'].includes(p.port)) throw new Error('reserved port');
}

describe.skipIf(!URL_)('backfill on a throwaway local PG', () => {
	const db = new pg.Client({ connectionString: URL_ });
	const live = new pg.Client({ connectionString: URL_ }); // upsert_report 역할(다른 연결)
	const dir = mkdtempSync(join(tmpdir(), 'backfill-'));
	const snap = join(dir, 'snap.jsonl');
	const run = (...args: string[]) => {
		let out: string;
		let code = 0;
		try {
			out = execFileSync(
				'node',
				[resolve('scripts/backfill-render-cache/run.mjs'), '--verbose', ...args],
				{ env: { ...process.env, DATABASE_URL: URL_ }, encoding: 'utf8' }
			);
		} catch (e) {
			const err = e as { stdout: string; status: number };
			out = err.stdout;
			code = err.status;
		}
		const json = JSON.parse(out.slice(out.indexOf('\n{') + 1));
		const targets = [...out.matchAll(/^\[backfill\] target (\S+)/gm)].map((m) => m[1]);
		return { code, out, json, targets };
	};
	const mine = (ids: string[]) => ids.filter((x) => FIXTURE.includes(x)).sort();
	const state = async () =>
		(
			await db.query(
				`select id::text, version, body_md, body_blocks, toc, updated_at from public.reports where owner_id = $1 order by id`,
				[OWNER]
			)
		).rows;
	const revisions = async () =>
		Number(
			(await db.query(`select count(*) from public.report_revisions where owner_id=$1`, [OWNER]))
				.rows[0].count
		);
	/** upsert_report가 하는 일: body_md 수정(트리거가 version+1) → 새 version 캐시를 RPC로 */
	const upsert = async (c: pg.Client, rid: string, body: string, commit = true) => {
		await c.query('begin');
		const { rows } = await c.query(
			`update public.reports set body_md = $2 where id = $1 returning version`,
			[rid, body]
		);
		const v = rows[0].version as number;
		const cols = cachedRenderToDbColumns(
			buildWriteTimeCachedRender({ id: rid, version: v, body_md: body })!
		);
		await c.query('select public.mowa_set_report_render_cache($1,$2,$3,$4)', [
			rid,
			OWNER,
			cols.body_blocks,
			JSON.stringify(cols.toc)
		]);
		if (commit) await c.query('commit');
		return v;
	};
	/** 일회용 DB에서만: 이력 불변 트리거를 잠깐 끄고 이 픽스처 행만 지운다 */
	async function wipe() {
		await db.query(`set session_replication_role = replica`);
		try {
			await db.query(`delete from public.report_revisions where owner_id = $1`, [OWNER]);
			await db.query(`delete from public.reports where owner_id = $1`, [OWNER]);
		} finally {
			await db.query(`set session_replication_role = origin`);
		}
	}
	async function seed() {
		await wipe();
		await db.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [OWNER]);
		const ins = (n: number, body: string, archived = false) =>
			db.query(
				`insert into public.reports (id, owner_id, kind, domain, slug, title, report_date, body_md, archived_at)
				 values ($1, $2, $3, 'macro', $4, $5, '2026-11-29', $6, $7)`,
				[
					id(n),
					OWNER,
					n === 3 ? 'principles' : 'strategy',
					`bf-${n}`,
					`t${n}`,
					body,
					archived ? new Date() : null
				]
			);
		for (let n = 1; n <= 5; n++) await ins(n, MD(n));
		await ins(6, '# A\n' + '긴 줄 '.repeat(5000)); // 24KB 초과
		await ins(7, 'a'.repeat(210 * 1024)); // 200KB 초과
		await ins(8, MD(8), true); // 보관: 대상 아님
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
	}
	let before: Record<string, unknown>[] = [];
	let revisions0 = 0;

	beforeAll(async () => {
		guard(URL_!);
		await db.connect();
		await live.connect();
		// N-8: 다른 소유자 행이 DB에 있어도 판정은 이 픽스처로만(잡음 행 2개: 최신 캐시 1, 캐시 없음 1)
		await db.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [NOISE]);
		for (const n of [901, 902]) {
			await db.query(
				`insert into public.reports (id, owner_id, kind, domain, slug, title, report_date, body_md)
				 values ($1, $2, 'strategy', 'macro', $3, 'noise', '2026-11-28', $4) on conflict (id) do nothing`,
				[id(n), NOISE, `noise-${n}`, MD(n)]
			);
		}
		await seed();
		before = await state();
		revisions0 = await revisions();
	}, 60_000);
	afterAll(async () => {
		await wipe().catch(() => {});
		await db.end();
		await live.end();
	});

	describe('run.mjs 4단계', () => {
		it('1) dry-run: 대상 집계만, 200KB 초과는 건너뜀(종료 0), DB 그대로', async () => {
			const r = run('--batch', '3');
			expect(r.code).toBe(0);
			expect(r.json).toMatchObject({ mode: 'dry-run', renderer: RENDERER_VERSION, written: 0 });
			expect(mine(r.targets)).toEqual([1, 2, 3, 4, 5, 6].map(id));
			expect(r.json.overRerenderLimit.ids).toContain(id(6));
			expect(r.json.skippedTooLarge.ids).toContain(id(7));
			expect(r.json.failures.map((f: { id: string }) => f.id)).not.toContain(id(7));
			expect(r.out).not.toContain(OWNER);
			expect(r.out).not.toContain(URL_!);
			expect(await state()).toEqual(before);
		}, 60_000);
		it('2) write: 캐시 열만 새 키로, body_md·version·이력 그대로, 스냅샷 600', async () => {
			const r = run('--write', '--batch', '2', '--snapshot', snap);
			expect(r.code).toBe(0);
			expect(mine(r.targets)).toEqual([1, 2, 3, 4, 5, 6].map(id));
			expect(statSync(snap).mode & 0o777).toBe(0o600);
			expect(readFileSync(snap, 'utf8')).not.toContain(OWNER);
			const after = await state();
			for (const row of after) {
				const b = before.find((x) => x.id === row.id)!;
				expect([row.body_md, row.version]).toEqual([b.body_md, b.version]);
				const key = storedKey(row.body_blocks);
				if (row.id === id(7)) expect(row.body_blocks).toEqual(b.body_blocks);
				else if (row.id === id(8)) expect(key).toContain(':fe15-r4:');
				else
					expect(key).toBe(
						reportCacheKey({ id: row.id as string, version: row.version as number })
					);
			}
			const a1 = after.find((x) => x.id === id(1))!.body_blocks as { bodyBlocks: { a: string } };
			expect(a1.bodyBlocks.a).toContain('매수 신호가 아님');
			expect(a1.bodyBlocks.a).toContain('봇 추정치');
			expect(await revisions()).toBe(revisions0);
		}, 60_000);
		it('3) 다시 돌리면 이 픽스처 행은 쓰기 0(멱등)', async () => {
			const mid = await state();
			const r = run('--write', '--snapshot', join(dir, 'snap2.jsonl'));
			expect(mine(r.targets)).toEqual([]);
			expect(await state()).toEqual(mid);
		}, 60_000);
		it('4) rollback: 직전 캐시 값으로 복원(두 스냅샷 폴더째)', async () => {
			const r = run('--rollback', dir);
			expect(r.code).toBe(0);
			expect(r.json).toMatchObject({ mode: 'rollback', skippedChanged: 0, missing: 0 });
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

	describe('M-3 동시 upsert', () => {
		it('끼워 넣기: 백필이 v1을 읽은 뒤·쓰기 전에 v2 upsert → 백필은 건너뛰고 v2 캐시가 남는다', async () => {
			await seed();
			const store = pgStore(db);
			const list = store.listBatch.bind(store);
			let v2 = 0;
			store.listBatch = async (a, l) => {
				const rows = await list(a, l);
				if (rows.some((r) => r.id === id(2)) && !v2)
					v2 = await upsert(live, id(2), MD(2) + '\n추가');
				return rows;
			};
			const snaps: SnapshotEntry[] = [];
			const s = await runBackfill(
				store,
				{ append: async (e) => void snaps.push(...e) },
				{ write: true }
			);
			expect(v2).toBe(2);
			expect(s.skippedChanged.ids).toEqual([id(2)]);
			const row = (await state()).find((x) => x.id === id(2))!;
			expect(row.version).toBe(2);
			expect(storedKey(row.body_blocks)).toBe(reportCacheKey({ id: id(2), version: 2 }));
			expect(storedKey((await state()).find((x) => x.id === id(1))!.body_blocks)).toBe(
				reportCacheKey({ id: id(1), version: 1 })
			);
			// rollback도 같은 확인: 2는 v2라 건너뜀, 나머지는 복원
			const rb = await runRollback(store, snaps);
			expect(rb.skippedChanged).toBe(1);
			const after = await state();
			expect(storedKey(after.find((x) => x.id === id(2))!.body_blocks)).toBe(
				reportCacheKey({ id: id(2), version: 2 })
			);
			expect(storedKey(after.find((x) => x.id === id(1))!.body_blocks)).toContain(':fe15-r4:');
		}, 60_000);
		it('행 잠금: upsert 트랜잭션이 열려 있으면 백필 쓰기는 기다렸다가, 커밋 뒤 바뀐 것을 보고 건너뛴다', async () => {
			await seed();
			const store = pgStore(db);
			const [row] = (await store.listBatch(id(3), 1)).filter((r) => r.id === id(4));
			expect(row?.version).toBe(1);
			const cols = cachedRenderToDbColumns(
				buildWriteTimeCachedRender({ id: row.id, version: 1, body_md: row.body_md! })!
			);
			await upsert(live, id(4), MD(4) + '\n동시', false); // 아직 커밋 안 함(행 잠금 보유)
			let settled = false;
			const p = store
				.writeCacheIf(
					id(4),
					{ kind: 'unchanged', version: 1, bodyBlocks: row.body_blocks },
					cols.body_blocks,
					cols.toc
				)
				.finally(() => (settled = true));
			await new Promise((r) => setTimeout(r, 400));
			expect(settled).toBe(false); // for update 대기 중
			await live.query('commit');
			expect(await p).toBe('changed');
			const now = (await state()).find((x) => x.id === id(4))!;
			expect(now.version).toBe(2);
			expect(storedKey(now.body_blocks)).toBe(reportCacheKey({ id: id(4), version: 2 }));
		}, 60_000);
	});
});
