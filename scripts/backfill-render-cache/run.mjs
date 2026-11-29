#!/usr/bin/env node
/**
 * 렌더 캐시 일회성 백필 실행 파일(PM 전용). 사용법: README.md
 *
 *   DATABASE_URL=… node scripts/backfill-render-cache/run.mjs                 # dry-run(기본, 읽기 전용 세션)
 *   DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --write         # 실제 쓰기 + 스냅샷
 *   DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --rollback <snapshot.jsonl|폴더> [--rollback …]
 *
 * 자격 증명은 환경 변수 DATABASE_URL로만 받는다(파일을 읽지 않음). 연결 문자열·소유자 id·본문은 출력하지 않는다.
 * 스냅샷 기본 위치는 저장소 밖 `$HOME/mowa-backfill-snapshots/`(코드 리뷰 L-6).
 */
import {
	closeSync,
	existsSync,
	fsyncSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	statSync,
	writeSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_SNAPSHOT_DIR = join(homedir(), 'mowa-backfill-snapshots');

export function parseArgs(argv) {
	const o = {
		write: false,
		rollback: [],
		batch: 50,
		limit: null,
		snapshot: null,
		summary: null,
		verbose: false,
		help: false
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => {
			const v = argv[++i];
			// `--rollback --write`처럼 다음 플래그를 값으로 먹지 않는다(코드 리뷰 N-7)
			if (v == null || v.startsWith('--')) throw new Error(`${a} needs a value`);
			return v;
		};
		if (a === '--write') o.write = true;
		else if (a === '--rollback') o.rollback.push(next());
		else if (a === '--batch') o.batch = Number(next());
		else if (a === '--limit') o.limit = Number(next());
		else if (a === '--snapshot') o.snapshot = next();
		else if (a === '--summary') o.summary = next();
		else if (a === '--verbose') o.verbose = true;
		else if (a === '--help' || a === '-h') o.help = true;
		else throw new Error(`unknown argument: ${a}`);
	}
	if (o.write && o.rollback.length) throw new Error('--write and --rollback are exclusive');
	for (const k of ['batch', 'limit']) {
		if (o[k] != null && (!Number.isInteger(o[k]) || o[k] < 1))
			throw new Error(`--${k} must be a positive integer`);
	}
	return o;
}

function stamp() {
	return new Date().toISOString().replace(/[:.]/g, '-');
}

/** 배치마다 덧붙이고 fsync — 쓰기 전에 디스크에 있어야 rollback할 수 있다 */
function fileSnapshot(path) {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	if (existsSync(path)) throw new Error(`snapshot already exists (refusing to overwrite): ${path}`);
	// 대상이 0건이면 파일을 만들지 않는다(코드 리뷰 Nit-10): 첫 append에서 'wx'로 만든다
	let created = false;
	return {
		path,
		get created() {
			return created;
		},
		async append(entries) {
			const fd = openSync(path, created ? 'a' : 'wx', 0o600);
			created = true;
			try {
				writeSync(fd, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
				fsyncSync(fd);
			} finally {
				closeSync(fd);
			}
		}
	};
}

/** 파일 또는 폴더(안의 *.jsonl 전부). 재개한 실행의 스냅샷을 모두 넘기면 core가 최신 쓰기부터 되돌린다(N-5) */
export function readSnapshots(paths) {
	const files = paths.flatMap((p) =>
		statSync(p).isDirectory()
			? readdirSync(p)
					.filter((f) => f.endsWith('.jsonl'))
					.sort()
					.map((f) => join(p, f))
			: [p]
	);
	const entries = files.flatMap((file) =>
		readFileSync(file, 'utf8')
			.split('\n')
			.filter((l) => l.trim())
			.map((l, i) => {
				const e = JSON.parse(l);
				if (
					typeof e.id !== 'string' ||
					!Number.isInteger(e.version) ||
					typeof e.written_key !== 'string' ||
					typeof e.run !== 'string' ||
					!Number.isInteger(e.seq)
				) {
					throw new Error(`snapshot ${file} line ${i + 1} is malformed`);
				}
				return e;
			})
	);
	return { files, entries };
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.help) {
		console.log(readFileSync(join(root, 'scripts/backfill-render-cache/README.md'), 'utf8'));
		return 0;
	}
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error('[backfill] DATABASE_URL is required (env only).');
		return 2;
	}
	// 실제 렌더러를 그대로 쓴다: Vite가 $lib 별칭과 TS를 풀어 준다(SvelteKit 플러그인 없이)
	const vite = await createServer({
		root,
		configFile: false,
		logLevel: 'error',
		appType: 'custom',
		server: { middlewareMode: true, hmr: false, watch: null },
		resolve: { alias: { $lib: join(root, 'src/lib') } },
		optimizeDeps: { noDiscovery: true, include: [] }
	});
	const db = new pg.Client({
		connectionString: url,
		application_name: 'mowa-render-cache-backfill'
	});
	try {
		const core = await vite.ssrLoadModule('/scripts/backfill-render-cache/core.ts');
		await db.connect();
		const dry = !args.write && args.rollback.length === 0;
		// dry-run은 세션 전체를 읽기 전용으로: 실수로 쓰기 경로를 타도 DB가 거부한다(직접 연결·session 풀러 기준, README)
		if (dry) await db.query('set session characteristics as transaction read only');
		const store = core.pgStore(db);
		// updated_at을 지킬 수 없으면(session_replication_role 권한 없음) 쓰기 전에 멈춘다. dry-run은 결과에 적기만 한다
		const preflight = await store.preflight();
		if (preflight && !dry) {
			console.error(`[backfill] refusing to write: ${preflight}. See README "updated_at".`);
			return 2;
		}
		const log = args.verbose ? (l) => console.log(`[backfill] ${l}`) : () => {};
		let result;
		if (args.rollback.length) {
			const { files, entries } = readSnapshots(args.rollback);
			result = {
				mode: 'rollback',
				updatedAtPreserved: true,
				snapshots: files,
				...(await core.runRollback(store, entries, { log }))
			};
		} else {
			const runId = new Date().toISOString();
			const snap = args.write
				? fileSnapshot(
						resolve(args.snapshot ?? join(DEFAULT_SNAPSHOT_DIR, `render-cache-${stamp()}.jsonl`))
					)
				: null;
			const s = await core.runBackfill(store, snap, {
				write: args.write,
				batchSize: args.batch,
				limit: args.limit ?? undefined,
				runId,
				log
			});
			result = {
				...s,
				updatedAtPreserved: preflight ? `no: ${preflight}` : true,
				snapshot: snap?.created ? snap.path : null
			};
		}
		const text = JSON.stringify(result, null, 2);
		console.log(text);
		if (args.summary) {
			mkdirSync(dirname(resolve(args.summary)), { recursive: true });
			const fd = openSync(resolve(args.summary), 'w', 0o600);
			writeSync(fd, text + '\n');
			closeSync(fd);
		}
		// 1 = 렌더·쓰기 실패가 있음. 200KB 초과(skippedTooLarge)·바뀐 행(skippedChanged)은 정상 종료(0)
		return result.failures?.length ? 1 : 0;
	} finally {
		await db.end().catch(() => {});
		await vite.close();
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().then(
		(code) => process.exit(code),
		(e) => {
			// 오류 메시지에 연결 문자열이 섞이지 않도록 코드·이름만
			console.error(
				'[backfill] failed:',
				e?.code ?? e?.name ?? 'error',
				e instanceof Error && !/postgres(ql)?:\/\//.test(e.message) ? e.message : ''
			);
			process.exit(1);
		}
	);
}
