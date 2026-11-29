/** 백필 핵심 로직(모의 저장소). 실제 PG 검증은 pg.spec.ts(BACKFILL_TEST_DATABASE_URL 있을 때만) */
import { describe, expect, it } from 'vitest';
import { RENDERER_VERSION, reportCacheKey } from '$lib/server/markdown/cacheRead';
import { MAX_REPORT_BYTES } from '$lib/server/markdown/render';
import {
	buildWriteTimeCachedRender,
	cachedRenderToDbColumns
} from '$lib/server/mcp/tools/cached-render';
import {
	runBackfill,
	runRollback,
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
function mem(rows: ReportRow[]) {
	const t = new Map(rows.map((r) => [r.id, structuredClone(r)]));
	const writes: string[] = [];
	const store: BackfillStore = {
		async listBatch(after, limit) {
			return [...t.values()]
				.filter((r) => after == null || r.id > after)
				.sort((a, b) => (a.id < b.id ? -1 : 1))
				.slice(0, limit)
				.map((r) => structuredClone(r));
		},
		async getCache(rid) {
			const r = t.get(rid);
			return r
				? {
						id: r.id,
						owner_id: r.owner_id,
						version: r.version,
						body_blocks: structuredClone(r.body_blocks),
						toc: structuredClone(r.toc)
					}
				: null;
		},
		async writeCache(rid, owner, bb, toc) {
			const r = t.get(rid);
			if (!r || r.owner_id !== owner) throw Object.assign(new Error('nf'), { code: 'P0002' });
			writes.push(rid);
			r.body_blocks = structuredClone(bb);
			r.toc = structuredClone(toc ?? []);
		}
	};
	const snap: SnapshotEntry[] = [];
	return {
		t,
		writes,
		store,
		snap,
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
	}); // 렌더 불가
	return rows;
}

describe('runBackfill / runRollback (모의 저장소)', () => {
	it('dry-run: 쓰기 0·스냅샷 0, 대상·크기·24KB 초과·실패 집계', async () => {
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
		expect(s.failures).toEqual([{ id: id(10), reason: 'render-fallback' }]);
		expect(s.byPrevRenderer).toEqual({ 'fe15-r4': 8, none: 1 });
		expect(s.bytes.maxBodyMd).toBe(MAX_REPORT_BYTES + 1);
		expect(s.bytes.maxCache).toBeGreaterThan(0);
	});
	it('write → 재실행은 쓰기 0 → rollback이 직전 값을 그대로 복원', async () => {
		const before = fixture();
		const m = mem(before);
		const w = await runBackfill(m.store, m.sink, { write: true, batchSize: 4 });
		expect(w.written).toBe(9);
		expect(m.snap).toHaveLength(9);
		for (const r of m.t.values()) {
			if (r.id === id(10)) continue; // 렌더 불가 행은 건드리지 않음
			expect((r.body_blocks as { key: string }).key).toBe(
				reportCacheKey({ id: r.id, version: r.version })
			);
		}
		expect(m.t.get(id(10))!.body_blocks).toBeNull();
		// body_md·version은 그대로
		for (const r of before)
			expect([m.t.get(r.id)!.body_md, m.t.get(r.id)!.version]).toEqual([r.body_md, r.version]);

		m.writes.length = 0;
		const again = await runBackfill(m.store, m.sink, { write: true, batchSize: 4 });
		expect(again).toMatchObject({ targets: 0, written: 0, upToDate: 9 });
		expect(m.writes).toEqual([]);
		expect(m.snap).toHaveLength(9);

		const rb = await runRollback(m.store, m.snap);
		expect(rb).toMatchObject({ entries: 9, restored: 9, skippedChanged: 0, missing: 0 });
		for (const r of before) {
			expect(m.t.get(r.id)!.body_blocks).toEqual(r.body_blocks);
			expect(m.t.get(r.id)!.toc).toEqual(r.toc);
		}
	});
	it('같은 키라도 내용 해시가 다르면 다시 쓴다(렌더러 수정 후 버전 미변경 대비)', async () => {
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
		m.t.get(id(1))!.version = 3; // 새 upsert
		const r2 = m.t.get(id(2))!;
		r2.body_blocks = { ...(r2.body_blocks as object), key: 'report:x:v2:fe17-r1:0' };
		const rb = await runRollback(m.store, m.snap);
		expect(rb).toMatchObject({ restored: 1, skippedChanged: 2 });
	});
	it('limit·쓰기 실패 집계, write에는 스냅샷이 필수', async () => {
		const m = mem(fixture());
		expect(
			(await runBackfill(m.store, null, { write: false, limit: 4, batchSize: 3 })).scanned
		).toBe(4);
		await expect(runBackfill(m.store, null, { write: true })).rejects.toThrow(/snapshot/);
		m.t.get(id(1))!.owner_id = 'other';
		const bad = {
			...m.store,
			writeCache: async (rid: string, o: string, b: unknown, t: unknown) =>
				rid === id(1)
					? Promise.reject(Object.assign(new Error('secret-ish text'), { code: 'P0002' }))
					: m.store.writeCache(rid, o, b, t)
		};
		const s = await runBackfill(bad, m.sink, { write: true, limit: 2 });
		expect(s.failures).toEqual([{ id: id(1), reason: 'write-failed:P0002' }]);
		expect(s.written).toBe(1);
		expect(m.snap.map((e) => e.id)).toEqual([id(1), id(2)]); // 스냅샷은 쓰기 전에
	});
	it('요약에는 소유자 id가 없다', async () => {
		const m = mem(fixture());
		const s = await runBackfill(m.store, null, { write: false });
		expect(JSON.stringify(s)).not.toContain(OWNER);
	});
});
