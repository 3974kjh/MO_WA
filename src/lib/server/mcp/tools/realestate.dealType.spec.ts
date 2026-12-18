/**
 * re-deal-type MCP: deal_type 호출 단위 선택 인자(기본 sale), 마이그레이션 전 전세 요청은 '준비 안 됨', 전세 완료는 complexes_jeonse.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	findExistingRe: vi.fn(),
	probeDealTypeColumn: vi.fn(),
	probeRationaleColumn: vi.fn(),
	runCategoryOf: (cat: string, deal: string) =>
		cat === 'complexes' && deal === 'jeonse' ? 'complexes_jeonse' : cat,
	upsertReRows: vi.fn(),
	upsertReSnapshots: vi.fn(),
	countReSeen: vi.fn(),
	latestReSyncRun: vi.fn(),
	recordReSyncRun: vi.fn(),
	getReJeonseCriteria: vi.fn(),
	getReCriteria: vi.fn()
}));
vi.mock('$lib/server/repo', () => db);

import { McpToolError } from '../errors';
import {
	completeReSyncHandler,
	reClock,
	reSyncStatusHandler,
	upsertReComplexesHandler
} from './realestate';
import { getReCriteriaHandler } from './reCriteria';
import type { ToolHandlerInput } from './register';

const BOT = 'bot-1';
const NOW = Date.parse('2026-12-18T10:00:00+09:00');
const input = (args: Record<string, unknown>): ToolHandlerInput =>
	({
		args,
		ctx: { botClientId: BOT, botName: 'house-signal-boot', scopes: ['realestate:write'] },
		ruleIds: [],
		repo: {},
		auditIntent: vi.fn(async () => {})
	}) as unknown as ToolHandlerInput;
const cx = (o: Record<string, unknown> = {}) => ({
	external_id: '37660',
	name: '한울마을',
	sido: '서울특별시',
	is_target: true,
	...o
});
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
	reClock.now = () => NOW;
	db.probeDealTypeColumn.mockResolvedValue({ present: true, error: null });
	db.probeRationaleColumn.mockResolvedValue({ missing: false, error: null });
	db.findExistingRe.mockResolvedValue({ rows: [], missing: false, error: null });
	db.upsertReRows.mockImplementation(async (_r, _c, rows: Record<string, unknown>[]) => ({
		data: rows.map((r, i) => ({
			id: 'id-' + i,
			external_source: r.external_source,
			external_id: r.external_id
		})),
		error: null
	}));
	db.upsertReSnapshots.mockResolvedValue({ error: null });
	db.countReSeen.mockResolvedValue({
		data: { active: 5, seen: 5, gone: 0 },
		missing: false,
		error: null
	});
	db.latestReSyncRun.mockResolvedValue({ data: null, missing: false, error: null });
	db.recordReSyncRun.mockResolvedValue({ error: null });
});

describe('upsert_re_complexes deal_type', () => {
	it('보내지 않으면 매매(sale)로 찾고 저장한다', async () => {
		await upsertReComplexesHandler(input({ as_of: '2026-12-18', dry_run: false, items: [cx()] }));
		expect(db.findExistingRe).toHaveBeenCalledWith({}, 'complexes', ['37660'], 'sale', true);
		expect(db.upsertReRows.mock.calls[0][3]).toEqual({ deal: 'sale', dealColumn: true });
	});
	it('deal_type=jeonse 면 전세 행으로 저장하고 응답에 deal_type 을 준다', async () => {
		const out = await upsertReComplexesHandler(
			input({
				as_of: '2026-12-18',
				dry_run: false,
				deal_type: 'jeonse',
				items: [cx({ med_price: 38000 })]
			})
		);
		expect(db.findExistingRe).toHaveBeenCalledWith({}, 'complexes', ['37660'], 'jeonse', true);
		expect(db.upsertReRows.mock.calls[0][3]).toEqual({ deal: 'jeonse', dealColumn: true });
		expect(out.data).toMatchObject({ deal_type: 'jeonse', created: 1 });
		expect(db.upsertReSnapshots).toHaveBeenCalled();
	});
	it('마이그레이션 전: 매매는 예전처럼(dealColumn=false), 전세는 준비 안 됨·쓰기 없음', async () => {
		db.probeDealTypeColumn.mockResolvedValue({ present: false, error: null });
		await upsertReComplexesHandler(input({ as_of: '2026-12-18', dry_run: false, items: [cx()] }));
		expect(db.upsertReRows.mock.calls[0][3]).toEqual({ deal: 'sale', dealColumn: false });
		db.upsertReRows.mockClear();
		const e = await err(
			upsertReComplexesHandler(
				input({ as_of: '2026-12-18', dry_run: true, deal_type: 'jeonse', items: [cx()] })
			)
		);
		expect(e).toBeInstanceOf(McpToolError);
		expect(e.code).toBe('INTERNAL');
		expect(db.upsertReRows).not.toHaveBeenCalled();
	});
	it('모르는 deal_type 은 VALIDATION', async () => {
		const e = await err(
			upsertReComplexesHandler(
				input({ as_of: '2026-12-18', dry_run: true, deal_type: 'wolse', items: [cx()] })
			)
		);
		expect(e.code).toBe('VALIDATION');
	});
});

describe('complete_re_sync deal_type', () => {
	it('전세 완료는 complexes_jeonse 로 기록하고 전세 행만 센다', async () => {
		await completeReSyncHandler(
			input({
				category: 'complexes',
				deal_type: 'jeonse',
				as_of: '2026-12-18',
				expected_count: 5,
				dry_run: false
			})
		);
		expect(db.countReSeen).toHaveBeenCalledWith({}, 'complexes', '2026-12-18', {
			deal: 'jeonse',
			dealColumn: true
		});
		expect(db.latestReSyncRun).toHaveBeenCalledWith({}, 'complexes_jeonse');
		expect(db.recordReSyncRun).toHaveBeenCalledWith({}, 'complexes_jeonse', '2026-12-18', 5);
	});
	it('보내지 않으면 매매 완료(complexes) 그대로', async () => {
		await completeReSyncHandler(
			input({ category: 'complexes', as_of: '2026-12-18', expected_count: 5, dry_run: false })
		);
		expect(db.recordReSyncRun).toHaveBeenCalledWith({}, 'complexes', '2026-12-18', 5);
	});
	it('청약에 deal_type=jeonse 는 VALIDATION', async () => {
		const e = await err(
			completeReSyncHandler(
				input({
					category: 'subscriptions',
					deal_type: 'jeonse',
					as_of: '2026-12-18',
					expected_count: 1,
					dry_run: true
				})
			)
		);
		expect(e.code).toBe('VALIDATION');
	});
	it('마이그레이션 전 전세 완료는 준비 안 됨', async () => {
		db.probeDealTypeColumn.mockResolvedValue({ present: false, error: null });
		const e = await err(
			completeReSyncHandler(
				input({
					category: 'complexes',
					deal_type: 'jeonse',
					as_of: '2026-12-18',
					expected_count: 5,
					dry_run: false
				})
			)
		);
		expect(e.code).toBe('INTERNAL');
		expect(db.recordReSyncRun).not.toHaveBeenCalled();
	});
});

describe('get_re_sync_status deal_type', () => {
	it('기본 응답에는 전세 항목이 없고 매매 행만 센다', async () => {
		const out = await reSyncStatusHandler(input({}));
		expect(out.data).not.toHaveProperty('complexes_jeonse');
		expect(db.countReSeen).toHaveBeenCalledWith({}, 'complexes', '2026-12-18', {
			deal: 'sale',
			dealColumn: true
		});
	});
	it('deal_type=jeonse 면 complexes_jeonse 상태를 함께 준다', async () => {
		const out = await reSyncStatusHandler(input({ deal_type: 'jeonse' }));
		expect(out.data).toHaveProperty('complexes_jeonse');
		expect(db.latestReSyncRun).toHaveBeenCalledWith({}, 'complexes_jeonse');
	});
	it('마이그레이션 전 + deal_type=jeonse 면 ready=false', async () => {
		db.probeDealTypeColumn.mockResolvedValue({ present: false, error: null });
		const out = await reSyncStatusHandler(input({ deal_type: 'jeonse' }));
		expect((out.data as Record<string, unknown>).complexes_jeonse).toEqual({ ready: false });
	});
});

describe('get_re_criteria deal_type=jeonse', () => {
	it('저장된 전세 기준이 없으면 기본값(서울, 4억 이하)', async () => {
		db.getReJeonseCriteria.mockResolvedValue({ data: null, error: null });
		const out = await getReCriteriaHandler(input({ deal_type: 'jeonse' }));
		expect(out.data).toMatchObject({
			deal_type: 'jeonse',
			is_default: true,
			summary: '서울 · 4억 이하',
			defaults: { max_deposit_man: 40000, min_households: null }
		});
		expect(db.getReCriteria).not.toHaveBeenCalled();
	});
	it('보내지 않으면 매수 기준(기존)', async () => {
		db.getReCriteria.mockResolvedValue({ data: null, error: null });
		const out = await getReCriteriaHandler(input({}));
		expect(out.data).toHaveProperty('apply_note');
		expect(db.getReJeonseCriteria).not.toHaveBeenCalled();
	});
});
