/**
 * 일회성 렌더 캐시 백필(R-FMT-14 P1 착지 후 PM 실행). 사용법은 README.md.
 *
 * - 실제 렌더러(buildWriteTimeCachedRender = upsert_report 쓰기 경로와 같은 함수)로 다시 렌더해 RENDERER_VERSION 키로 쓴다.
 * - 캐시 열(body_blocks·toc)만 `mowa_set_report_render_cache` RPC로 쓴다. body_md·version·제목은 읽기만 한다.
 * - 기본은 dry-run(쓰기 0). `write`일 때만 쓰고, 배치마다 **쓰기 전에** 직전 캐시 값을 스냅샷 파일(JSONL)에 덧붙인다.
 * - 멱등: 키가 현재 버전이고 저장 내용 해시가 새 렌더와 같으면 건너뛴다(다시 돌려도 쓰기 0).
 * - **조건부 쓰기(코드 리뷰 M-3)**: 행마다 트랜잭션 안에서 `select … for update`로 잠그고, version과 캐시가
 *   읽었을 때와 같을 때만 RPC를 부른다. 그 사이 upsert_report가 바꿨으면 쓰지 않고 `skippedChanged`로 센다.
 * - rollback: 스냅샷의 직전 값으로 되돌린다. 같은 잠금 안에서 version과 키가 백필이 쓴 그대로일 때만 되돌린다.
 *   여러 스냅샷(중단 후 재개)은 모두 받아 최신 쓰기부터 거꾸로 되돌린다.
 * - 로그·요약에는 리포트 id·바이트·건수만 남긴다(소유자 id·자격 증명·본문 없음).
 */
import { createHash } from 'node:crypto';
import {
	RENDERER_VERSION,
	RERENDER_MAX_BYTES,
	reportCacheKey
} from '$lib/server/markdown/cacheRead';
import { isTooLarge } from '$lib/server/markdown/render';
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
/** 쓰기 직전 잠근 행이 이 값과 같아야 쓴다 */
export type WriteGuard =
	/** 백필: 읽은 version과 body_blocks 전체(jsonb 같음)가 그대로 */
	| { kind: 'unchanged'; version: number; bodyBlocks: unknown }
	/** rollback: version과 캐시 키가 백필이 쓴 그대로 */
	| { kind: 'ours'; version: number; key: string };
export type WriteResult = 'written' | 'changed' | 'missing';
export interface BackfillStore {
	/** 보관되지 않은 리포트를 id 오름차순으로 afterId 다음부터 limit개 */
	listBatch(afterId: string | null, limit: number): Promise<ReportRow[]>;
	/**
	 * 한 트랜잭션에서 행을 잠그고(`for update`) guard가 맞을 때만 mowa_set_report_render_cache를 부른다.
	 * 소유자는 잠근 행의 owner_id를 쓴다(호출부가 넘기지 않음).
	 */
	writeCacheIf(
		id: string,
		guard: WriteGuard,
		bodyBlocks: unknown,
		toc: unknown
	): Promise<WriteResult>;
}
export interface SnapshotSink {
	/** 한 배치의 직전 값을 영구 저장(fsync)한 뒤에 돌아와야 한다 */
	append(entries: SnapshotEntry[]): Promise<void>;
}
export interface SnapshotEntry {
	/** 실행 시작 시각(ISO). 여러 스냅샷을 되돌릴 때 순서 기준 */
	run: string;
	/** 실행 안 순번(0부터) */
	seq: number;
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
	/** 스냅샷의 run 값(기본: 지금 시각) */
	runId?: string;
	log?: (line: string) => void;
}
export interface BackfillSummary {
	mode: 'dry-run' | 'write';
	renderer: string;
	scanned: number;
	upToDate: number;
	targets: number;
	written: number;
	/** 읽은 뒤 쓰기 전에 upsert 등으로 바뀌어 쓰지 않은 행(M-3) */
	skippedChanged: { count: number; ids: string[] };
	/** 200KB(MAX_REPORT_BYTES) 초과: 렌더러가 그리지 않으므로 건너뜀(정상 종료, N-6) */
	skippedTooLarge: { count: number; ids: string[] };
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

export function storedKey(bodyBlocks: unknown): string | null {
	const k = (bodyBlocks as { key?: unknown } | null)?.key;
	return typeof k === 'string' ? k : null;
}
/** `report:{id}:v{n}:{renderer}:{fp}`의 renderer 부분(모르면 'none') */
function storedRenderer(bodyBlocks: unknown): string {
	return storedKey(bodyBlocks)?.split(':')[3] ?? 'none';
}

export async function runBackfill(
	store: BackfillStore,
	snapshot: SnapshotSink | null,
	opts: BackfillOptions
): Promise<BackfillSummary> {
	if (opts.write && !snapshot) throw new Error('write mode requires a snapshot sink');
	const log = opts.log ?? (() => {});
	const runId = opts.runId ?? new Date().toISOString();
	const batchSize = Math.max(1, Math.min(opts.batchSize ?? 50, 500));
	const s: BackfillSummary = {
		mode: opts.write ? 'write' : 'dry-run',
		renderer: RENDERER_VERSION,
		scanned: 0,
		upToDate: 0,
		targets: 0,
		written: 0,
		skippedChanged: { count: 0, ids: [] },
		skippedTooLarge: { count: 0, ids: [] },
		overRerenderLimit: { count: 0, ids: [] },
		failures: [],
		bytes: { totalBodyMd: 0, maxBodyMd: 0, totalCache: 0, maxCache: 0 },
		byPrevRenderer: {}
	};
	let seq = 0;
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
			// 200KB 초과는 렌더러가 그리지 않는다(화면도 too-large 문구). 기존 값은 건드리지 않고 따로 센다
			if (isTooLarge(row.body_md)) {
				s.skippedTooLarge.count++;
				s.skippedTooLarge.ids.push(row.id);
				log(`skip ${row.id} md=${mdBytes}B too-large`);
				continue;
			}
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
			// 렌더 오류: 캐시를 만들 수 없다. 기존 값은 건드리지 않는다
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
					run: runId,
					seq: seq++,
					id: row.id,
					version: row.version,
					written_key: cols.body_blocks.key,
					prev_body_blocks: row.body_blocks ?? null,
					prev_toc: row.toc ?? []
				}))
			);
			for (const { row, cols } of plan) {
				try {
					const r = await store.writeCacheIf(
						row.id,
						{ kind: 'unchanged', version: row.version, bodyBlocks: row.body_blocks ?? null },
						cols.body_blocks,
						cols.toc
					);
					if (r === 'written') s.written++;
					else {
						s.skippedChanged.count++;
						s.skippedChanged.ids.push(row.id);
						log(`skip ${row.id}: changed since read (${r})`);
					}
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

/**
 * 스냅샷을 최신 쓰기부터 거꾸로 되돌린다(run, seq 내림차순). 여러 실행의 스냅샷을 한꺼번에 받아도 된다(N-5):
 * 같은 행을 두 번 썼다면 나중 쓰기가 먼저 풀리고, 그다음 처음 쓰기가 풀려 가장 이른 직전 값이 남는다.
 */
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
	const order = entries
		.map((e, i) => ({ e, i }))
		.sort((a, b) =>
			a.e.run !== b.e.run ? (a.e.run < b.e.run ? 1 : -1) : b.e.seq - a.e.seq || b.i - a.i
		);
	for (const { e } of order) {
		try {
			const res = await store.writeCacheIf(
				e.id,
				{ kind: 'ours', version: e.version, key: e.written_key },
				e.prev_body_blocks,
				e.prev_toc
			);
			if (res === 'written') r.restored++;
			else if (res === 'missing') r.missing++;
			else {
				r.skippedChanged++;
				log(`skip ${e.id}: changed since backfill`);
			}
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

/** node-postgres Client 형태. 트랜잭션을 쓰므로 Pool이 아니라 연결 하나(Client)여야 한다 */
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
		async writeCacheIf(id, guard, bodyBlocks, toc) {
			await db.query('begin');
			try {
				// 행 잠금: 이 트랜잭션이 끝날 때까지 upsert_report의 같은 행 UPDATE는 기다린다
				const { rows } = await db.query(
					`select owner_id::text as owner_id, version, archived_at is not null as archived,
					        (body_blocks is not distinct from $2::jsonb) as same_blocks,
					        body_blocks->>'key' as key
					   from public.reports where id = $1::uuid for update`,
					[id, guard.kind === 'unchanged' ? jsonOrNull(guard.bodyBlocks) : null]
				);
				const cur = rows[0] as
					| {
							owner_id: string;
							version: number;
							archived: boolean;
							same_blocks: boolean;
							key: string | null;
					  }
					| undefined;
				if (!cur) {
					await db.query('rollback');
					return 'missing';
				}
				const ok =
					guard.kind === 'unchanged'
						? cur.version === guard.version && cur.same_blocks && !cur.archived
						: cur.version === guard.version && cur.key === guard.key;
				if (!ok) {
					await db.query('rollback');
					return 'changed';
				}
				await db.query(
					'select public.mowa_set_report_render_cache($1::uuid, $2::uuid, $3::jsonb, $4::jsonb)',
					[id, cur.owner_id, jsonOrNull(bodyBlocks), JSON.stringify(toc ?? [])]
				);
				await db.query('commit');
				return 'written';
			} catch (e) {
				await db.query('rollback').catch(() => {});
				throw e;
			}
		}
	};
}
const jsonOrNull = (v: unknown) => (v == null ? null : JSON.stringify(v));
