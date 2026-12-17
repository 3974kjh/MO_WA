/**
 * R2 매수 기준 MCP 도구: get_re_criteria(읽기, realestate:write) · set_re_criteria(dry_run 필수 · 충돌 검사 · 쓰기 전 감사 · 멱등).
 * 저장소는 실제 supabase-js 요청을 가로채는 stub 으로 — 어떤 요청이 나가는지까지 본다.
 */
import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forUser } from '$lib/server/repo/client';
import { DEFAULT_CRITERIA, cloneCriteria } from '$lib/realestate/criteria';
import { McpToolError } from '../errors';
import { filterToolsByScopes, requiredScopeForTool, importAllUnlocksTool } from '../scopes';
import type { McpContext } from '../types';
import { getReCriteriaHandler, setReCriteriaHandler } from './reCriteria';
import type { ToolHandlerInput } from './register';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const T1 = '2026-12-18T01:00:00.123456+00:00';
const T2 = '2026-12-18T02:00:00.654321+00:00';
type Row = { value: unknown; updated_at: string } | null;

type Body = { value: { updated_by?: string; [k: string]: unknown } };

function fake(initial: Row) {
	const state = { row: initial };
	const requests: Array<{
		method: string;
		params: URLSearchParams;
		body: Body | null;
	}> = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = (init?.method ?? 'GET').toUpperCase();
		const body = init?.body ? (JSON.parse(String(init.body)) as Body) : null;
		requests.push({ method, params: url.searchParams, body });
		const json = (b: unknown, status = 200) =>
			new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
		if (method === 'GET') return json(state.row ? [state.row] : []);
		if (method === 'PATCH') {
			if (state.row && url.searchParams.get('updated_at') === 'eq.' + state.row.updated_at) {
				state.row = { value: body!.value, updated_at: T2 };
				return json([{ updated_at: T2 }]);
			}
			return json([]);
		}
		state.row = { value: body!.value, updated_at: T1 };
		return json([{ updated_at: T1 }], 201);
	};
	const sb = createClient('http://stub.local', 'k', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests, state };
}

const auditIntent = vi.fn(async () => {});
const ctx = {
	botClientId: 'bot-1',
	botName: 'house-signal',
	scopes: ['realestate:write']
} as unknown as McpContext;
const input = (f: ReturnType<typeof fake>, args: Record<string, unknown>): ToolHandlerInput =>
	({ args, ctx, ruleIds: [], repo: f.repo, auditIntent }) as unknown as ToolHandlerInput;
async function err(p: Promise<unknown>): Promise<McpToolError> {
	try {
		await p;
	} catch (e) {
		return e as McpToolError;
	}
	throw new Error('expected rejection');
}
const stored = (over: Record<string, unknown> = {}) => ({
	...cloneCriteria(DEFAULT_CRITERIA),
	updated_by: 'web',
	...over
});
const cr = (over: Record<string, unknown> = {}) => ({
	...cloneCriteria(DEFAULT_CRITERIA),
	...over
});
const writes = (f: ReturnType<typeof fake>) => f.requests.filter((r) => r.method !== 'GET');

beforeEach(() => vi.clearAllMocks());

describe('권한', () => {
	it('realestate:write 만 두 도구를 연다 — read·import:all 은 못 본다(최소 권한)', () => {
		expect(requiredScopeForTool('get_re_criteria')).toBe('realestate:write');
		expect(requiredScopeForTool('set_re_criteria')).toBe('realestate:write');
		const tools = ['get_re_criteria', 'set_re_criteria'];
		expect(filterToolsByScopes(tools, { scopes: ['realestate:write'] })).toEqual(tools);
		expect(filterToolsByScopes(tools, { scopes: ['read'] })).toEqual([]);
		expect(filterToolsByScopes(tools, { scopes: ['import:all', 'read'] })).toEqual([]);
		expect(importAllUnlocksTool('get_re_criteria')).toBe(false);
		expect(importAllUnlocksTool('set_re_criteria')).toBe(false);
	});
});

describe('get_re_criteria', () => {
	it('저장된 적 없으면 criteria=null · is_default · defaults · 적용 안내', async () => {
		const f = fake(null);
		const out = await getReCriteriaHandler(input(f, {}));
		expect(out.data).toMatchObject({
			criteria: null,
			is_default: true,
			defaults: DEFAULT_CRITERIA,
			updated_at: null,
			updated_by: null
		});
		expect(String(out.data.apply_note)).toMatch(/다음 루틴/);
		expect(writes(f)).toHaveLength(0);
	});

	it('저장된 값 + updated_at/updated_by', async () => {
		const f = fake({ value: stored({ max_price_man: 60000 }), updated_at: T1 });
		const out = await getReCriteriaHandler(input(f, {}));
		expect(out.data).toMatchObject({ is_default: false, updated_at: T1, updated_by: 'web' });
		expect((out.data.criteria as { max_price_man: number }).max_price_man).toBe(60000);
		expect(out.data.criteria).not.toHaveProperty('updated_by');
	});

	it('저장된 값이 깨져 있으면 기본값처럼 보이고 unreadable 로 알린다', async () => {
		const f = fake({ value: { max_price_man: 5 }, updated_at: T1 });
		const out = await getReCriteriaHandler(input(f, {}));
		expect(out.data).toMatchObject({
			criteria: null,
			is_default: true,
			unreadable: true,
			updated_at: T1
		});
	});

	it('인자를 주면 거절', async () => {
		const e = await err(getReCriteriaHandler(input(fake(null), { x: 1 })));
		expect(e.code).toBe('VALIDATION');
	});
});

describe('set_re_criteria', () => {
	it('dry_run 은 필수(없으면 거절)', async () => {
		const e = await err(
			setReCriteriaHandler(input(fake(null), { criteria: cr(), expected_updated_at: null }))
		);
		expect(e.code).toBe('VALIDATION');
		expect(e.errors[0]!.field).toBe('dry_run');
	});

	it('dry_run=true 는 검사만: 아무것도 쓰지 않고 감사 기록도 없다', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		const out = await setReCriteriaHandler(
			input(f, { criteria: cr({ max_price_man: 60000 }), expected_updated_at: T1, dry_run: true })
		);
		expect(out.data).toMatchObject({ dry_run: true, changed: true, creates: false });
		expect(String(out.data.summary)).toContain('6억 이하');
		expect(writes(f)).toHaveLength(0);
		expect(auditIntent).not.toHaveBeenCalled();
	});

	it('쓰기: 감사 기록을 먼저 남기고 저장, 저장 주체 bot:이름, 새 시각 반환, 감사 필수', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		const order: string[] = [];
		auditIntent.mockImplementation(async () => void order.push('audit'));
		const origFetchCount = () => writes(f).length;
		const out = await setReCriteriaHandler(
			input(f, { criteria: cr({ max_price_man: 60000 }), expected_updated_at: T1, dry_run: false })
		);
		expect(auditIntent).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(auditIntent.mock.calls[0])).toContain('bot:house-signal');
		expect(order).toEqual(['audit']);
		expect(origFetchCount()).toBe(1);
		expect(writes(f)[0]!.body!.value.updated_by).toBe('bot:house-signal');
		expect(out.data).toMatchObject({ dry_run: false, changed: true, updated_at: T2 });
		expect(out.auditRequired).toBe(true);
		expect(out.affectedIds).toEqual([{ table: 'app_settings', id: 're_criteria' }]);
	});

	it('처음 저장: expected_updated_at=null 이면 만든다', async () => {
		const f = fake(null);
		const out = await setReCriteriaHandler(
			input(f, {
				criteria: cr({ min_households: 1000 }),
				expected_updated_at: null,
				dry_run: false
			})
		);
		expect(out.data).toMatchObject({ changed: true, updated_at: T1 });
		expect(writes(f)[0]!.method).toBe('POST');
	});

	it('충돌: 읽은 시각이 지금과 다르면 CONFLICT(R-RE-05), 쓰기도 감사도 없다 — dry_run 에서도', async () => {
		for (const dry of [true, false]) {
			const f = fake({ value: stored(), updated_at: T1 });
			const e = await err(
				setReCriteriaHandler(
					input(f, {
						criteria: cr({ max_price_man: 60000 }),
						expected_updated_at: T2,
						dry_run: dry
					})
				)
			);
			expect(e.code).toBe('CONFLICT');
			expect(e.errors[0]).toMatchObject({ rule: 'R-RE-05', field: 'expected_updated_at' });
			expect(e.errors[0]!.message).toContain(T1);
			expect(writes(f)).toHaveLength(0);
		}
		expect(auditIntent).not.toHaveBeenCalled();
		const none = await err(
			setReCriteriaHandler(
				input(fake({ value: stored(), updated_at: T1 }), {
					criteria: cr({ max_price_man: 60000 }),
					expected_updated_at: null,
					dry_run: true
				})
			)
		);
		expect(none.code).toBe('CONFLICT');
	});

	it('같은 값이면 쓰지 않고 changed=false(멱등) — 감사도 남기지 않는다', async () => {
		const f = fake({ value: stored(), updated_at: T1 });
		const out = await setReCriteriaHandler(
			input(f, { criteria: cr(), expected_updated_at: T1, dry_run: false })
		);
		expect(out.data).toMatchObject({ changed: false, updated_at: T1 });
		expect(writes(f)).toHaveLength(0);
		expect(auditIntent).not.toHaveBeenCalled();
	});

	it('범위 밖 값은 저장하지 않고 필드별 사유로 거절(고쳐 저장하지 않음)', async () => {
		const cases: Array<[Record<string, unknown>, string]> = [
			[{ max_price_man: 500 }, 'criteria.max_price_man'],
			[{ min_households: 0 }, 'criteria.min_households'],
			[{ min_trades_180d: 99 }, 'criteria.min_trades_180d'],
			[{ regions: [] }, 'criteria.regions'],
			[{ regions: [{ sido: '서울', sigungu: [] }] }, 'criteria.regions.0.sido'],
			[{ surprise: true }, 'criteria.surprise']
		];
		for (const [over, field] of cases) {
			const f = fake(null);
			const e = await err(
				setReCriteriaHandler(
					input(f, { criteria: cr(over), expected_updated_at: null, dry_run: false })
				)
			);
			expect(e.code, field).toBe('VALIDATION');
			expect(e.errors[0]!.field, field).toBe(field);
			expect(f.requests).toHaveLength(0);
		}
		const off = cr();
		(off.areas as Array<{ enabled: boolean }>).forEach((a) => (a.enabled = false));
		const e = await err(
			setReCriteriaHandler(
				input(fake(null), { criteria: off, expected_updated_at: null, dry_run: true })
			)
		);
		expect(e.errors[0]!.message).toMatch(/켜진 평형/);
	});

	it('모르는 최상위 인자·잘못된 시각은 거절, updated_by 를 보내도 서버 값으로 덮는다', async () => {
		const bad1 = await err(
			setReCriteriaHandler(
				input(fake(null), {
					criteria: cr(),
					expected_updated_at: null,
					dry_run: true,
					owner_id: 'x'
				})
			)
		);
		expect(bad1.code).toBe('VALIDATION');
		const bad2 = await err(
			setReCriteriaHandler(
				input(fake(null), { criteria: cr(), expected_updated_at: 'yesterday', dry_run: true })
			)
		);
		expect(bad2.errors[0]!.field).toBe('expected_updated_at');
		const f = fake(null);
		await setReCriteriaHandler(
			input(f, { criteria: cr({ updated_by: 'web' }), expected_updated_at: null, dry_run: false })
		);
		expect(writes(f)[0]!.body!.value.updated_by).toBe('bot:house-signal');
	});
});
