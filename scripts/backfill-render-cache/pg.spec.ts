/**
 * 실제 Postgres 검증(일회용 로컬 클러스터 전용). BACKFILL_TEST_DATABASE_URL이 없으면 건너뛴다.
 * 루프백 + mowa_local_* DB + 예약 포트(55433/55435/55437/55439) 아님만 허용. 마이그레이션(local-stack-up.mjs)을 적용한 DB에서
 * - run.mjs를 자식 프로세스로 실행해 dry-run → write → 재실행(쓰기 0) → rollback 복원
 * - 코드 리뷰 M-3: 읽기와 쓰기 사이에 upsert(v2)가 끼어들면 덮지 않고 건너뜀(순서 끼워 넣기 + 실제 행 잠금 대기)
 * - PM·Nit-11/12: 백필·rollback 전후로 updated_at이 그대로이고 같은 날짜 '최신' 순서가 바뀌지 않음
 * 을 확인한다. 판정은 이 파일이 만든 행(OWNER)으로만 한다(N-8).
 *
 * **빈 일회용 DB 전용(Nit-13)**: run.mjs --write/--rollback은 DB의 모든 보관 안 된 리포트를 대상으로 하므로,
 * 이 파일이 만든 행(OWNER·NOISE) 말고 다른 리포트가 있으면 beforeAll에서 멈춘다(다른 데이터를 건드리지 않게).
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
				`select id::text, version, body_md, body_blocks, toc, updated_at, updated_at::text as u from public.reports where owner_id = $1 order by id`,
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
	/**
	 * I-11: 끝나면 이 파일이 넣은 것을 모두 지운다 — OWNER·NOISE의 리포트·이력(불변 트리거 때문에 replica로) 다음
	 * 두 auth.users 행(origin으로, 다른 표의 on delete cascade가 돈다). 성공한 실행 뒤에도 빈 DB로 돌아간다.
	 */
	async function cleanupAll() {
		const ids = [OWNER, NOISE];
		await db.query(`set session_replication_role = replica`);
		try {
			await db.query(`delete from public.report_revisions where owner_id = any($1::uuid[])`, [ids]);
			await db.query(`delete from public.reports where owner_id = any($1::uuid[])`, [ids]);
		} finally {
			await db.query(`set session_replication_role = origin`);
		}
		await db.query(`delete from auth.users where id = any($1::uuid[])`, [ids]);
	}
	/** public 표 중 owner_id·user_id 열에 OWNER·NOISE가 남은 표와 행 수 */
	async function leftovers() {
		const { rows: cols } = await db.query(
			`select table_name, column_name from information_schema.columns
			 where table_schema = 'public' and column_name in ('owner_id', 'user_id') and data_type = 'uuid'`
		);
		const out: Record<string, number> = {};
		for (const c of cols) {
			const { rows } = await db.query(
				`select count(*)::int as n from public.${pg.escapeIdentifier(c.table_name)} where ${pg.escapeIdentifier(c.column_name)} = any($1::uuid[])`,
				[[OWNER, NOISE]]
			);
			if (rows[0].n > 0) out[c.table_name] = rows[0].n;
		}
		const u = await db.query(
			`select count(*)::int as n from auth.users where id = any($1::uuid[])`,
			[[OWNER, NOISE]]
		);
		if (u.rows[0].n > 0) out['auth.users'] = u.rows[0].n;
		return out;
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
		// 같은 날짜(2026-11-29) 행들의 updated_at을 id 순서와 다르게 고정한다(트리거를 끄고). '최신' 순서 검사용
		await db.query(`set session_replication_role = replica`);
		try {
			for (const [n, min] of [
				[1, 5],
				[2, 1],
				[3, 4],
				[4, 2],
				[5, 6],
				[6, 3],
				[7, 0],
				[8, 7]
			])
				await db.query(
					`update public.reports set updated_at = timestamptz '2026-11-29 09:00:00.123456+09' + make_interval(mins => $2)
					  where id = $1`,
					[id(n), min]
				);
		} finally {
			await db.query(`set session_replication_role = origin`);
		}
	}
	/** read.ts와 같은 정렬(report_date desc, updated_at desc) */
	const latestOrder = async () =>
		(
			await db.query(
				`select id::text from public.reports where owner_id = $1 and archived_at is null
				  order by report_date desc, updated_at desc`,
				[OWNER]
			)
		).rows.map((r) => r.id as string);
	const stamps = async () =>
		Object.fromEntries(
			(
				await db.query(
					`select id::text, updated_at::text as u from public.reports where owner_id = $1`,
					[OWNER]
				)
			).rows.map((r) => [r.id, r.u])
		);
	let order0: string[] = [];
	const stampOf = (row: Record<string, unknown>) => row.u as string;
	let before: Record<string, unknown>[] = [];
	let revisions0 = 0;

	beforeAll(async () => {
		guard(URL_!);
		await db.connect();
		await live.connect();
		// Nit-14: 빈 DB 확인은 이 파일이 무엇이든 넣기 전에 한다(거부해도 남는 행이 없게)
		const others = await db.query(
			`select count(*)::int as n from public.reports where owner_id not in ($1, $2)`,
			[OWNER, NOISE]
		);
		if (others.rows[0].n > 0)
			throw new Error(
				'pg.spec needs an empty throwaway DB: run.mjs --write/--rollback touches every report (Nit-13)'
			);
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
		order0 = await latestOrder();
		expect(order0).not.toEqual([...order0].sort()); // id 순서와 다르다(검사가 의미 있게)
	}, 60_000);
	afterAll(async () => {
		// Nit-E: 실패한 테스트가 열어 둔 트랜잭션(행 잠금)부터 푼다 — live가 먼저(db 쪽 대기가 그 잠금을 기다릴 수 있다)
		await live.query('rollback').catch(() => {});
		await db.query('rollback').catch(() => {});
		// 앞 테스트가 실패해도 이 파일의 행(OWNER·NOISE·두 사용자)은 남기지 않는다(I-11)
		await cleanupAll().catch(() => {});
		await db.end();
		await live.end();
	}, 30_000);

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
			// PM·Nit-12: updated_at은 마이크로초까지 그대로, 같은 날짜 최신 순서도 그대로
			expect(await stamps()).toEqual(Object.fromEntries(before.map((b) => [b.id, stampOf(b)])));
			expect(await latestOrder()).toEqual(order0);
			expect(r.json.updatedAtPreserved).toBe(true);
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
			expect(await stamps()).toEqual(Object.fromEntries(before.map((b) => [b.id, stampOf(b)])));
			expect(await latestOrder()).toEqual(order0);
		}, 60_000);
		it('5) 두 번째 rollback: 쓰기 0, updated_at·순서 그대로(Nit-11)', async () => {
			const mid = await state();
			const r = run('--rollback', dir);
			expect(r.code).toBe(0);
			expect(r.json.restored).toBe(0);
			expect(await state()).toEqual(mid);
			expect(await latestOrder()).toEqual(order0);
		}, 60_000);
		it('6) 같은 키였던 직전 값: rollback 한 번은 복원, 두 번째는 alreadyRestored(쓰지 않음)', async () => {
			const store = pgStore(db);
			const c = cachedRenderToDbColumns(
				buildWriteTimeCachedRender({ id: id(5), version: 1, body_md: MD(5) })!
			);
			const tampered = { ...c.body_blocks, bodyBlocks: { a: '<p>옛</p>', b: '', hasSplit: false } };
			await db.query(`set session_replication_role = replica`);
			await db.query('select public.mowa_set_report_render_cache($1,$2,$3,$4)', [
				id(5),
				OWNER,
				tampered,
				'[]'
			]);
			await db.query(`set session_replication_role = origin`);
			const t0 = await stamps();
			const snaps: SnapshotEntry[] = [];
			const w = await runBackfill(
				store,
				{ append: async (e) => void snaps.push(...e) },
				{ write: true }
			);
			expect(snaps.map((e) => e.id)).toContain(id(5));
			expect(w.failures).toEqual([]);
			const rb1 = await runRollback(
				store,
				snaps.filter((e) => e.id === id(5))
			);
			expect(rb1).toMatchObject({ restored: 1, alreadyRestored: 0 });
			const rb2 = await runRollback(
				store,
				snaps.filter((e) => e.id === id(5))
			);
			expect(rb2).toMatchObject({ restored: 0, alreadyRestored: 1, skippedChanged: 0 });
			expect(await stamps()).toEqual(t0);
		}, 60_000);
		it('7) session_replication_role 권한이 없는 역할: preflight가 이유를 돌려주고 run.mjs는 쓰기 전에 멈춘다', async () => {
			await db.query(
				`do $$ begin create role mowa_bf_noperm nologin; exception when duplicate_object then null; end $$`
			);
			const c = new pg.Client({ connectionString: URL_ });
			await c.connect();
			try {
				await c.query('set role mowa_bf_noperm');
				expect(await pgStore(c).preflight!()).toMatch(
					/session_replication_role .*updated_at would change/
				);
			} finally {
				await c.end();
			}
			expect(await pgStore(db).preflight!()).toBeNull();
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
			let p: Promise<string> | undefined;
			try {
				p = store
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
			} finally {
				// Nit-E: 중간에 실패해도 live의 미커밋 upsert(행 잠금)를 풀고 db 쪽 대기를 끝내 다음 테스트·정리가 멈추지 않게
				await live.query('rollback').catch(() => {});
				await p?.catch(() => {});
			}
		}, 60_000);
	});

	describe('I-11 정리', () => {
		it('끝나면 이 파일이 넣은 리포트·이력·사용자(OWNER·NOISE)가 하나도 남지 않는다', async () => {
			expect(Object.keys(await leftovers()).length).toBeGreaterThan(0); // 정리 전에는 있다(검사가 의미 있게)
			await cleanupAll();
			expect(await leftovers()).toEqual({});
		}, 60_000);
	});
});
