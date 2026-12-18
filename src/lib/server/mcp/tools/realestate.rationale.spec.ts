/**
 * re-rationale: upsert_re_complexes 의 scores·rationale·total_score(스냅샷 score) 계약.
 * 저장소 함수는 목으로 바꿔 '무엇을 쓰려 했는지'만 본다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	findExistingRe: vi.fn(),
	probeDealTypeColumn: vi.fn(),
	runCategoryOf: (cat: string, deal: string) =>
		cat === 'complexes' && deal === 'jeonse' ? 'complexes_jeonse' : cat,
	probeRationaleColumn: vi.fn(),
	upsertReRows: vi.fn(),
	upsertReSnapshots: vi.fn(),
	upsertReMarketStats: vi.fn(),
	countReSeen: vi.fn(),
	latestReSyncRun: vi.fn(),
	recordReSyncRun: vi.fn()
}));
vi.mock('$lib/server/repo', () => db);

import { McpToolError } from '../errors';
import type { McpContext } from '../types';
import { reClock, upsertReComplexesHandler } from './realestate';
import type { ToolHandlerInput } from './register';
import { rationaleJson, SCORES } from '$lib/realestate/rationale.fixture';

const NOW = Date.parse('2026-12-18T10:00:00+09:00');
const auditIntent = vi.fn(async () => {});
const input = (args: Record<string, unknown>): ToolHandlerInput =>
	({
		args,
		ctx: { botClientId: 'bot-1', scopes: ['realestate:write'] } as unknown as McpContext,
		ruleIds: [],
		repo: {} as never,
		auditIntent
	}) as ToolHandlerInput;
const cx = (o: Record<string, unknown> = {}) => ({
	external_id: '37660',
	name: '한울마을',
	sido: '경기도',
	is_target: true,
	...o
});
const call = (items: Record<string, unknown>[], dry_run = false) =>
	upsertReComplexesHandler(input({ as_of: '2026-12-18', dry_run, items }));
async function err(p: Promise<unknown>): Promise<McpToolError> {
	try {
		await p;
	} catch (e) {
		return e as McpToolError;
	}
	throw new Error('expected rejection');
}
const rowsOf = () => db.upsertReRows.mock.calls[0][2] as Record<string, unknown>[];

beforeEach(() => {
	vi.clearAllMocks();
	db.probeDealTypeColumn.mockResolvedValue({ present: false, error: null });
	reClock.now = () => NOW;
	db.findExistingRe.mockResolvedValue({ rows: [], missing: false, error: null });
	db.probeRationaleColumn.mockResolvedValue({ missing: false, error: null });
	db.upsertReRows.mockImplementation(async (_r, _c, rows: Record<string, unknown>[]) => ({
		data: rows.map((r, i) => ({
			id: 'id-' + i,
			external_source: r.external_source,
			external_id: r.external_id
		})),
		error: null
	}));
	db.upsertReSnapshots.mockResolvedValue({ error: null });
});

describe('scores · rationale 쓰기', () => {
	it('필드를 안 보내면 예전과 똑같은 payload(회귀) — meta·scores·rationale 칸 없음, 확인 질의도 없음', async () => {
		await call([cx({ med_price: 59600 })]);
		expect(Object.keys(rowsOf()[0]!).sort()).toEqual(
			['external_id', 'external_source', 'is_target', 'last_seen_date', 'name', 'sido'].sort()
		);
		expect(db.probeRationaleColumn).not.toHaveBeenCalled();
		expect(db.upsertReSnapshots.mock.calls[0][1]).toEqual([
			{ complex_id: 'id-0', as_of: '2026-12-18', med_price: 59600 }
		]);
	});

	it('scores·rationale 만 보내면 meta 칸은 payload 에 없다(i7_roles 보존) · 통째 교체', async () => {
		const r = rationaleJson();
		await call([cx({ scores: SCORES, rationale: r })]);
		const row = rowsOf()[0]!;
		expect(row.scores).toEqual(SCORES);
		expect(row.rationale).toEqual(r);
		expect('meta' in row).toBe(false);
	});

	it('scores: 키 하나 빠짐·모르는 키·범위 밖은 거절하고 아무것도 쓰지 않는다', async () => {
		const { liq: _l, ...eight } = SCORES;
		void _l;
		for (const bad of [
			eight,
			{ ...SCORES, extra: 1 },
			{ ...SCORES, liq: 101 },
			{ ...SCORES, liq: -1 }
		]) {
			const e = await err(call([cx({ scores: bad })]));
			expect(e.code).toBe('VALIDATION');
		}
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('rationale: v≠1 · 모르는 키 · 항목 8개 · weights 합≠100 · 항목 weight 불일치 · http 링크 · 링크 6개 → 거절', async () => {
		const base = rationaleJson();
		const cases: Record<string, unknown>[] = [
			{ v: 2 },
			{ surprise: 1 },
			{ items: base.items.slice(1) },
			{ weights: { ...base.weights, liq: 6 } },
			{ items: base.items.map((i, n) => (n ? i : { ...i, weight: 19 })) },
			{
				items: base.items.map((i, n) =>
					n ? i : { ...i, links: [{ label: 'x', url: 'http://a.com' }] }
				)
			},
			{
				items: base.items.map((i, n) =>
					n
						? i
						: {
								...i,
								links: Array.from({ length: 6 }, (_, k) => ({
									label: 'l' + k,
									url: 'https://a.com/' + k
								}))
							}
				)
			},
			{ report: { date: '2026-12-18', slug: 'daily' } }
		];
		for (const c of cases) {
			const e = await err(call([cx({ scores: SCORES, rationale: rationaleJson(c) })]));
			expect(e.code, JSON.stringify(c).slice(0, 60)).toBe('VALIDATION');
		}
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('rationale 20,000바이트(UTF-8) 경계: 한글은 3바이트라 글자 수가 아니라 바이트로 센다', async () => {
		const mk = (n: number) =>
			rationaleJson({
				notes: [],
				flow: [],
				items: rationaleJson().items.map((i) => ({
					...i,
					value: '가'.repeat(Math.min(n, 160)),
					method: '가'.repeat(Math.min(n, 300)),
					text: '가'.repeat(Math.min(n, 400))
				}))
			});
		const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
		let ok = 0;
		for (let n = 1; n <= 400; n++) if (bytes(mk(n)) <= 20_000) ok = n;
		expect(ok).toBeGreaterThan(0);
		expect(ok).toBeLessThan(400);
		await call([cx({ scores: SCORES, rationale: mk(ok) })], true);
		const e = await err(call([cx({ scores: SCORES, rationale: mk(ok + 1) })], true));
		expect(e.errors.map((i) => i.message).join('|')).toMatch(/20000 bytes/);
		// 글자 수(JSON 문자열 길이)로만 세면 통과했을 길이
		expect(JSON.stringify(mk(ok + 1)).length).toBeLessThan(20_000);
	});

	it('rationale.as_of 가 호출 as_of 와 다르면 거절 · items 점수가 scores 와 다르면 거절', async () => {
		const e1 = await err(
			call([cx({ scores: SCORES, rationale: rationaleJson({}, '2026-12-17') })])
		);
		expect(e1.errors[0]!.field).toBe('items.0.rationale.as_of');
		const e2 = await err(
			call([cx({ scores: { ...SCORES, price: 57 }, rationale: rationaleJson() })])
		);
		expect(e2.errors[0]!.field).toBe('items.0.rationale.items.6.score');
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('R1 리뷰 M-1: 한 항목 링크에 같은 URL 이 두 번(정규화 후 같음 포함)이면 거절 — dry_run 에서도', async () => {
		const dup = (a: string, b: string) =>
			rationaleJson({
				items: rationaleJson().items.map((i, n) =>
					n
						? i
						: {
								...i,
								links: [
									{ label: 'a', url: a },
									{ label: 'b', url: b }
								]
							}
				)
			});
		for (const [a, b] of [
			['https://a.com/x', 'https://a.com/x'],
			['https://a.com', 'https://A.com/']
		]) {
			for (const dry of [true, false]) {
				const e = await err(call([cx({ scores: SCORES, rationale: dup(a!, b!) })], dry));
				expect(e.code).toBe('VALIDATION');
				expect(e.errors.map((i) => i.message).join('|')).toMatch(/duplicate link url/);
			}
		}
		// 다른 항목끼리 같은 URL 은 허용
		const r = rationaleJson({
			items: rationaleJson().items.map((i) => ({
				...i,
				links: [{ label: 'x', url: 'https://same.example.com/a' }]
			}))
		});
		await call([cx({ scores: SCORES, rationale: r })], true);
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('R1 리뷰 L-1: 근거 문자열 어디든 NUL(\\u0000)이면 거절 — dry_run 에서 미리 잡는다', async () => {
		const at = (o: Record<string, unknown>) =>
			rationaleJson({ items: rationaleJson().items.map((i, n) => (n ? i : { ...i, ...o })) });
		const cases = [
			at({ text: '근거\u0000문장' }),
			at({ value: '\u0000' + '값' }),
			at({ method: '산식\u0000' }),
			at({ links: [{ label: '기\u0000사', url: 'https://a.com/x' }] }),
			at({ links: [{ label: '기사', url: 'https://a.com/\u0000x' }] }),
			rationaleJson({ flow: ['a\u0000b'] }),
			rationaleJson({ notes: ['\u0000메모'] }),
			rationaleJson({ report: { date: '2026-12-18', slug: 'score-rationale', anchor: 'a\u0000' } })
		];
		for (const r of cases) {
			const e = await err(call([cx({ scores: SCORES, rationale: r })], true));
			expect(e.code).toBe('VALIDATION');
		}
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('R1 리뷰 L-2: rationale 을 보내면 같은 항목에 scores 도 필수(어긋난 scores 저장 방지)', async () => {
		for (const dry of [true, false]) {
			const e = await err(call([cx({ rationale: rationaleJson() })], dry));
			expect(e.code).toBe('VALIDATION');
			expect(e.errors[0]!.field).toBe('items.0.scores');
			expect(e.errors[0]!.message).toMatch(/requires scores/);
		}
		const e2 = await err(call([cx({ total_score: 70.4, rationale: rationaleJson() })], true));
		expect(e2.errors.some((i) => i.field === 'items.0.scores')).toBe(true);
		expect(db.upsertReRows).not.toHaveBeenCalled();
		expect(db.probeRationaleColumn).not.toHaveBeenCalled();
	});

	it('총점이 가중합과 0.5 넘게 다르면 거절하지 않고 warnings 로만 알린다', async () => {
		const out = await call(
			[cx({ scores: SCORES, total_score: 80, rationale: rationaleJson() })],
			true
		);
		const w = (out.data as { warnings?: string[] }).warnings;
		expect(w?.[0]).toMatch(/total_score.*weighted sum/);
		const ok = await call(
			[cx({ scores: SCORES, total_score: 70.4, rationale: rationaleJson() })],
			true
		);
		expect((ok.data as { warnings?: string[] }).warnings).toBeUndefined();
	});

	it('dry_run 요약에 scores·rationale·score_snapshots 수, 쓰기 없음', async () => {
		const out = await call(
			[cx({ scores: SCORES, rationale: rationaleJson(), total_score: 70.4 })],
			true
		);
		expect(out.data).toMatchObject({ dry_run: true, scores: 1, rationale: 1, score_snapshots: 1 });
		expect(db.upsertReRows).not.toHaveBeenCalled();
		expect(auditIntent).not.toHaveBeenCalled();
	});

	it('칸이 아직 없으면(마이그레이션 전) R-RE-04 로 거절 — dry_run 에서도, 아무것도 쓰지 않는다', async () => {
		db.probeRationaleColumn.mockResolvedValue({ missing: true, error: null });
		for (const dry of [true, false]) {
			const e = await err(call([cx({ scores: SCORES, rationale: rationaleJson() })], dry));
			expect(e.code).toBe('INTERNAL');
			expect(e.errors[0]!.rule).toBe('R-RE-04');
			expect(e.errors[0]!.message).toMatch(/migration 20261218100000/);
		}
		expect(db.upsertReRows).not.toHaveBeenCalled();
		expect(db.upsertReSnapshots).not.toHaveBeenCalled();
		expect(auditIntent).not.toHaveBeenCalled();
	});

	it('칸이 없어도 rationale 을 안 보낸 호출(scores·total_score 만)은 그대로 쓴다', async () => {
		db.probeRationaleColumn.mockResolvedValue({ missing: true, error: null });
		await call([cx({ scores: SCORES, total_score: 70.4 })]);
		expect(db.probeRationaleColumn).not.toHaveBeenCalled();
		expect(rowsOf()[0]!.scores).toEqual(SCORES);
	});
});

describe('total_score → 그날 스냅샷 score', () => {
	it('가격이 없어도 total_score 만으로 스냅샷 score 를 쓴다(가격 칸은 보내지 않음)', async () => {
		await call([cx({ total_score: 70.4 })]);
		expect(db.upsertReSnapshots.mock.calls[0][1]).toEqual([
			{ complex_id: 'id-0', as_of: '2026-12-18', score: 70.4 }
		]);
	});

	it('가격과 총점이 같이 오면 한 행에, 가격만/총점만 온 행과 섞여도 서로 null 로 덮지 않게 열 구성이 다르다', async () => {
		await call([
			cx({ external_id: 'a', med_price: 59600, total_score: 70.4 }),
			cx({ external_id: 'b', med_price: 50000 }),
			cx({ external_id: 'c', total_score: 60 })
		]);
		const rows = db.upsertReSnapshots.mock.calls[0][1] as Record<string, unknown>[];
		expect(rows).toEqual([
			{ complex_id: 'id-0', as_of: '2026-12-18', med_price: 59600, score: 70.4 },
			{ complex_id: 'id-1', as_of: '2026-12-18', med_price: 50000 },
			{ complex_id: 'id-2', as_of: '2026-12-18', score: 60 }
		]);
		expect(rows[1] && 'score' in rows[1]).toBe(false);
	});

	it('total_score 도 가격도 없으면 스냅샷을 쓰지 않는다', async () => {
		await call([cx({ scores: SCORES })]);
		expect(db.upsertReSnapshots).not.toHaveBeenCalled();
	});
});
