/**
 * t520u 부동산 매일 동기화 도구: 검증 · 멱등(보낸 열만 씀) · 완료 표시 가드 · 권한(realestate:write, import:all 불가).
 * 저장소 함수는 목으로 바꿔 '무엇을 쓰려 했는지'만 본다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	findExistingRe: vi.fn(),
	probeDealTypeColumn: vi.fn(),
	runCategoryOf: (cat: string, deal: string) =>
		cat === 'complexes' && deal === 'jeonse' ? 'complexes_jeonse' : cat,
	upsertReRows: vi.fn(),
	upsertReSnapshots: vi.fn(),
	upsertReMarketStats: vi.fn(),
	countReSeen: vi.fn(),
	latestReSyncRun: vi.fn(),
	recordReSyncRun: vi.fn()
}));
vi.mock('$lib/server/repo', () => db);

import { McpToolError } from '../errors';
import { assertToolScope, importAllUnlocksTool } from '../scopes';
import type { McpContext } from '../types';
import {
	completeReSyncHandler,
	reClock,
	reSyncStatusHandler,
	upsertReComplexesHandler,
	upsertReMarketStatsHandler,
	upsertReSubscriptionsHandler
} from './realestate';
import type { ToolHandlerInput } from './register';

const BOT = 'bot-1';
const NOW = Date.parse('2026-12-08T10:00:00+09:00');
const auditIntent = vi.fn(async () => {});
const input = (args: Record<string, unknown>): ToolHandlerInput =>
	({
		args,
		ctx: { botClientId: BOT, scopes: ['realestate:write'] } as unknown as McpContext,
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
const sub = (o: Record<string, unknown> = {}) => ({ external_id: 'S-1', name: '공고 1', ...o });

async function err(p: Promise<unknown>): Promise<McpToolError> {
	try {
		await p;
	} catch (e) {
		return e as McpToolError;
	}
	throw new Error('expected rejection');
}

beforeEach(() => {
	vi.clearAllMocks();
	db.probeDealTypeColumn.mockResolvedValue({ present: false, error: null });
	reClock.now = () => NOW;
	db.findExistingRe.mockResolvedValue({ rows: [], missing: false, error: null });
	db.upsertReRows.mockImplementation(async (_r, _c, rows: Record<string, unknown>[]) => ({
		data: rows.map((r, i) => ({
			id: `id-${i}`,
			external_source: r.external_source,
			external_id: r.external_id
		})),
		error: null
	}));
	db.upsertReSnapshots.mockResolvedValue({ error: null });
	db.upsertReMarketStats.mockResolvedValue({ error: null });
	db.countReSeen.mockResolvedValue({
		data: { active: 97, seen: 97, gone: 0 },
		missing: false,
		error: null
	});
	db.latestReSyncRun.mockResolvedValue({ data: null, missing: false, error: null });
	db.recordReSyncRun.mockResolvedValue({ error: null });
});

describe('upsert_re_complexes', () => {
	it('dry_run은 아무것도 쓰지 않고 만들기·갱신 수만 센다', async () => {
		db.findExistingRe.mockResolvedValue({
			rows: [
				{
					id: 'a',
					external_source: 'zigbang',
					external_id: '37660',
					archived_at: null,
					source_bot_id: BOT,
					last_seen_date: null
				}
			],
			missing: false,
			error: null
		});
		const out = await upsertReComplexesHandler(
			input({ as_of: '2026-12-08', dry_run: true, items: [cx(), cx({ external_id: '1' })] })
		);
		expect(out.data).toMatchObject({ dry_run: true, created: 1, updated: 1, items: 2 });
		expect(db.upsertReRows).not.toHaveBeenCalled();
		expect(auditIntent).not.toHaveBeenCalled();
	});

	it('보낸 열만 쓰고 last_seen_date=as_of · 가격은 스냅샷으로, 보내지 않은 열(meta·점수)은 건드리지 않는다', async () => {
		const out = await upsertReComplexesHandler(
			input({
				as_of: '2026-12-08',
				dry_run: false,
				items: [cx({ med_price: 59600, ask_min: 57000 })]
			})
		);
		expect(auditIntent).toHaveBeenCalledTimes(1);
		const rows = db.upsertReRows.mock.calls[0][2] as Record<string, unknown>[];
		expect(rows[0]).toEqual({
			external_id: '37660',
			external_source: 'zigbang',
			name: '한울마을',
			sido: '경기도',
			is_target: true,
			last_seen_date: '2026-12-08'
		});
		expect(db.upsertReSnapshots.mock.calls[0][1]).toEqual([
			{ complex_id: 'id-0', as_of: '2026-12-08', med_price: 59600, ask_min: 57000 }
		]);
		expect(out.data).toMatchObject({ dry_run: false, created: 1, price_snapshots: 1 });
	});

	it('이미 더 늦은 날 본 항목은 last_seen을 뒤로 돌리지 않는다(과거 날짜 재전송 멱등)', async () => {
		db.findExistingRe.mockResolvedValue({
			rows: [
				{
					id: 'a',
					external_source: 'zigbang',
					external_id: '37660',
					archived_at: null,
					source_bot_id: BOT,
					last_seen_date: '2026-12-08'
				}
			],
			missing: false,
			error: null
		});
		await upsertReComplexesHandler(input({ as_of: '2026-12-07', dry_run: false, items: [cx()] }));
		expect((db.upsertReRows.mock.calls[0][2] as Record<string, unknown>[])[0].last_seen_date).toBe(
			'2026-12-08'
		);
	});

	it('보관된 단지·이 키가 만들지 않은 기존 행은 CONFLICT, 아무것도 쓰지 않는다', async () => {
		db.findExistingRe.mockResolvedValue({
			rows: [
				{
					id: 'a',
					external_source: 'zigbang',
					external_id: '1',
					archived_at: '2026-12-01',
					source_bot_id: BOT
				},
				{
					id: 'b',
					external_source: 'zigbang',
					external_id: '2',
					archived_at: null,
					source_bot_id: null
				}
			],
			missing: false,
			error: null
		});
		const e = await err(
			upsertReComplexesHandler(
				input({
					as_of: '2026-12-08',
					dry_run: false,
					items: [cx({ external_id: '1' }), cx({ external_id: '2' })]
				})
			)
		);
		expect(e.code).toBe('CONFLICT');
		expect(e.errors.map((i) => i.message).join('|')).toMatch(/archived.*1.*\|.*adopt.*2/s);
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('마이그레이션 전이면(열 없음) 아무것도 쓰지 않고 준비 안 됨', async () => {
		db.findExistingRe.mockResolvedValue({ rows: [], missing: true, error: null });
		const e = await err(
			upsertReComplexesHandler(input({ as_of: '2026-12-08', dry_run: false, items: [cx()] }))
		);
		expect(e.code).toBe('INTERNAL');
		expect(e.errors[0].message).toMatch(/migration pending/);
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it.each([
		['미래 날짜', { as_of: '2026-12-09' }],
		['14일보다 오래됨', { as_of: '2026-11-20' }],
		['없는 날짜', { as_of: '2026-02-30' }],
		['좌표 범위 밖', { items: [cx({ lat: 10, lng: 126 })] }],
		['같은 호출 안 중복', { items: [cx(), cx()] }],
		['모르는 열', { items: [cx({ owner_id: 'x' })] }],
		['별점 0.5 단위 아님', { items: [cx({ rating: 4.2 })] }],
		['dry_run 빠짐', { dry_run: undefined }]
	])('입력 검사: %s → VALIDATION, 쓰기 없음', async (_n, over) => {
		const args = { as_of: '2026-12-08', dry_run: false, items: [cx()], ...over };
		const e = await err(upsertReComplexesHandler(input(args)));
		expect(e.code).toBe('VALIDATION');
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});

	it('한 번에 50개 넘으면 거부', async () => {
		const items = Array.from({ length: 51 }, (_, i) => cx({ external_id: String(i) }));
		expect(
			(await err(upsertReComplexesHandler(input({ as_of: '2026-12-08', dry_run: true, items }))))
				.code
		).toBe('VALIDATION');
	});
});

describe('upsert_re_subscriptions', () => {
	it('날짜 순서·https 링크를 검사하고, 보낸 열만 쓰며 last_seen_date를 붙인다', async () => {
		const bad = await err(
			upsertReSubscriptionsHandler(
				input({
					as_of: '2026-12-08',
					dry_run: false,
					items: [sub({ apply_start: '2026-12-10', apply_end: '2026-12-09' })]
				})
			)
		);
		expect(bad.code).toBe('VALIDATION');
		const http = await err(
			upsertReSubscriptionsHandler(
				input({ as_of: '2026-12-08', dry_run: false, items: [sub({ link: 'http://x.kr' })] })
			)
		);
		expect(http.code).toBe('VALIDATION');
		await upsertReSubscriptionsHandler(
			input({
				as_of: '2026-12-08',
				dry_run: false,
				items: [sub({ apply_start: '2026-12-10', link: 'https://www.applyhome.co.kr/x' })]
			})
		);
		expect(db.upsertReRows.mock.calls[0][1]).toBe('subscriptions');
		expect((db.upsertReRows.mock.calls[0][2] as Record<string, unknown>[])[0]).toEqual({
			external_id: 'S-1',
			name: '공고 1',
			apply_start: '2026-12-10',
			link: 'https://www.applyhome.co.kr/x',
			last_seen_date: '2026-12-08'
		});
	});
});

describe('upsert_re_market_stats', () => {
	const st = (o: Record<string, unknown> = {}) => ({
		source: 'reb',
		cadence: 'weekly',
		as_of: '2026-12-07',
		published_at: '2026-12-08',
		region: '서울',
		metric: 'sale',
		value: 0.12,
		...o
	});
	it('같은 키 중복·미래 날짜 거부, 정상은 그대로 upsert', async () => {
		expect(
			(await err(upsertReMarketStatsHandler(input({ dry_run: false, stats: [st(), st()] })))).code
		).toBe('VALIDATION');
		expect(
			(
				await err(
					upsertReMarketStatsHandler(
						input({ dry_run: false, stats: [st({ published_at: '2026-12-09' })] })
					)
				)
			).code
		).toBe('VALIDATION');
		const out = await upsertReMarketStatsHandler(
			input({ dry_run: false, stats: [st(), st({ region: '경기' })] })
		);
		expect(out.data).toMatchObject({ stats: 2, latest_as_of: '2026-12-07' });
		expect(db.upsertReMarketStats.mock.calls[0][1]).toHaveLength(2);
	});
});

describe('complete_re_sync', () => {
	const args = (o: Record<string, unknown> = {}) => ({
		category: 'complexes',
		as_of: '2026-12-08',
		expected_count: 97,
		dry_run: false,
		...o
	});
	it('서버가 센 개수와 같을 때만 완료로 기록한다', async () => {
		const out = await completeReSyncHandler(input(args()));
		expect(db.recordReSyncRun).toHaveBeenCalledWith({}, 'complexes', '2026-12-08', 97);
		expect(out.data).toMatchObject({ dry_run: false, item_count: 97, gone_now: 0 });
	});

	it('개수가 다르면(일부만 올라온 날) 아무것도 표시하지 않는다', async () => {
		db.countReSeen.mockResolvedValue({
			data: { active: 97, seen: 60, gone: 37 },
			missing: false,
			error: null
		});
		const e = await err(completeReSyncHandler(input(args())));
		expect(e.code).toBe('VALIDATION');
		expect(e.errors[0].message).toMatch(/saw 60.*expected_count=97/);
		expect(db.recordReSyncRun).not.toHaveBeenCalled();
	});

	it('목록이 절반 아래로 줄면 confirm_shrink 없이는 거부, 있으면 통과', async () => {
		db.latestReSyncRun.mockResolvedValue({
			data: { category: 'complexes', as_of: '2026-12-07', item_count: 97, completed_at: 'x' },
			missing: false,
			error: null
		});
		db.countReSeen.mockResolvedValue({
			data: { active: 97, seen: 30, gone: 67 },
			missing: false,
			error: null
		});
		const e = await err(completeReSyncHandler(input(args({ expected_count: 30 }))));
		expect(e.errors[0].field).toBe('confirm_shrink');
		expect(db.recordReSyncRun).not.toHaveBeenCalled();
		await completeReSyncHandler(input(args({ expected_count: 30, confirm_shrink: true })));
		expect(db.recordReSyncRun).toHaveBeenCalledTimes(1);
	});

	it('첫 완료는 현재 보관 안 된 행 수를 기준으로 줄어듦을 본다', async () => {
		db.countReSeen.mockResolvedValue({
			data: { active: 97, seen: 10, gone: 87 },
			missing: false,
			error: null
		});
		const e = await err(completeReSyncHandler(input(args({ expected_count: 10 }))));
		expect(e.errors[0].field).toBe('confirm_shrink');
	});

	it('이미 완료된 더 늦은 날보다 과거 날짜는 거부, 같은 날 재완료는 허용(멱등)', async () => {
		db.latestReSyncRun.mockResolvedValue({
			data: { category: 'complexes', as_of: '2026-12-08', item_count: 97, completed_at: 'x' },
			missing: false,
			error: null
		});
		expect(
			(await err(completeReSyncHandler(input(args({ as_of: '2026-12-07' }))))).errors[0].field
		).toBe('as_of');
		await completeReSyncHandler(input(args()));
		expect(db.recordReSyncRun).toHaveBeenCalledTimes(1);
	});

	it('dry_run은 기록하지 않고, 테이블이 없으면 준비 안 됨', async () => {
		const out = await completeReSyncHandler(input(args({ dry_run: true })));
		expect(out.data).toMatchObject({ dry_run: true });
		expect(db.recordReSyncRun).not.toHaveBeenCalled();
		db.latestReSyncRun.mockResolvedValue({ data: null, missing: true, error: null });
		expect((await err(completeReSyncHandler(input(args())))).code).toBe('INTERNAL');
	});
});

describe('get_re_sync_status', () => {
	it('카테고리별 최근 완료일과 지금 없어진 수를 준다(완료 기록 없으면 0)', async () => {
		db.latestReSyncRun
			.mockResolvedValueOnce({
				data: { category: 'complexes', as_of: '2026-12-08', item_count: 95, completed_at: 'x' },
				missing: false,
				error: null
			})
			.mockResolvedValueOnce({ data: null, missing: false, error: null });
		db.countReSeen
			.mockResolvedValueOnce({
				data: { active: 97, seen: 95, gone: 2 },
				missing: false,
				error: null
			})
			.mockResolvedValueOnce({
				data: { active: 0, seen: 0, gone: 0 },
				missing: false,
				error: null
			});
		const out = await reSyncStatusHandler(input({}));
		expect(out.data.complexes).toMatchObject({
			latest_completed_as_of: '2026-12-08',
			latest_completed_label: '12월 8일 기준',
			gone_now: 2
		});
		expect(out.data.subscriptions).toMatchObject({ latest_completed_as_of: null, gone_now: 0 });
	});
});

describe('권한', () => {
	const names = [
		'upsert_re_complexes',
		'upsert_re_subscriptions',
		'upsert_re_market_stats',
		'complete_re_sync',
		'get_re_sync_status'
	];
	it('realestate:write 키만 쓰고, read·import:all 키는 못 쓴다', () => {
		for (const n of names) {
			expect(assertToolScope({ scopes: ['realestate:write'] }, n)).toBeNull();
			expect(assertToolScope({ scopes: ['read'] }, n)).not.toBeNull();
			expect(assertToolScope({ scopes: ['import:all'] }, n)).not.toBeNull();
			expect(importAllUnlocksTool(n)).toBe(false);
		}
	});
});
