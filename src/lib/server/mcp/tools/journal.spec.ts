import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuditRecorder, createImmediateWaitUntil, createMemoryAuditSink } from '../audit';
import { createStubMcpContext } from '../testing';
import type { McpContext, McpToolResult } from '../types';

type Row = Record<string, unknown>;

const BOT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_BOT = '00000000-0000-4000-8000-000000000002';
const INSTR_ID = '11111111-1111-4111-8111-111111111111';

const db = vi.hoisted(() => ({
	journal: [] as Row[],
	instruments: [] as Row[],
	created: [] as Row[],
	updated: [] as Array<{ id: string; patch: Row }>,
	archivedIds: [] as string[],
	positionWrites: [] as string[],
	/** B7: 다음 쓰기를 이 오류로 실패시킨다(마이그레이션 전 흉내) */
	writeError: null as null | { code: string; message: string },
	/** R1 M-1: 봇이 읽은 뒤 쓰기 전에 사용자가 확정한 경우를 흉내(쓰기 직전에 reviewed_at을 찍는다) */
	confirmBeforeWrite: false,
	lastUpdateOpts: null as null | { unconfirmedOnly?: boolean },
	/** B8: 다음 보관을 이 오류로 실패시킨다(DB 가드 흉내) */
	archiveError: null as null | { code: string; message: string }
}));

vi.mock('$lib/server/repo', () => {
	const ok = <T>(data: T) => ({ data, error: null });
	const positionWrite = (name: string) => async () => {
		db.positionWrites.push(name);
		return ok(null);
	};
	return {
		listInstruments: async () => ok(db.instruments),
		getInstrumentByTicker: async (_r: unknown, ticker: string) =>
			ok(db.instruments.find((i) => i.ticker === ticker) ?? null),
		listJournalEntries: async () => ok(db.journal),
		createJournalEntry: async (_r: unknown, input: Row) => {
			if (db.writeError) return { data: null, error: db.writeError };
			const existing = input.client_ref
				? db.journal.find((r) => r.client_ref === input.client_ref)
				: undefined;
			if (existing) return ok(existing);
			db.created.push(input);
			const row = {
				id: `je-${db.journal.length + 1}`,
				archived_at: null,
				source_bot_id: BOT_ID,
				client_ref: null,
				tickers: [],
				...input
			};
			db.journal.push(row);
			return ok(row);
		},
		updateJournalEntry: async (
			_r: unknown,
			id: string,
			patch: Row,
			opts?: { unconfirmedOnly?: boolean }
		) => {
			if (db.writeError) return { data: null, error: db.writeError };
			db.lastUpdateOpts = opts ?? null;
			const row = db.journal.find((r) => r.id === id);
			if (db.confirmBeforeWrite && row) row.reviewed_at = '2026-12-10T00:00:00Z';
			// 실제 repo: unconfirmedOnly면 WHERE reviewed_at is null — 이미 확정됐으면 0행(data null)
			if (opts?.unconfirmedOnly && row?.reviewed_at) return ok(null);
			db.updated.push({ id, patch });
			if (row) Object.assign(row, patch);
			return ok(row ?? null);
		},
		archiveJournalEntry: async (_r: unknown, id: string) => {
			if (db.archiveError) return { error: db.archiveError };
			db.archivedIds.push(id);
			const row = db.journal.find((r) => r.id === id);
			if (row) row.archived_at = '2026-11-21T00:00:00Z';
			return { error: null };
		},
		createPosition: positionWrite('createPosition'),
		updatePosition: positionWrite('updatePosition'),
		createPositionProposal: positionWrite('createPositionProposal')
	};
});

const ALL_SCOPES = ['read', 'journal:write'];

type ToolCb = (args: unknown, extra?: unknown) => Promise<McpToolResult>;

async function harness(ctxOverrides: Partial<McpContext> = {}) {
	const { registerJournalTools } = await import('./journal');
	const ctx = createStubMcpContext({
		scopes: ALL_SCOPES,
		botClientId: BOT_ID,
		...ctxOverrides
	});
	const tools = new Map<string, ToolCb>();
	const server = {
		registerTool: (name: string, _config: unknown, cb: ToolCb) => tools.set(name, cb)
	} as unknown as McpServer;
	const sink = createMemoryAuditSink();
	const recorder = createAuditRecorder({ sink, waitUntil: createImmediateWaitUntil() });
	registerJournalTools({
		server,
		ctx,
		repo: { actor: { kind: 'bot', ownerId: ctx.ownerId, botClientId: ctx.botClientId } } as never,
		recorder,
		metaBase: {}
	});
	return {
		tools,
		sink,
		async call(name: string, args: Record<string, unknown>) {
			const cb = tools.get(name);
			if (!cb) throw new Error(`tool not registered: ${name}`);
			const result = await cb(args);
			await recorder.drain();
			return result;
		}
	};
}

function errorOf(result: McpToolResult) {
	expect(result.isError).toBe(true);
	return (result as Extract<McpToolResult, { isError: true }>).structuredContent;
}

function dataOf(result: McpToolResult) {
	expect(result.isError).not.toBe(true);
	return result.structuredContent as Row & { warnings?: Array<{ rule: string; message: string }> };
}

function ruleIds(result: McpToolResult): string[] {
	return errorOf(result).errors.map((e) => e.rule);
}

function buyArgs(overrides: Row = {}): Row {
	return {
		entry_date: '2026-11-20',
		kind: 'buy',
		state: 'done',
		title: '삼성전자 매수',
		ticker: '005930',
		price: 70000,
		qty: 10,
		currency: 'KRW',
		...overrides
	};
}

function thoughtArgs(overrides: Row = {}): Row {
	return {
		entry_date: '2026-11-20',
		kind: 'thought',
		state: 'pending',
		title: '시장 메모',
		...overrides
	};
}

beforeEach(() => {
	db.journal = [];
	db.created = [];
	db.updated = [];
	db.archivedIds = [];
	db.positionWrites = [];
	db.writeError = null;
	db.confirmBeforeWrite = false;
	db.lastUpdateOpts = null;
	db.archiveError = null;
	db.instruments = [
		{ id: INSTR_ID, ticker: '005930', name: '삼성전자', market: 'KRX', archived_at: null },
		{
			id: '22222222-2222-4222-8222-222222222222',
			ticker: 'GOOGL',
			name: 'Alphabet',
			market: 'NASDAQ',
			archived_at: null
		}
	];
});

describe('registration', () => {
	it('registers the journal tools only for keys with journal:write', async () => {
		const withScope = await harness();
		expect([...withScope.tools.keys()].sort()).toEqual([
			'add_journal_entry',
			'archive_journal_entry',
			'update_journal_entry'
		]);
		const readOnly = await harness({ scopes: ['read'] });
		expect(readOnly.tools.size).toBe(0);
	});
});

describe('add_journal_entry', () => {
	it('creates a thought without an instrument', async () => {
		const h = await harness();
		const out = dataOf(await h.call('add_journal_entry', thoughtArgs()));
		expect(out).toMatchObject({ id: 'je-1', created: true });
		expect(out.warnings).toBeUndefined();
		expect(db.created[0]).toMatchObject({ kind: 'thought', title: '시장 메모' });
		expect(db.created[0].instrument_id).toBeUndefined();
		expect(h.sink.rows[0].affected_ids).toEqual([{ table: 'journal_entries', id: 'je-1' }]);
	});

	it('replays the same client_ref with created:false and no second row (Q-08)', async () => {
		const h = await harness();
		const args = thoughtArgs({ client_ref: 'bot-run-42' });
		const first = dataOf(await h.call('add_journal_entry', args));
		const second = dataOf(await h.call('add_journal_entry', args));
		expect(first).toMatchObject({ id: 'je-1', created: true });
		expect(second).toMatchObject({ id: 'je-1', created: false });
		expect(db.created).toHaveLength(1);
	});

	it('rejects a buy missing price with R-VAL-J02', async () => {
		const h = await harness();
		const result = await h.call('add_journal_entry', buyArgs({ price: undefined }));
		expect(ruleIds(result)).toContain('R-VAL-J02');
		expect(errorOf(result).code).toBe('VALIDATION');
		expect(db.created).toHaveLength(0);
	});

	it('rejects a buy without any instrument (J02 + J03)', async () => {
		const h = await harness();
		const result = await h.call('add_journal_entry', buyArgs({ ticker: undefined }));
		expect(ruleIds(result)).toEqual(expect.arrayContaining(['R-VAL-J02', 'R-VAL-J03']));
		expect(db.created).toHaveLength(0);
	});

	it('rejects a buy whose ticker is unknown', async () => {
		const h = await harness();
		const result = await h.call('add_journal_entry', buyArgs({ ticker: 'NOPE' }));
		expect(ruleIds(result)).toContain('R-VAL-C04');
		expect(db.created).toHaveLength(0);
	});

	it('rejects price without currency (R-VAL-J05)', async () => {
		const h = await harness();
		const result = await h.call(
			'add_journal_entry',
			thoughtArgs({ price: 1000, currency: undefined })
		);
		expect(ruleIds(result)).toContain('R-VAL-J05');
	});

	it('buy success resolves the ticker and warns R-PERM-02 without touching positions', async () => {
		const h = await harness();
		const out = dataOf(await h.call('add_journal_entry', buyArgs()));
		expect(out).toMatchObject({ id: 'je-1', created: true });
		expect(out.warnings).toEqual([{ rule: 'R-PERM-02', message: '제안 필요' }]);
		expect(db.created[0]).toMatchObject({ kind: 'buy', instrument_id: INSTR_ID, price: 70000 });
		expect(db.created[0].ticker).toBeUndefined();
		// FE-10 filters on tickers[] — instrument code is filled in even when omitted
		expect(db.created[0].tickers).toEqual(['005930']);
		expect(db.positionWrites).toEqual([]);
		expect(h.sink.rows[0].warnings).toEqual([{ rule: 'R-PERM-02', message: '제안 필요' }]);
	});

	it('buy/sell fills instrument ticker into tickers[] without duplicating', async () => {
		const h = await harness();
		dataOf(await h.call('add_journal_entry', buyArgs({ tickers: ['005930', 'GOOGL'] })));
		expect(db.created[0].tickers).toEqual(['005930', 'GOOGL']);
		dataOf(
			await h.call(
				'add_journal_entry',
				buyArgs({
					kind: 'sell',
					ticker: undefined,
					instrument_id: INSTR_ID,
					client_ref: 'sell-1',
					tickers: undefined
				})
			)
		);
		expect(db.created[1].tickers).toEqual(['005930']);
	});

	it('sell success with instrument_id also warns R-PERM-02, no position writes', async () => {
		const h = await harness();
		const out = dataOf(
			await h.call(
				'add_journal_entry',
				buyArgs({ kind: 'sell', ticker: undefined, instrument_id: INSTR_ID })
			)
		);
		expect(out.warnings?.map((w) => w.rule)).toEqual(['R-VAL-J09', 'R-PERM-02']);
		expect(db.created[0].tickers).toEqual(['005930']);
		expect(db.positionWrites).toEqual([]);
	});

	describe('R-VAL-J09 (B5: sell without avg_price)', () => {
		const sellArgs = (o: Row = {}) =>
			buyArgs({ kind: 'sell', ticker: undefined, instrument_id: INSTR_ID, ...o });

		it('sell without avg_price: WARN only, row is saved, ruleIds and audit carry it', async () => {
			const h = await harness();
			const result = await h.call('add_journal_entry', sellArgs());
			const out = dataOf(result);
			expect(out).toMatchObject({ id: 'je-1', created: true });
			expect(out.warnings?.map((w) => w.rule)).toContain('R-VAL-J09');
			expect(out.warnings?.find((w) => w.rule === 'R-VAL-J09')?.message).toMatch(/avg_price/);
			expect(db.created).toHaveLength(1);
			expect(h.sink.rows[0].warnings?.map((w) => w.rule)).toContain('R-VAL-J09');
		});

		it('sell with avg_price: no J09 (only the R-PERM-02 proposal notice)', async () => {
			const h = await harness();
			const out = dataOf(await h.call('add_journal_entry', sellArgs({ avg_price: 65000 })));
			expect(out.warnings?.map((w) => w.rule)).toEqual(['R-PERM-02']);
			expect(db.created[0]).toMatchObject({ avg_price: 65000 });
		});

		it.each([[null], [undefined]])('sell with avg_price=%s still only warns', async (avg) => {
			const h = await harness();
			const out = dataOf(await h.call('add_journal_entry', sellArgs({ avg_price: avg })));
			expect(out.warnings?.map((w) => w.rule)).toContain('R-VAL-J09');
			expect(db.created).toHaveLength(1);
		});

		it('buy and thought never get J09', async () => {
			const h = await harness();
			expect(
				dataOf(await h.call('add_journal_entry', buyArgs())).warnings?.map((w) => w.rule)
			).toEqual(['R-PERM-02']);
			expect(
				dataOf(await h.call('add_journal_entry', thoughtArgs({ client_ref: 't1' }))).warnings ?? []
			).toEqual([]);
		});

		it('avg_price <= 0 is still rejected by R-VAL-J05 (not downgraded to a warning)', async () => {
			const h = await harness();
			const result = await h.call('add_journal_entry', sellArgs({ avg_price: 0 }));
			expect(ruleIds(result)).toContain('R-VAL-J05');
			expect(db.created).toHaveLength(0);
		});

		it('migration scope warns too and still saves', async () => {
			const h = await harness({ scopes: [...ALL_SCOPES, 'import:all'] });
			const out = dataOf(await h.call('add_journal_entry', sellArgs()));
			expect(out.warnings?.map((w) => w.rule)).toContain('R-VAL-J09');
		});
	});

	it('rejects an unknown code in tickers[]', async () => {
		const h = await harness();
		const result = await h.call('add_journal_entry', thoughtArgs({ tickers: ['005930', 'ZZZZ'] }));
		expect(errorOf(result).errors).toEqual([
			expect.objectContaining({ rule: 'R-VAL-C04', field: 'tickers' })
		]);
		expect(db.created).toHaveLength(0);
	});

	it('accepts known tickers[] and warns R-VAL-J08 when tags carry ticker codes', async () => {
		const h = await harness();
		const out = dataOf(
			await h.call('add_journal_entry', thoughtArgs({ tickers: ['005930'], tags: ['GOOGL', 'AI'] }))
		);
		expect(out.warnings?.map((w) => w.rule)).toEqual(['R-VAL-J08']);
		expect(db.created[0]).toMatchObject({ tickers: ['005930'] });
		expect(db.created[0].tags).toBeUndefined();
	});

	it('validates required fields and enums', async () => {
		const h = await harness();
		const result = await h.call('add_journal_entry', {
			entry_date: '2026-13-40',
			kind: 'dream',
			state: 'done',
			title: ''
		});
		expect(ruleIds(result)).toEqual(
			expect.arrayContaining(['R-VAL-T01', 'R-VAL-J01', 'R-VAL-S05'])
		);
	});
});

describe('update_journal_entry', () => {
	it('updates own entry with a patch', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		const out = dataOf(
			await h.call('update_journal_entry', {
				id: 'je-1',
				patch: { state: 'done', memo_md: '정리' }
			})
		);
		expect(out).toMatchObject({ id: 'je-1', updated: true });
		expect(db.updated[0]).toEqual({ id: 'je-1', patch: { state: 'done', memo_md: '정리' } });
	});

	it('rejects another bot row with R-PERM-01', async () => {
		db.journal = [
			{ id: 'je-x', kind: 'thought', archived_at: null, source_bot_id: OTHER_BOT, tickers: [] }
		];
		const h = await harness();
		const result = await h.call('update_journal_entry', { id: 'je-x', patch: { state: 'done' } });
		expect(ruleIds(result)).toEqual(['R-PERM-01']);
		expect(db.updated).toHaveLength(0);
	});

	it('rejects a user-written row (null source_bot_id) with R-PERM-01', async () => {
		db.journal = [{ id: 'je-u', kind: 'thought', archived_at: null, source_bot_id: null }];
		const h = await harness();
		const result = await h.call('update_journal_entry', { id: 'je-u', patch: { state: 'done' } });
		expect(ruleIds(result)).toEqual(['R-PERM-01']);
	});

	it('re-checks trade rules on the merged row and warns on success', async () => {
		const h = await harness();
		await h.call('add_journal_entry', buyArgs());
		const bad = await h.call('update_journal_entry', { id: 'je-1', patch: { currency: null } });
		expect(ruleIds(bad)).toEqual(expect.arrayContaining(['R-VAL-J02']));
		const good = dataOf(
			await h.call('update_journal_entry', { id: 'je-1', patch: { price: 71000 } })
		);
		expect(good.warnings?.map((w) => w.rule)).toEqual(['R-PERM-02']);
		expect(db.positionWrites).toEqual([]);
	});

	describe('R-VAL-J09 on update (merged row)', () => {
		const sellArgs = (o: Row = {}) =>
			buyArgs({ kind: 'sell', ticker: undefined, instrument_id: INSTR_ID, ...o });

		it('changing a buy into a sell without avg_price warns; with avg_price in the patch it does not', async () => {
			const h = await harness();
			await h.call('add_journal_entry', buyArgs());
			const warn = dataOf(
				await h.call('update_journal_entry', { id: 'je-1', patch: { kind: 'sell' } })
			);
			expect(warn.warnings?.map((w) => w.rule)).toEqual(['R-VAL-J09', 'R-PERM-02']);
			expect(db.updated).toHaveLength(1);
			const ok = dataOf(
				await h.call('update_journal_entry', { id: 'je-1', patch: { avg_price: 66000 } })
			);
			expect(ok.warnings ?? []).toEqual([]);
		});

		it('uses the existing row avg_price when the patch does not touch it', async () => {
			const h = await harness();
			await h.call('add_journal_entry', sellArgs({ avg_price: 65000 }));
			const out = dataOf(
				await h.call('update_journal_entry', { id: 'je-1', patch: { price: 71000 } })
			);
			expect(out.warnings?.map((w) => w.rule)).toEqual(['R-PERM-02']);
		});

		it('clearing avg_price on a sell warns (still saved)', async () => {
			const h = await harness();
			await h.call('add_journal_entry', sellArgs({ avg_price: 65000 }));
			const out = dataOf(
				await h.call('update_journal_entry', { id: 'je-1', patch: { avg_price: null } })
			);
			expect(out.warnings?.map((w) => w.rule)).toEqual(['R-VAL-J09']);
			expect(db.updated.at(-1)?.patch).toEqual({ avg_price: null });
		});

		it('an unrelated patch (memo) on an old sell without avg_price does not re-warn', async () => {
			const h = await harness();
			await h.call('add_journal_entry', sellArgs());
			const out = dataOf(
				await h.call('update_journal_entry', { id: 'je-1', patch: { memo_md: '메모' } })
			);
			expect(out.warnings ?? []).toEqual([]);
		});
	});

	it('rejects unknown tickers in a patch and non-updatable keys', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		const unknownTicker = await h.call('update_journal_entry', {
			id: 'je-1',
			patch: { tickers: ['ZZZZ'] }
		});
		expect(ruleIds(unknownTicker)).toContain('R-VAL-C04');
		const clientRef = await h.call('update_journal_entry', {
			id: 'je-1',
			patch: { client_ref: 'new' }
		});
		expect(errorOf(clientRef).code).toBe('VALIDATION');
		expect(db.updated).toHaveLength(0);
	});

	it('returns NOT_FOUND for a missing id', async () => {
		const h = await harness();
		const result = await h.call('update_journal_entry', { id: 'nope', patch: { state: 'done' } });
		expect(errorOf(result).code).toBe('NOT_FOUND');
	});
});

describe('archive_journal_entry', () => {
	it('archives own entry', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		const out = dataOf(await h.call('archive_journal_entry', { id: 'je-1' }));
		expect(out).toMatchObject({ id: 'je-1', archived: true });
		expect(db.archivedIds).toEqual(['je-1']);
	});

	it('rejects archiving another bot row with R-PERM-01', async () => {
		db.journal = [{ id: 'je-x', archived_at: null, source_bot_id: OTHER_BOT }];
		const h = await harness();
		const result = await h.call('archive_journal_entry', { id: 'je-x' });
		expect(ruleIds(result)).toEqual(['R-PERM-01']);
		expect(db.archivedIds).toHaveLength(0);
	});

	it('is idempotent on an already archived own entry', async () => {
		db.journal = [{ id: 'je-a', archived_at: '2026-11-01T00:00:00Z', source_bot_id: BOT_ID }];
		const h = await harness();
		const out = dataOf(await h.call('archive_journal_entry', { id: 'je-a' }));
		expect(out.archived).toBe(true);
		expect(db.archivedIds).toHaveLength(0);
	});
});

describe('B7 복기 초안(review_md · principle_checks, Q7)', () => {
	it('봇은 복기·원칙 체크(kept/na) 초안을 쓸 수 있고 reviewed_at은 서버가 찍지 않는다', async () => {
		const h = await harness();
		const out = dataOf(
			await h.call(
				'add_journal_entry',
				buyArgs({
					review_md: '  계획대로 1회차만 샀다  ',
					principle_checks: { 'TR-12-STOP-LINE': 'kept', 'TR-08-PLAN-FIELDS': 'na' }
				})
			)
		);
		expect(out).toMatchObject({ created: true });
		expect(db.created[0]).toMatchObject({
			review_md: '계획대로 1회차만 샀다',
			principle_checks: { 'TR-08-PLAN-FIELDS': 'na', 'TR-12-STOP-LINE': 'kept' }
		});
		expect(db.created[0]).not.toHaveProperty('reviewed_at');
		// 조항 순서(PRINCIPLE_CLAUSES)대로 정리된다
		expect(Object.keys(db.created[0].principle_checks as Row)).toEqual([
			'TR-08-PLAN-FIELDS',
			'TR-12-STOP-LINE'
		]);
	});

	it("봇이 'broken'을 보내면 R-PERM-19로 거부(서버에서 막음, 저장 없음)", async () => {
		const h = await harness();
		const res = await h.call(
			'add_journal_entry',
			thoughtArgs({ principle_checks: { 'TR-12-STOP-LINE': 'broken' } })
		);
		expect(ruleIds(res)).toEqual(['R-PERM-19']);
		expect(db.created).toHaveLength(0);
	});

	it('PRINCIPLE_CLAUSES에 없는 조항·모르는 값·배열은 R-VAL-J11', async () => {
		const h = await harness();
		for (const pc of [{ 'TR-99-FAKE': 'kept' }, { 'TR-12-STOP-LINE': 'maybe' }, ['kept'], 'kept']) {
			const res = await h.call('add_journal_entry', thoughtArgs({ principle_checks: pc }));
			expect(ruleIds(res), JSON.stringify(pc)).toEqual(['R-VAL-J11']);
		}
		expect(db.created).toHaveLength(0);
	});

	it('review_md 4,000자 초과·문자열 아님은 R-VAL-J10, 빈 글은 null', async () => {
		const h = await harness();
		expect(
			ruleIds(await h.call('add_journal_entry', thoughtArgs({ review_md: '가'.repeat(4001) })))
		).toEqual(['R-VAL-J10']);
		expect(ruleIds(await h.call('add_journal_entry', thoughtArgs({ review_md: 3 })))).toEqual([
			'R-VAL-J10'
		]);
		dataOf(await h.call('add_journal_entry', thoughtArgs({ review_md: '가'.repeat(4000) })));
		dataOf(await h.call('add_journal_entry', thoughtArgs({ review_md: '   ' })));
		expect(db.created.map((r) => (r.review_md as string | null)?.length ?? null)).toEqual([
			4000,
			null
		]);
	});

	it('update: 자기 행 초안은 바꿀 수 있고, null이면 비운다', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		dataOf(
			await h.call('update_journal_entry', {
				id: 'je-1',
				patch: { review_md: '초안', principle_checks: { 'TR-09-NO-MERGE': 'kept' } }
			})
		);
		expect(db.updated[0].patch).toEqual({
			review_md: '초안',
			principle_checks: { 'TR-09-NO-MERGE': 'kept' }
		});
		dataOf(await h.call('update_journal_entry', { id: 'je-1', patch: { principle_checks: null } }));
		expect(db.updated[1].patch).toEqual({ principle_checks: {} });
	});

	it('update: 사용자가 확정한 복기(reviewed_at)는 봇이 못 바꾼다(R-PERM-19, CONFLICT) — 다른 칸은 그대로 된다', async () => {
		db.journal = [
			{
				id: 'je-9',
				source_bot_id: BOT_ID,
				archived_at: null,
				kind: 'thought',
				tickers: [],
				review_md: '사용자 확정',
				reviewed_at: '2026-12-09T00:00:00Z',
				principle_checks: { 'TR-12-STOP-LINE': 'broken' }
			}
		];
		const h = await harness();
		const res = await h.call('update_journal_entry', {
			id: 'je-9',
			patch: { review_md: '봇이 덮어쓰기' }
		});
		expect(errorOf(res).code).toBe('CONFLICT');
		expect(ruleIds(res)).toEqual(['R-PERM-19']);
		const res2 = await h.call('update_journal_entry', {
			id: 'je-9',
			patch: { principle_checks: { 'TR-12-STOP-LINE': 'kept' } }
		});
		expect(ruleIds(res2)).toEqual(['R-PERM-19']);
		expect(db.updated).toHaveLength(0);
		dataOf(await h.call('update_journal_entry', { id: 'je-9', patch: { memo_md: '메모만' } }));
		expect(db.updated[0].patch).toEqual({ memo_md: '메모만' });
	});

	it('update: reviewed_at은 patch로 보낼 수 없다(사용자 확정 위조 금지)', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		const res = await h.call('update_journal_entry', {
			id: 'je-1',
			patch: { reviewed_at: '2026-12-10T00:00:00Z' }
		});
		expect(ruleIds(res)).toEqual(['R-SYS-01']);
		expect(db.updated).toHaveLength(0);
	});

	it('다른 봇·사용자 행의 복기는 기존 규칙대로 R-PERM-01', async () => {
		db.journal = [
			{ id: 'je-u', source_bot_id: null, archived_at: null, kind: 'buy', tickers: [] },
			{ id: 'je-o', source_bot_id: OTHER_BOT, archived_at: null, kind: 'buy', tickers: [] }
		];
		const h = await harness();
		for (const id of ['je-u', 'je-o']) {
			const res = await h.call('update_journal_entry', { id, patch: { review_md: 'x' } });
			expect(ruleIds(res)).toEqual(['R-PERM-01']);
		}
	});

	it('R1 M-1: 읽은 뒤 사용자가 확정하면 쓰기가 0행이 되어 CONFLICT R-PERM-19(덮어쓰지 않음)', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		db.confirmBeforeWrite = true;
		const res = await h.call('update_journal_entry', {
			id: 'je-1',
			patch: { review_md: '봇이 덮음', principle_checks: { 'TR-12-STOP-LINE': 'na' } }
		});
		expect(errorOf(res).code).toBe('CONFLICT');
		expect(ruleIds(res)).toEqual(['R-PERM-19']);
		expect(db.lastUpdateOpts).toEqual({ unconfirmedOnly: true });
		expect(db.updated).toHaveLength(0);
	});

	it('R1 M-1: 복기 칸을 건드리지 않는 수정에는 확정 조건을 걸지 않는다(제목·메모는 확정 뒤에도 됨)', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		dataOf(await h.call('update_journal_entry', { id: 'je-1', patch: { title: '새 제목' } }));
		expect(db.lastUpdateOpts).toEqual({ unconfirmedOnly: false });
	});

	it('R1 M-1: DB 가드(트리거)가 막으면 같은 CONFLICT R-PERM-19', async () => {
		const h = await harness();
		await h.call('add_journal_entry', thoughtArgs());
		db.writeError = {
			code: '42501',
			message: '[R-PERM-19] review already confirmed by the user'
		};
		const res = await h.call('update_journal_entry', { id: 'je-1', patch: { review_md: 'x' } });
		expect(errorOf(res).code).toBe('CONFLICT');
		expect(ruleIds(res)).toEqual(['R-PERM-19']);
	});

	it('R1 Nit 3: 사용자가 확정한 복기가 있는 일지는 봇이 보관하지 못한다(통계에서 빠지지 않게)', async () => {
		db.journal = [
			{
				id: 'je-c',
				source_bot_id: BOT_ID,
				archived_at: null,
				kind: 'thought',
				tickers: [],
				reviewed_at: '2026-12-09T00:00:00Z'
			}
		];
		const h = await harness();
		const res = await h.call('archive_journal_entry', { id: 'je-c' });
		expect(errorOf(res).code).toBe('CONFLICT');
		expect(ruleIds(res)).toEqual(['R-PERM-19']);
		expect(db.archivedIds).toHaveLength(0);
	});

	it('R1 Nit 2: 모르는 키가 아주 많아도 issue 하나·작은 응답(허용 목록은 한 번만)', async () => {
		const h = await harness();
		const many = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, 'kept']));
		const res = await h.call('add_journal_entry', thoughtArgs({ principle_checks: many }));
		expect(ruleIds(res)).toEqual(['R-VAL-J11']);
		expect(JSON.stringify(res).length).toBeLessThan(4000);
		expect(db.created).toHaveLength(0);
	});

	it('마이그레이션 전(칸 없음)에 복기 칸을 보내면 500이 아니라 VALIDATION R-SYS-01로 안내', async () => {
		const h = await harness();
		db.writeError = {
			code: 'PGRST204',
			message: "Could not find the 'review_md' column of 'journal_entries' in the schema cache"
		};
		const res = await h.call('add_journal_entry', thoughtArgs({ review_md: '초안' }));
		expect(errorOf(res).code).toBe('VALIDATION');
		expect(ruleIds(res)).toEqual(['R-SYS-01']);
		expect(errorOf(res).errors[0].message).toContain('migration pending');
	});

	it('복기 칸 없이 보내는 기존 호출은 그대로(봇 계약 변화 없음)', async () => {
		const h = await harness();
		dataOf(await h.call('add_journal_entry', thoughtArgs()));
		expect(db.created[0]).not.toHaveProperty('review_md');
		expect(db.created[0]).not.toHaveProperty('principle_checks');
	});
});

describe('B8 위험 키·보관 경쟁', () => {
	const draftRow = () => ({
		id: 'je-d',
		source_bot_id: BOT_ID,
		archived_at: null,
		kind: 'thought',
		tickers: [],
		review_md: '초안',
		reviewed_at: null,
		principle_checks: { 'TR-12-STOP-LINE': 'kept' }
	});

	it('update: principle_checks에 __proto__·constructor·prototype만 보내면 R-VAL-J11, 기존 초안 체크는 그대로', async () => {
		for (const raw of [
			'{"constructor":"kept"}',
			'{"__proto__":"kept"}',
			'{"prototype":"na"}',
			'{"constructor":"kept","TR-09-NO-MERGE":"kept"}'
		]) {
			db.journal = [draftRow()];
			db.updated = [];
			const h = await harness();
			const res = await h.call('update_journal_entry', {
				id: 'je-d',
				patch: { principle_checks: JSON.parse(raw) }
			});
			expect(errorOf(res).code, raw).toBe('VALIDATION');
			expect(ruleIds(res), raw).toEqual(['R-VAL-J11']);
			expect(db.updated, raw).toHaveLength(0);
			expect(db.journal[0].principle_checks).toEqual({ 'TR-12-STOP-LINE': 'kept' });
		}
	});

	it('add: principle_checks 안의 위험 키도 R-VAL-J11(저장 없음)', async () => {
		const h = await harness();
		const res = await h.call(
			'add_journal_entry',
			thoughtArgs({ principle_checks: JSON.parse('{"constructor":"kept"}') })
		);
		expect(ruleIds(res)).toEqual(['R-VAL-J11']);
		expect(errorOf(res).errors[0].message).toContain("'constructor'");
		expect(db.created).toHaveLength(0);
	});

	it('principle_checks 밖의 위험 키는 예전처럼 조용히 버리고 진행(다른 칸·다른 도구 동작 그대로)', async () => {
		const h = await harness();
		dataOf(
			await h.call('add_journal_entry', { ...thoughtArgs(), ...JSON.parse('{"constructor":"x"}') })
		);
		expect(db.created).toHaveLength(1);
		expect(db.created[0]).not.toHaveProperty('constructor');
	});

	it('빈 {}를 직접 보내면 예전처럼 비운다(문서화된 동작) — 위험 키가 섞인 경우만 막는다', async () => {
		db.journal = [draftRow()];
		const h = await harness();
		dataOf(await h.call('update_journal_entry', { id: 'je-d', patch: { principle_checks: {} } }));
		expect(db.updated[0].patch).toEqual({ principle_checks: {} });
	});

	it('R1-2: 보관 중 DB 가드가 [R-PERM-19]로 막으면 VALIDATION이 아니라 CONFLICT R-PERM-19', async () => {
		db.journal = [draftRow()];
		db.archiveError = {
			code: '42501',
			message: '[R-PERM-19] bots cannot archive an entry with a confirmed review'
		};
		const h = await harness();
		const res = await h.call('archive_journal_entry', { id: 'je-d' });
		expect(errorOf(res).code).toBe('CONFLICT');
		expect(ruleIds(res)).toEqual(['R-PERM-19']);
	});

	it('실제 입력 스키마(zod)를 거쳐도 __proto__ 키가 살아 남아 공용 문에서 기록·거부된다(z.record처럼 몰래 지우지 않음)', async () => {
		const { registerJournalTools } = await import('./journal');
		const { z } = await import('zod');
		type Shape = Parameters<typeof z.object>[0];
		const schemas = new Map<string, unknown>();
		registerJournalTools({
			server: {
				registerTool: (name: string, config: { inputSchema: unknown }) =>
					schemas.set(name, config.inputSchema)
			} as never,
			ctx: createStubMcpContext({ scopes: ALL_SCOPES, botClientId: BOT_ID }),
			repo: {} as never,
			recorder: createAuditRecorder({
				sink: createMemoryAuditSink(),
				waitUntil: createImmediateWaitUntil()
			}),
			metaBase: {}
		});
		const shape = schemas.get('update_journal_entry') as Shape | import('zod').ZodType;
		const schema = shape instanceof z.ZodType ? shape : z.object(shape as Shape);
		const parsed = schema.parse(
			JSON.parse('{"id":"je-d","patch":{"principle_checks":{"__proto__":"kept"}}}')
		) as { patch: { principle_checks: object } };
		expect(Object.keys(parsed.patch.principle_checks)).toEqual(['__proto__']);
	});
});

describe('B9 L-1 신원 키만 든 principle_checks', () => {
	const draftRow = () => ({
		id: 'je-d',
		source_bot_id: BOT_ID,
		archived_at: null,
		kind: 'thought',
		tickers: [],
		review_md: '초안',
		reviewed_at: null,
		principle_checks: { 'TR-12-STOP-LINE': 'kept' }
	});
	const IDENTITY_ONLY = [
		{ owner_id: 'kept' },
		{ ownerId: 'kept' },
		{ user_id: 'na' },
		{ source_bot_id: 'kept' },
		{ created_by: 'kept' },
		{ createdBy: 'na', OWNER_ID: 'kept' },
		{ owner_id: 'kept', 'TR-09-NO-MERGE': 'kept' }
	];

	it('update: 신원 키가 들어 있으면 R-VAL-J11(조용히 지워 {}로 덮지 않는다), 기존 초안 체크는 그대로', async () => {
		for (const pc of IDENTITY_ONLY) {
			db.journal = [draftRow()];
			db.updated = [];
			const h = await harness();
			const res = await h.call('update_journal_entry', {
				id: 'je-d',
				patch: { principle_checks: pc }
			});
			const label = JSON.stringify(pc);
			expect(errorOf(res).code, label).toBe('VALIDATION');
			expect(ruleIds(res), label).toContain('R-VAL-J11');
			expect(db.updated, label).toHaveLength(0);
			expect(db.journal[0].principle_checks).toEqual({ 'TR-12-STOP-LINE': 'kept' });
		}
	});

	it('add: 신원 키도 R-VAL-J11, 메시지는 키 이름만(값은 싣지 않는다), 저장 없음', async () => {
		const h = await harness();
		const res = await h.call(
			'add_journal_entry',
			thoughtArgs({ principle_checks: { owner_id: 'kept' } })
		);
		expect(ruleIds(res)).toContain('R-VAL-J11');
		expect(errorOf(res).errors[0].message).toContain("'owner_id'");
		expect(db.created).toHaveLength(0);
	});

	it('principle_checks 밖의 신원 키는 예전처럼 조용히 버리고 진행', async () => {
		db.journal = [draftRow()];
		const h = await harness();
		dataOf(
			await h.call('update_journal_entry', {
				id: 'je-d',
				source_bot_id: BOT_ID,
				patch: { title: '새 제목', source_bot_id: BOT_ID }
			})
		);
		expect(db.updated).toHaveLength(1);
		expect(db.updated[0].patch).toEqual({ title: '새 제목' });
	});

	it('안전망: 키가 있던 principle_checks가 정리 뒤 {}가 됐다는 신호만 와도(이유 불문) R-VAL-J11, 저장 시도 없음', async () => {
		const { updateJournalEntryHandler, addJournalEntryHandler } = await import('./journal');
		const base = {
			ctx: createStubMcpContext({ scopes: ALL_SCOPES, botClientId: BOT_ID }),
			ruleIds: [],
			droppedKeys: [],
			repo: null,
			auditIntent: async () => {}
		};
		await expect(
			updateJournalEntryHandler({
				...base,
				args: { id: 'je-d', patch: { principle_checks: {} } },
				emptiedPaths: ['patch.principle_checks']
			})
		).rejects.toMatchObject({ code: 'VALIDATION', errors: [{ rule: 'R-VAL-J11' }] });
		await expect(
			addJournalEntryHandler({
				...base,
				args: thoughtArgs({ principle_checks: {} }),
				emptiedPaths: ['principle_checks']
			})
		).rejects.toMatchObject({ code: 'VALIDATION', errors: [{ rule: 'R-VAL-J11' }] });
	});
});
