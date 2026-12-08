import { beforeEach, describe, expect, it, vi } from 'vitest';

const { envState, listBotClients, issueBotClientRpc, deleteWidgetBotClientRpc, revokeBotClient } =
	vi.hoisted(() => ({
		envState: {
			MCP_KEY_PEPPER: 'widget-actions-pepper' as string | undefined,
			MCP_AUTH_MODE: 'db' as string | undefined
		},
		listBotClients: vi.fn(),
		issueBotClientRpc: vi.fn(),
		deleteWidgetBotClientRpc: vi.fn(),
		revokeBotClient: vi.fn()
	}));

vi.mock('@sveltejs/kit', async () => {
	const actual = await vi.importActual<typeof import('@sveltejs/kit')>('@sveltejs/kit');
	return { ...actual, fail: (status: number, data: unknown) => ({ status, data }) };
});
vi.mock('$env/dynamic/private', () => ({ env: envState }));
vi.mock('$lib/server/repo', () => ({
	forUser: (_sb: unknown, ownerId: string) => ({
		actor: { kind: 'user', ownerId, botClientId: null }
	}),
	listBotClients,
	issueBotClientRpc,
	deleteWidgetBotClientRpc,
	isMissingRpcError: (e: { code?: string; message?: string } | null) =>
		e?.code === 'PGRST202' || e?.code === '42883',
	revokeBotClient,
	setBotClientExpiry: vi.fn(),
	setBotClientRateLimit: vi.fn()
}));

import { hmacSha256Hex } from '$lib/server/crypto';
import {
	ALL_MCP_TOOL_NAMES,
	assertToolScope,
	filterToolsByScopes,
	isKnownScope
} from '$lib/server/mcp/scopes';
import { isWidgetKey, WIDGET_SCOPE } from '$lib/widget/scope';
import {
	handleDeleteWidgetKey,
	handleIssueWidgetKey,
	MAX_ACTIVE_WIDGET_KEYS
} from './widgetKeyActions';

const owner = '22222222-2222-4222-8222-222222222222';
const bot = (over: Record<string, unknown> = {}) => ({
	id: '11111111-1111-4111-8111-111111111111',
	owner_id: owner,
	name: 'kwgt-widget-x',
	profile: 'custom',
	description: null,
	key_prefix: 'abcdefgh12',
	scopes: [WIDGET_SCOPE],
	rate_limit_per_min: 30,
	expires_at: null,
	revoked_at: null,
	revoked_reason: null,
	last_used_at: null,
	created_at: '2026-12-08T00:00:00.000Z',
	updated_at: '2026-12-08T00:00:00.000Z',
	...over
});

beforeEach(() => {
	vi.clearAllMocks();
	envState.MCP_AUTH_MODE = 'db';
	envState.MCP_KEY_PEPPER = 'widget-actions-pepper';
	listBotClients.mockResolvedValue({ data: [], error: null });
	issueBotClientRpc.mockImplementation(async (_repo: unknown, args: Record<string, unknown>) => ({
		data: bot({ name: args.name, key_prefix: args.keyPrefix, scopes: args.scopes }),
		error: null
	}));
});

describe('widget scope', () => {
	it('is a known scope but not a tool scope; isWidgetKey needs exactly it', () => {
		expect(isKnownScope(WIDGET_SCOPE)).toBe(true);
		expect(isWidgetKey([WIDGET_SCOPE])).toBe(true);
		expect(isWidgetKey([WIDGET_SCOPE, 'read'])).toBe(false);
		expect(isWidgetKey(['read'])).toBe(false);
	});
});

describe('a widget-only key cannot use any MCP tool', () => {
	const ctx = { scopes: [WIDGET_SCOPE] };
	it('every registered tool is refused and tools/list is empty', () => {
		for (const tool of ALL_MCP_TOOL_NAMES) expect(assertToolScope(ctx, tool)).not.toBeNull();
		expect(filterToolsByScopes(ALL_MCP_TOOL_NAMES, ctx)).toEqual([]);
	});
});

describe('handleIssueWidgetKey', () => {
	it('issues a custom-profile key with the widget scope only, and returns the full URL once', async () => {
		// SvelteKit의 setHeaders처럼 같은 헤더를 두 번 걸면 던진다(운영 500의 원인이었다).
		const seen = new Set<string>();
		const setHeaders = vi.fn((h: Record<string, string>) => {
			for (const k of Object.keys(h)) {
				if (seen.has(k)) throw new Error(`"${k}" header is already set`);
				seen.add(k);
			}
		});
		const res = await handleIssueWidgetKey({} as never, owner, 'https://mo-wa.pages.dev', {
			setHeaders,
			now: new Date('2026-12-08T09:42:10Z')
		});
		expect(res).toMatchObject({ ok: true });
		const args = issueBotClientRpc.mock.calls[0][1] as Record<string, unknown>;
		expect(args.profile).toBe('custom');
		expect(args.scopes).toEqual([WIDGET_SCOPE]);
		expect(args.rateLimitPerMin).toBe(30);
		expect(args.expiresAt).toBeNull();
		expect(args.name).toBe('kwgt-widget-20261208-184210');
		expect(setHeaders).toHaveBeenCalledTimes(1);
		expect(setHeaders).toHaveBeenCalledWith({ 'cache-control': 'no-store' });

		const url = (res as { widgetUrl: string }).widgetUrl;
		const m =
			/^https:\/\/mo-wa\.pages\.dev\/api\/widget\/summary\?k=mowa_([a-z0-9]{10})_([A-Za-z0-9_-]{43})$/.exec(
				url
			);
		expect(m).not.toBeNull();
		// DB에는 앞자리와 해시만 간다. 비밀 원문은 가지 않는다.
		expect(args.keyPrefix).toBe(m![1]);
		expect(args.keyHash).toBe(await hmacSha256Hex('widget-actions-pepper', m![2]));
		expect(JSON.stringify(args)).not.toContain(m![2]);
	});

	it('refuses when auth is not in db mode (the URL could never work)', async () => {
		envState.MCP_AUTH_MODE = undefined;
		const res = (await handleIssueWidgetKey({} as never, owner, 'https://x')) as {
			status: number;
		};
		expect(res.status).toBe(503);
		expect(issueBotClientRpc).not.toHaveBeenCalled();
	});

	it('caps active widget keys (revoked ones do not count)', async () => {
		listBotClients.mockResolvedValue({
			data: [
				...Array.from({ length: MAX_ACTIVE_WIDGET_KEYS }, (_, i) =>
					bot({ id: `00000000-0000-4000-8000-00000000000${i}` })
				),
				bot({ revoked_at: '2026-12-01T00:00:00Z' })
			],
			error: null
		});
		const res = (await handleIssueWidgetKey({} as never, owner, 'https://x')) as { status: number };
		expect(res.status).toBe(400);
		expect(issueBotClientRpc).not.toHaveBeenCalled();

		listBotClients.mockResolvedValue({
			data: [bot({ revoked_at: '2026-12-01T00:00:00Z' })],
			error: null
		});
		expect(await handleIssueWidgetKey({} as never, owner, 'https://x')).toMatchObject({ ok: true });
	});

	it('does not touch any holdings table (only bot key RPCs)', async () => {
		await handleIssueWidgetKey({} as never, owner, 'https://x');
		expect(listBotClients).toHaveBeenCalledTimes(1);
		expect(issueBotClientRpc).toHaveBeenCalledTimes(1);
	});
});

describe('handleIssueWidgetKey — 예외는 500 페이지가 아니라 오류 문구로', () => {
	it('예기치 못한 예외 → fail(500) widget_issue_failed', async () => {
		listBotClients.mockRejectedValue(new Error('boom'));
		const res = (await handleIssueWidgetKey({} as never, owner, 'https://x')) as {
			status: number;
			data: { ok: boolean; message: string };
		};
		expect(res.status).toBe(500);
		expect(res.data).toMatchObject({ ok: false, message: 'widget_issue_failed' });
	});
});

describe('handleDeleteWidgetKey', () => {
	const id = '11111111-1111-4111-8111-111111111111';
	const form = (v: string) => {
		const f = new FormData();
		f.set('id', v);
		return f;
	};
	beforeEach(() => {
		listBotClients.mockResolvedValue({ data: [bot()], error: null });
		deleteWidgetBotClientRpc.mockResolvedValue({ data: 'deleted', error: null });
		revokeBotClient.mockResolvedValue({ data: bot({ revoked_at: 'x' }), error: null });
	});

	it('위젯 키는 삭제 RPC로 물리 삭제한다', async () => {
		expect(await handleDeleteWidgetKey({} as never, owner, form(id))).toEqual({
			ok: true,
			deleted: true
		});
		expect(deleteWidgetBotClientRpc).toHaveBeenCalledWith(expect.anything(), id);
		expect(revokeBotClient).not.toHaveBeenCalled();
	});

	it('감사 이력 때문에 DB가 폐기만 한 경우 deleted=false', async () => {
		deleteWidgetBotClientRpc.mockResolvedValue({ data: 'revoked', error: null });
		expect(await handleDeleteWidgetKey({} as never, owner, form(id))).toEqual({
			ok: true,
			deleted: false
		});
	});

	it('일반 봇 키(read)는 삭제하지 않는다 — RPC도 부르지 않는다', async () => {
		listBotClients.mockResolvedValue({ data: [bot({ scopes: ['read'] })], error: null });
		const res = (await handleDeleteWidgetKey({} as never, owner, form(id))) as { status: number };
		expect(res.status).toBe(404);
		expect(deleteWidgetBotClientRpc).not.toHaveBeenCalled();
		expect(revokeBotClient).not.toHaveBeenCalled();
	});

	it('내 목록에 없는 id·잘못된 id는 거부한다', async () => {
		listBotClients.mockResolvedValue({ data: [], error: null });
		expect(
			((await handleDeleteWidgetKey({} as never, owner, form(id))) as { status: number }).status
		).toBe(404);
		expect(
			((await handleDeleteWidgetKey({} as never, owner, form('nope'))) as { status: number }).status
		).toBe(400);
		expect(deleteWidgetBotClientRpc).not.toHaveBeenCalled();
	});

	it('삭제 RPC가 아직 없으면(마이그레이션 전) 폐기 표시로 처리한다', async () => {
		deleteWidgetBotClientRpc.mockResolvedValue({
			data: null,
			error: Object.assign(new Error('Could not find the function'), { code: 'PGRST202' })
		});
		expect(await handleDeleteWidgetKey({} as never, owner, form(id))).toEqual({
			ok: true,
			deleted: false
		});
		expect(revokeBotClient).toHaveBeenCalledTimes(1);
	});

	it('이미 폐기된 키 + RPC 없음 → 아무것도 하지 않고 성공', async () => {
		listBotClients.mockResolvedValue({ data: [bot({ revoked_at: 'x' })], error: null });
		deleteWidgetBotClientRpc.mockResolvedValue({
			data: null,
			error: Object.assign(new Error('x'), { code: '42883' })
		});
		expect(await handleDeleteWidgetKey({} as never, owner, form(id))).toMatchObject({ ok: true });
		expect(revokeBotClient).not.toHaveBeenCalled();
	});

	it('다른 DB 오류·예외는 fail로 돌려준다(500 페이지 아님)', async () => {
		deleteWidgetBotClientRpc.mockResolvedValue({
			data: null,
			error: Object.assign(new Error('permission denied'), { code: '42501' })
		});
		const e1 = (await handleDeleteWidgetKey({} as never, owner, form(id))) as { status: number };
		expect(e1.status).toBe(400);
		deleteWidgetBotClientRpc.mockRejectedValue(new Error('boom'));
		const e2 = (await handleDeleteWidgetKey({} as never, owner, form(id))) as {
			status: number;
			data: { message: string };
		};
		expect(e2.status).toBe(500);
		expect(e2.data.message).toBe('widget_delete_failed');
	});
});
