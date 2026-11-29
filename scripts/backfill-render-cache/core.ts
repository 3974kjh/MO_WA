/**
 * 일회성 렌더 캐시 백필(R-FMT-14 P1 착지 후 PM 실행). 사용법은 README.md.
 *
 * - 실제 렌더러(buildWriteTimeCachedRender = upsert_report 쓰기 경로와 같은 함수)로 다시 렌더해 RENDERER_VERSION 키로 쓴다.
 * - 캐시 열(body_blocks·toc)만 `mowa_set_report_render_cache` RPC로 쓴다. body_md·version·제목은 읽기만 한다.
 * - 기본은 dry-run(쓰기 0). `write`일 때만 쓰고, 배치마다 **쓰기 전에** 직전 캐시 값을 스냅샷 파일(JSONL)에 덧붙인다.
 * - 멱등: 키가 현재 버전이고 저장 내용 해시가 새 렌더와 같으면 건너뛴다(다시 돌려도 쓰기 0).
 * - rollback: 스냅샷의 직전 값으로 되돌린다. 그 사이 리포트가 바뀌었으면(version·키가 우리가 쓴 값이 아니면) 건너뛴다.
 * - 로그·요약에는 리포트 id·바이트·건수만 남긴다(소유자 id·자격 증명·본문 없음).
 */
import { createHash } from 'node:crypto';
import {
	RENDERER_VERSION,
	RERENDER_MAX_BYTES,
	reportCacheKey
} from '$lib/server/markdown/cacheRead';
import {
	buildWriteTimeCachedRender,
	cachedRenderToDbColumns
} from '$lib/server/mcp/tools/cached-render';

export interface ReportRow {
	id: string;
	owner_id: string;
	version: number;
	body_md: string | null;
	body_blocks: unknown;
	toc: unknown;
}
export interface CacheRow {
	id: string;
	owner_id: string;
	version: number;
	body_blocks: unknown;
	toc: unknown;
}
export interface BackfillStore {
	/** 보관되지 않은 리포트를 id 오름차순으로 afterId 다음부터 limit개 */
	listBatch(afterId: string | null, limit: number): Promise<ReportRow[]>;
	/** 한 리포트의 현재 캐시 열(rollback 확인용). 없으면 null */
	getCache(id: string): Promise<CacheRow | null>;
	/** mowa_set_report_render_cache(p_report_id, p_owner_id, p_body_blocks, p_toc) */
	writeCache(id: string, ownerId: string, bodyBlocks: unknown, toc: unknown): Promise<void>;
}
export interface SnapshotSink {
	/** 한 배치의 직전 값을 영구 저장(fsync)한 뒤에 돌아와야 한다 */
	append(entries: SnapshotEntry[]): Promise<void>;
}
export interface SnapshotEntry {
	id: string;
	version: number;
	/** 백필이 쓴 키(rollback 때 "아직 우리가 쓴 값인지" 확인) */
	written_key: string;
	prev_body_blocks: unknown;
	prev_toc: unknown;
}
export interface BackfillOptions {
	write: boolean;
	batchSize?: number;
	limit?: number;
	log?: (line: string) => void;
}
export interface BackfillSummary {
	mode: 'dry-run' | 'write';
	renderer: string;
	scanned: number;
	upToDate: number;
	targets: number;
	written: number;
	overRerenderLimit: { count: number; ids: string[] };
	failures: { id: string; reason: string }[];
	bytes: { totalBodyMd: number; maxBodyMd: number; totalCache: number; maxCache: number };
	byPrevRenderer: Record<string, number>;
}

const enc = new TextEncoder();
const bytesOf = (s: string) => enc.encode(s).length;
/** 키·순서가 고정된 JSON(해시 비교용) */
function stable(v: unknown): string {
	if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
	if (v && typeof v === 'object') {
		const o = v as Record<string, unknown>;
		return `{${Object.keys(o)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
			.join(',')}}`;
	}
	return JSON.stringify(v ?? null);
}
export const contentHash = (bodyBlocks: unknown, toc: unknown) =>
	createHash('sha256')
		.update(stable({ bodyBlocks, toc: toc ?? [] }))
		.digest('hex');

function storedKey(bodyBlocks: unknown): string | null {
	const k = (bodyBlocks as { key?: unknown } | null)?.key;
	return typeof k === 'string' ? k : null;
}
/** `report:{id}:v{n}:{renderer}:{fp}`의 renderer 부분(모르면 'none') */
function storedRenderer(bodyBlocks: unknown): string {
	const k = storedKey(bodyBlocks);
	return k?.split(':')[3] ?? 'none';
}

export async function runBackfill(
	store: BackfillStore,
	snapshot: SnapshotSink | null,
	opts: BackfillOptions
): Promise<BackfillSummary> {
	if (opts.write && !snapshot) throw new Error('write mode requires a snapshot sink');
	const log = opts.log ?? (() => {});
	const batchSize = Math.max(1, Math.min(opts.batchSize ?? 50, 500));
	const s: BackfillSummary = {
		mode: opts.write ? 'write' : 'dry-run',
		renderer: RENDERER_VERSION,
		scanned: 0,
		upToDate: 0,
		targets: 0,
		written: 0,
		overRerenderLimit: { count: 0, ids: [] },
		failures: [],
		bytes: { totalBodyMd: 0, maxBodyMd: 0, totalCache: 0, maxCache: 0 },
		byPrevRenderer: {}
	};
	let after: string | null = null;
	for (;;) {
		const remaining = opts.limit == null ? batchSize : Math.min(batchSize, opts.limit - s.scanned);
		if (remaining <= 0) break;
		const rows = await store.listBatch(after, remaining);
		if (rows.length === 0) break;
		after = rows[rows.length - 1].id;
		const plan: { row: ReportRow; cols: ReturnType<typeof cachedRenderToDbColumns> }[] = [];
		for (const row of rows) {
			s.scanned++;
			if (typeof row.body_md !== 'string') {
				s.failures.push({ id: row.id, reason: 'no-body' });
				continue;
			}
			const mdBytes = bytesOf(row.body_md);
			s.bytes.totalBodyMd += mdBytes;
			s.bytes.maxBodyMd = Math.max(s.bytes.maxBodyMd, mdBytes);
			let cache;
			try {
				cache = buildWriteTimeCachedRender({
					id: row.id,
					version: row.version,
					body_md: row.body_md
				});
			} catch {
				cache = null;
			}
			// 200KB 초과·렌더 오류: 캐시를 만들 수 없다. 기존 값은 건드리지 않는다
			if (!cache) {
				s.failures.push({ id: row.id, reason: 'render-fallback' });
				continue;
			}
			const cols = cachedRenderToDbColumns(cache);
			const fresh = contentHash(cols.body_blocks.bodyBlocks, cols.toc);
			const prevBlocks = (row.body_blocks as { bodyBlocks?: unknown } | null)?.bodyBlocks;
			if (
				storedKey(row.body_blocks) === reportCacheKey({ id: row.id, version: row.version }) &&
				contentHash(prevBlocks, row.toc) === fresh
			) {
				s.upToDate++;
				continue;
			}
			const cacheBytes = bytesOf(JSON.stringify(cols));
			s.targets++;
			s.bytes.totalCache += cacheBytes;
			s.bytes.maxCache = Math.max(s.bytes.maxCache, cacheBytes);
			const prev = storedRenderer(row.body_blocks);
			s.byPrevRenderer[prev] = (s.byPrevRenderer[prev] ?? 0) + 1;
			// 24KB 초과는 읽기 경로가 다시 렌더하지 않는 리포트(L-1) — 백필이 유일한 경로
			if (mdBytes > RERENDER_MAX_BYTES) {
				s.overRerenderLimit.count++;
				s.overRerenderLimit.ids.push(row.id);
			}
			log(`target ${row.id} md=${mdBytes}B cache=${cacheBytes}B prev=${prev}`);
			plan.push({ row, cols });
		}
		if (opts.write && plan.length) {
			await snapshot!.append(
				plan.map(({ row, cols }) => ({
					id: row.id,
					version: row.version,
					written_key: cols.body_blocks.key,
					prev_body_blocks: row.body_blocks ?? null,
					prev_toc: row.toc ?? []
				}))
			);
			for (const { row, cols } of plan) {
				try {
					await store.writeCache(row.id, row.owner_id, cols.body_blocks, cols.toc);
					s.written++;
				} catch (e) {
					s.failures.push({ id: row.id, reason: `write-failed:${errCode(e)}` });
				}
			}
		}
		if (rows.length < remaining) break;
	}
	return s;
}

export interface RollbackSummary {
	entries: number;
	restored: number;
	skippedChanged: number;
	missing: number;
	failures: { id: string; reason: string }[];
}

/** 스냅샷을 거꾸로(마지막 쓰기부터) 되돌린다. 같은 id가 여러 번이면 가장 이른 직전 값이 마지막에 남는다 */
export async function runRollback(
	store: BackfillStore,
	entries: SnapshotEntry[],
	opts: { log?: (line: string) => void } = {}
): Promise<RollbackSummary> {
	const log = opts.log ?? (() => {});
	const r: RollbackSummary = {
		entries: entries.length,
		restored: 0,
		skippedChanged: 0,
		missing: 0,
		failures: []
	};
	for (const e of [...entries].reverse()) {
		const cur = await store.getCache(e.id);
		if (!cur) {
			r.missing++;
			continue;
		}
		if (cur.version !== e.version || storedKey(cur.body_blocks) !== e.written_key) {
			r.skippedChanged++;
			log(`skip ${e.id}: changed since backfill`);
			continue;
		}
		try {
			await store.writeCache(e.id, cur.owner_id, e.prev_body_blocks, e.prev_toc);
			r.restored++;
		} catch (err) {
			r.failures.push({ id: e.id, reason: `write-failed:${errCode(err)}` });
		}
	}
	return r;
}

/** 오류는 코드만(메시지에 값이 섞일 수 있다) */
function errCode(e: unknown): string {
	const c = (e as { code?: unknown } | null)?.code;
	return typeof c === 'string' && /^[\w-]{1,16}$/.test(c) ? c : 'error';
}

/** node-postgres(Client·Pool) 형태 하나로 만드는 저장소. 직접 연결(DATABASE_URL)만 쓴다 */
export interface PgLike {
	query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}
export function pgStore(db: PgLike): BackfillStore {
	return {
		async listBatch(afterId, limit) {
			const { rows } = await db.query(
				`select id::text, owner_id::text, version, body_md, body_blocks, toc
				   from public.reports
				  where archived_at is null and ($1::uuid is null or id > $1::uuid)
				  order by id
				  limit $2`,
				[afterId, limit]
			);
			return rows as unknown as ReportRow[];
		},
		async getCache(id) {
			const { rows } = await db.query(
				`select id::text, owner_id::text, version, body_blocks, toc from public.reports where id = $1::uuid`,
				[id]
			);
			return (rows[0] as unknown as CacheRow) ?? null;
		},
		async writeCache(id, ownerId, bodyBlocks, toc) {
			await db.query(
				'select public.mowa_set_report_render_cache($1::uuid, $2::uuid, $3::jsonb, $4::jsonb)',
				[
					id,
					ownerId,
					bodyBlocks == null ? null : JSON.stringify(bodyBlocks),
					JSON.stringify(toc ?? [])
				]
			);
		}
	};
}
