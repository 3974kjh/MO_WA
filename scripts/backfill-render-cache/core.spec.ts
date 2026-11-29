/** 백필 핵심 로직(모의 저장소). 실제 PG 검증은 pg.spec.ts(BACKFILL_TEST_DATABASE_URL 있을 때만) */
import { describe, expect, it } from 'vitest';
import { RENDERER_VERSION, reportCacheKey } from '$lib/server/markdown/cacheRead';
import { MAX_REPORT_BYTES } from '$lib/server/markdown/render';
import {
	buildWriteTimeCachedRender,
	cachedRenderToDbColumns
} from '$lib/server/mcp/tools/cached-render';
import { parseArgs } from './run.mjs';
import {
	runBackfill,
	runRollback,
	storedKey,
	type BackfillStore,
	type ReportRow,
	type SnapshotEntry
} from './core';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MD = '# A. 요약\n:::kpi\n- 수익률: +1%\n:::\n## 점검\n본문';

function staleCols(rid: string, version: number, md = MD) {
	const c = buildWriteTimeCachedRender({ id: rid, version, body_md: md })!;
	return cachedRenderToDbColumns({
		...c,
		key: reportCacheKey({ id: rid, version }, {}, 'fe15-r4')
	});
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function mem(rows: ReportRow[]) {
	const t = new Map(rows.map((r) => [r.id, structuredClone(r)]));
	const writes: string[] = [];
	let failOn: string | null = null;
	const store: BackfillStore = {
		async listBatch(after, limit) {
			return [...t.values()]
				.filter((r) => after == null || r.id > after)
				.sort((a, b) => (a.id < b.id ? -1 : 1))
				.slice(0, limit)
				.map((r) => structuredClone(r));
		},
		async writeCacheIf(rid, guard, bb, toc) {
			const r = t.get(rid);
			if (!r) return 'missing';
			if (rid === failOn) throw Object.assign(new Error('secret-ish text'), { code: 'P0001' });
			const ok =
				guard.kind === 'unchanged'
					? r.version === guard.version && same(r.body_blocks, guard.bodyBlocks)
					: r.version === guard.version && storedKey(r.body_blocks) === guard.key;
			if (!ok) return 'changed';
			if (same(r.body_blocks, bb) && same(r.toc, toc ?? [])) return 'same';
			writes.push(rid);
			r.body_blocks = structuredClone(bb);
			r.toc = structuredClone(toc ?? []);
			return 'written';
		}
	};
	const snap: SnapshotEntry[] = [];
	return {
		t,
		writes,
		store,
		snap,
		failOn: (x: string | null) => (failOn = x),
		sink: { append: async (e: SnapshotEntry[]) => void snap.push(...structuredClone(e)) }
	};
}
function fixture(): ReportRow[] {
	const rows: ReportRow[] = [];
	for (let i = 1; i <= 7; i++)
		rows.push({ id: id(i), owner_id: OWNER, version: 2, body_md: MD, ...staleCols(id(i), 2) });
	rows.push({ id: id(8), owner_id: OWNER, version: 1, body_md: MD, body_blocks: null, toc: [] }); // 캐시 없음
	rows.push({
		id: id(9),
		owner_id: OWNER,
		version: 1,
		body_md: '# A\n' + '긴 줄 '.repeat(5000),
		...staleCols(id(9), 1, 'x')
	}); // 24KB 초과
	rows.push({
		id: id(10),
		owner_id: OWNER,
		version: 1,
		body_md: 'a'.repeat(MAX_REPORT_BYTES + 1),
		body_blocks: null,
		toc: []
	}); // 200KB 초과
	return rows;
}

describe('runBackfill / runRollback (모의 저장소)', () => {
	it('dry-run: 쓰기 0·스냅샷 0, 대상·크기·24KB 초과 집계, 200KB 초과는 건너뜀(실패 아님, N-6)', async () => {
		const m = mem(fixture());
		const s = await runBackfill(m.store, null, { write: false, batchSize: 3 });
		expect(m.writes).toEqual([]);
		expect(s).toMatchObject({
			mode: 'dry-run',
			renderer: RENDERER_VERSION,
			scanned: 10,
			upToDate: 0,
			targets: 9,
			written: 0
		});
		expect(s.overRerenderLimit).toEqual({ count: 1, ids: [id(9)] });
		expect(s.skippedTooLarge).toEqual({ count: 1, ids: [id(10)] });
		expect(s.failures).toEqual([]);
		expect(s.byPrevRenderer).toEqual({ 'fe15-r4': 8, none: 1 });
		expect(s.bytes.maxBodyMd).toBe(MAX_REPORT_BYTES + 1);
	});
	it('write → 재실행은 쓰기 0 → rollback이 직전 값을 그대로 복원', async () => {
		const before = fixture();
		const m = mem(before);
		const w = await runBackfill(m.store, m.sink, { write: true, batchSize: 4, runId: 'r1' });
		expect(w.written).toBe(9);
		expect(m.snap).toHaveLength(9);
		expect(m.snap.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
		for (const r of m.t.values()) {
			if (r.id === id(10)) continue;
			expect(storedKey(r.body_blocks)).toBe(reportCacheKey({ id: r.id, version: r.version }));
		}
		expect(m.t.get(id(10))!.body_blocks).toBeNull();
		for (const r of before)
			expect([m.t.get(r.id)!.body_md, m.t.get(r.id)!.version]).toEqual([r.body_md, r.version]);

		m.writes.length = 0;
		const again = await runBackfill(m.store, m.sink, { write: true, batchSize: 4 });
		expect(again).toMatchObject({ targets: 0, written: 0, upToDate: 9 });
		expect(m.writes).toEqual([]);

		const rb = await runRollback(m.store, m.snap);
		expect(rb).toMatchObject({ entries: 9, restored: 9, skippedChanged: 0, missing: 0 });
		for (const r of before) {
			expect(m.t.get(r.id)!.body_blocks).toEqual(r.body_blocks);
			expect(m.t.get(r.id)!.toc).toEqual(r.toc);
		}
	});
	it('M-3: 읽은 뒤 쓰기 전에 upsert(v2 + 새 캐시)가 끼어들면 덮지 않고 skippedChanged', async () => {
		const m = mem(fixture().slice(0, 3));
		const list = m.store.listBatch.bind(m.store);
		let live: unknown;
		m.store.listBatch = async (a, l) => {
			const rows = await list(a, l);
			// 읽기와 쓰기 사이: 리포트 2가 v3으로 upsert되고 그 버전 캐시가 쓰였다
			const r = m.t.get(id(2))!;
			r.version = 3;
			r.body_md = MD + '\n추가';
			Object.assign(
				r,
				cachedRenderToDbColumns(
					buildWriteTimeCachedRender({ id: id(2), version: 3, body_md: r.body_md })!
				)
			);
			live = structuredClone(r);
			return rows;
		};
		const s = await runBackfill(m.store, m.sink, { write: true });
		expect(s.written).toBe(2);
		expect(s.skippedChanged).toEqual({ count: 1, ids: [id(2)] });
		expect(m.t.get(id(2))).toEqual(live);
	});
	it('같은 키라도 내용 해시가 다르면 다시 쓴다', async () => {
		const c = cachedRenderToDbColumns(
			buildWriteTimeCachedRender({ id: id(1), version: 1, body_md: MD })!
		);
		const tampered = {
			...c.body_blocks,
			bodyBlocks: { ...c.body_blocks.bodyBlocks, a: '<p>옛 결과</p>' }
		};
		const m = mem([
			{ id: id(1), owner_id: OWNER, version: 1, body_md: MD, ...c },
			{ id: id(2), owner_id: OWNER, version: 1, body_md: MD, body_blocks: tampered, toc: c.toc }
		]);
		const s = await runBackfill(m.store, m.sink, { write: true });
		expect(s).toMatchObject({ upToDate: 1, targets: 1, written: 1 });
		expect(m.writes).toEqual([id(2)]);
	});
	it('rollback은 그 사이 바뀐 리포트(version·키)를 건너뛴다', async () => {
		const m = mem(fixture().slice(0, 3));
		await runBackfill(m.store, m.sink, { write: true });
		m.t.get(id(1))!.version = 3;
		const r2 = m.t.get(id(2))!;
		r2.body_blocks = { ...(r2.body_blocks as object), key: 'report:x:v2:fe17-r1:0' };
		const rb = await runRollback(m.store, m.snap);
		expect(rb).toMatchObject({ restored: 1, skippedChanged: 2 });
	});
	it('Nit-11: 직전 값이 같은 키였던 행은 두 번째 rollback에서 다시 쓰지 않는다(alreadyRestored)', async () => {
		const c = cachedRenderToDbColumns(
			buildWriteTimeCachedRender({ id: id(1), version: 1, body_md: MD })!
		);
		const tampered = {
			...c.body_blocks,
			bodyBlocks: { ...c.body_blocks.bodyBlocks, a: '<p>옛 결과</p>' }
		};
		const m = mem([
			{ id: id(1), owner_id: OWNER, version: 1, body_md: MD, body_blocks: tampered, toc: c.toc }
		]);
		await runBackfill(m.store, m.sink, { write: true });
		const rb1 = await runRollback(m.store, m.snap);
		expect(rb1).toMatchObject({ restored: 1, alreadyRestored: 0 });
		m.writes.length = 0;
		const rb2 = await runRollback(m.store, m.snap);
		expect(rb2).toMatchObject({ restored: 0, alreadyRestored: 1, skippedChanged: 0 });
		expect(m.writes).toEqual([]);
		expect(m.t.get(id(1))!.body_blocks).toEqual(tampered);
	});
	it('N-5: 중간 실패 → 재개 → 같은 행을 다시 쓴 경우까지, 두 스냅샷을 어떤 순서로 넘겨도 최신부터 되돌려 원래 값', async () => {
		const before = fixture().slice(0, 5);
		const m = mem(before);
		m.failOn(id(3));
		const s1 = await runBackfill(m.store, m.sink, {
			write: true,
			batchSize: 2,
			runId: '2026-11-30T01:00:00.000Z'
		});
		expect(s1.failures).toEqual([{ id: id(3), reason: 'write-failed:P0001' }]);
		expect(JSON.stringify(s1)).not.toContain('secret-ish');
		const snap1 = m.snap.splice(0);
		// 재개 전: 리포트 1의 캐시 내용이 바뀌어(같은 키) 재개 실행이 다시 쓴다
		const r1 = m.t.get(id(1))!;
		r1.body_blocks = {
			...(r1.body_blocks as object),
			bodyBlocks: { a: '<p>x</p>', b: '', hasSplit: false }
		};
		m.failOn(null);
		const s2 = await runBackfill(m.store, m.sink, {
			write: true,
			runId: '2026-11-30T02:00:00.000Z'
		});
		expect(s2.written).toBe(2); // 3(이전 실패)과 1(내용 바뀜)
		const snap2 = m.snap.splice(0);
		const rb = await runRollback(m.store, [...snap2, ...snap1].reverse());
		expect(rb).toMatchObject({ entries: 7, restored: 6, skippedChanged: 1 }); // 1회차 3번 항목은 쓰지 못했던 것 → 키가 우리 것이 아님
		for (const r of before) expect(m.t.get(r.id)!.body_blocks).toEqual(r.body_blocks);
	});
	it('limit·쓰기 실패 집계, write에는 스냅샷이 필수, 요약에 소유자 id 없음', async () => {
		const m = mem(fixture());
		expect(
			(await runBackfill(m.store, null, { write: false, limit: 4, batchSize: 3 })).scanned
		).toBe(4);
		await expect(runBackfill(m.store, null, { write: true })).rejects.toThrow(/snapshot/);
		m.failOn(id(1));
		const s = await runBackfill(m.store, m.sink, { write: true, limit: 2 });
		expect(s.failures).toEqual([{ id: id(1), reason: 'write-failed:P0001' }]);
		expect(s.written).toBe(1);
		expect(m.snap.map((e) => e.id)).toEqual([id(1), id(2)]); // 스냅샷은 쓰기 전에
		expect(JSON.stringify(s)).not.toContain(OWNER);
	});
});

describe('run.mjs 인자', () => {
	it('N-7: 값 자리에 -- 플래그가 오면 거부, --rollback은 여러 번', () => {
		expect(() => parseArgs(['--rollback', '--write'])).toThrow(/needs a value/);
		expect(() => parseArgs(['--snapshot', '--x'])).toThrow(/needs a value/);
		expect(() => parseArgs(['--rollback'])).toThrow(/needs a value/);
		expect(() => parseArgs(['--write', '--rollback', 'a'])).toThrow(/exclusive/);
		expect(parseArgs(['--rollback', 'a.jsonl', '--rollback', 'dir']).rollback).toEqual([
			'a.jsonl',
			'dir'
		]);
		expect(parseArgs([])).toMatchObject({ write: false, rollback: [] });
	});
});
