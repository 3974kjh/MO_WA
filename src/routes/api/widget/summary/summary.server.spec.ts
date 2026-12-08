import { beforeEach, describe, expect, it, vi } from 'vitest';

const { envState, rpc, listWidgetHoldings, getLatestIndicator } = vi.hoisted(() => ({
	envState: {
		MCP_KEY_PEPPER: 'widget-test-pepper' as string | undefined,
		MCP_AUTH_MODE: 'db' as string | undefined,
		MCP_SPIKE_KEY_PREFIX: undefined,
		MCP_SPIKE_KEY_HASH: undefined
	},
	rpc: vi.fn(),
	listWidgetHoldings: vi.fn(),
	getLatestIndicator: vi.fn()
}));

vi.mock('$env/dynamic/private', () => ({ env: envState }));
vi.mock('$lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({ rpc }) }));
vi.mock('$lib/server/repo', () => ({
	forBot: (identity: { ownerId: string; botClientId: string }) => ({
		actor: { kind: 'bot', ownerId: identity.ownerId, botClientId: identity.botClientId }
	}),
	listWidgetHoldings,
	getLatestIndicator
}));

import { hmacSha256Hex } from '$lib/server/crypto';
import { GET } from './+server';

const secret = 'W'.repeat(43);
const key = `mowa_widgetkey1_${secret}`;
const owner = '22222222-2222-4222-8222-222222222222';
const bot = '11111111-1111-4111-8111-111111111111';

async function arrangeRpc(scopes: string[], allowed = true) {
	const goodHash = await hmacSha256Hex(envState.MCP_KEY_PEPPER as string, secret);
	rpc.mockImplementation(async (_name: string, args: { p_prefix: string; p_hash: string }) => ({
		data:
			args.p_prefix === 'widgetkey1' && args.p_hash === goodHash
				? [
						{
							bot_client_id: bot,
							owner_id: owner,
							bot_name: 'kwgt-widget-test',
							profile: 'custom',
							scopes,
							allowed,
							retry_after_s: allowed ? null : 17
						}
					]
				: [],
		error: null
	}));
}

const call = (qs: string, headers: Record<string, string> = {}) =>
	GET({
		request: new Request(`https://mo-wa.pages.dev/api/widget/summary${qs}`, { headers }),
		url: new URL(`https://mo-wa.pages.dev/api/widget/summary${qs}`)
	} as never);

beforeEach(() => {
	vi.clearAllMocks();
	envState.MCP_KEY_PEPPER = 'widget-test-pepper';
	envState.MCP_AUTH_MODE = 'db';
	listWidgetHoldings.mockResolvedValue({
		data: [
			{
				id: 'p1',
				instrument_id: 'i1',
				currency: 'KRW',
				qty: 10,
				avg_price: 1000,
				name: '가나다',
				ticker: '000001',
				price: 1100,
				price_as_of: '2026-12-08',
				change_pct: 10
			}
		],
		error: null
	});
	getLatestIndicator.mockResolvedValue({ data: { value: 1400, as_of: '2026-12-08' }, error: null });
});

describe('GET /api/widget/summary', () => {
	it('no token → 401, no DB access, no-store', async () => {
		const res = await call('');
		expect(res.status).toBe(401);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toEqual({ error: 'unauthorized' });
		expect(rpc).not.toHaveBeenCalled();
		expect(listWidgetHoldings).not.toHaveBeenCalled();
	});

	it('malformed token → 401 without reaching the RPC', async () => {
		const res = await call('?k=not-a-key');
		expect(res.status).toBe(401);
		expect(rpc).not.toHaveBeenCalled();
	});

	it('well-formed but wrong secret → 401 (RPC says no such key)', async () => {
		await arrangeRpc(['widget:summary']);
		const res = await call(`?k=mowa_widgetkey1_${'X'.repeat(43)}`);
		expect(res.status).toBe(401);
		expect(listWidgetHoldings).not.toHaveBeenCalled();
	});

	it('valid widget key → 200 flat summary, short private cache, no CORS', async () => {
		await arrangeRpc(['widget:summary']);
		const res = await call(`?k=${key}`);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, max-age=60');
		expect(res.headers.get('access-control-allow-origin')).toBeNull();
		expect(res.headers.get('content-type')).toMatch(/application\/json/);
		const body = (await res.json()) as Record<string, unknown>;
		expect(body.v).toBe(1);
		expect(body.total_krw).toBe(11000);
		expect(body.pnl_krw).toBe(1000);
		expect(body.pnl_pct_text).toBe('+10.00%');
		expect(body.pnl_sign).toBe(1);
		expect(body.day_pct_text).toBe('+10.00%');
		expect((body.top as Array<{ name: string }>)[0].name).toBe('가나다');
		// 이 키의 소유자로만 읽는다
		const repo = listWidgetHoldings.mock.calls[0][0] as { actor: { ownerId: string } };
		expect(repo.actor.ownerId).toBe(owner);
		// 토큰 원문이 응답 어디에도 없다
		expect(JSON.stringify(body)).not.toContain(secret);
	});

	it('amt=0 hides every amount but keeps percentages', async () => {
		await arrangeRpc(['widget:summary']);
		const body = (await (await call(`?k=${key}&amt=0`)).json()) as Record<string, unknown>;
		expect(body.total_krw).toBeNull();
		expect(body.pnl_krw).toBeNull();
		expect(body.day_krw).toBeNull();
		expect(body.pnl_pct_text).toBe('+10.00%');
		expect((body.top as Array<{ value_krw: number | null }>)[0].value_krw).toBeNull();
	});

	it('accepts Authorization: Bearer as well', async () => {
		await arrangeRpc(['widget:summary']);
		const res = await call('', { authorization: `Bearer ${key}` });
		expect(res.status).toBe(200);
	});

	it('a normal bot key (read) is refused with 403 and reads nothing', async () => {
		await arrangeRpc(['read']);
		const res = await call(`?k=${key}`);
		expect(res.status).toBe(403);
		expect(listWidgetHoldings).not.toHaveBeenCalled();
	});

	it('rate limited → 429 with Retry-After', async () => {
		await arrangeRpc(['widget:summary'], false);
		const res = await call(`?k=${key}`);
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('17');
	});

	it('env-mode auth cannot serve the widget (401)', async () => {
		envState.MCP_AUTH_MODE = undefined;
		const res = await call(`?k=${key}`);
		expect(res.status).toBe(401);
		expect(listWidgetHoldings).not.toHaveBeenCalled();
	});

	it('missing pepper → 503, auth backend error → 503', async () => {
		envState.MCP_KEY_PEPPER = undefined;
		expect((await call(`?k=${key}`)).status).toBe(503);
		envState.MCP_KEY_PEPPER = 'widget-test-pepper';
		rpc.mockResolvedValue({ data: null, error: { message: 'relation does not exist' } });
		expect((await call(`?k=${key}`)).status).toBe(503);
	});

	it('read failure → 503 without leaking details', async () => {
		await arrangeRpc(['widget:summary']);
		listWidgetHoldings.mockResolvedValue({ data: [], error: new Error('boom secret detail') });
		const res = await call(`?k=${key}`);
		expect(res.status).toBe(503);
		expect(await res.text()).not.toContain('boom');
	});
});
