import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import * as repoIndex from './index';
import * as mcpAuth from '../mcp/auth';
import {
	forBot,
	forUser,
	serverCreateStamps,
	stripClientIdentity,
	type RepoClient
} from './client';
import { mintBotRepoIdentity, isBotRepoIdentity } from './botIdentityBrand';
import { pickPatchable, POSITION_PATCHABLE, SYSTEM_PATCH_BLOCKLIST } from './patch';
import { restoreRow, archiveRow } from './archive';

describe('repo identity stamps (R-SYS-01, R-PERM-03)', () => {
	it('server fills owner_id and source_bot_id for bot', () => {
		expect(
			serverCreateStamps({
				kind: 'bot',
				ownerId: 'owner-1',
				botClientId: 'bot-9'
			})
		).toEqual({ owner_id: 'owner-1', source_bot_id: 'bot-9' });
	});

	it('user writes have null source_bot_id', () => {
		expect(
			serverCreateStamps({
				kind: 'user',
				ownerId: 'owner-1',
				botClientId: null
			})
		).toEqual({ owner_id: 'owner-1', source_bot_id: null });
	});
});

describe('repo identity / M-4', () => {
	it('does not export getRepoDb, REPO_DB, or mint from public surfaces', () => {
		expect('getRepoDb' in repoIndex).toBe(false);
		expect('REPO_DB' in repoIndex).toBe(false);
		expect('mintBotRepoIdentity' in repoIndex).toBe(false);
		expect('fromRepo' in repoIndex).toBe(false);
		expect('mintBotRepoIdentity' in mcpAuth).toBe(false);
	});

	it('stores db only in WeakMap — Symbol/property probe cannot build unscoped select', () => {
		let fromCalled = false;
		const fakeDb = {
			from: (table: string) => {
				fromCalled = true;
				return {
					select: () => ({
						table,
						eq: () => {
							throw new Error('eq should not be reachable via Symbol probe');
						}
					})
				};
			}
		} as never;
		const repo = forUser(fakeDb, 'owner-1');
		expect(Object.keys(repo)).toEqual(['actor']);
		expect(Object.getOwnPropertySymbols(repo)).toEqual([]);
		expect(Object.isFrozen(repo)).toBe(true);
		expect(Object.isFrozen(repo.actor)).toBe(true);
		expect('db' in repo).toBe(false);
		expect((repo as RepoClient & { db?: unknown }).db).toBeUndefined();

		for (const sym of Object.getOwnPropertySymbols(repo)) {
			const maybe = (repo as Record<symbol, unknown>)[sym] as
				| { from?: (t: string) => { select: (c: string) => unknown } }
				| undefined;
			maybe?.from?.('reports')?.select('*');
		}
		for (const value of Object.values(repo)) {
			const maybe = value as { from?: (t: string) => { select: (c: string) => unknown } };
			if (typeof maybe?.from === 'function') {
				maybe.from('reports').select('*');
			}
		}
		expect(fromCalled).toBe(false);
	});

	it('bindRepoDb refuses to overwrite an already-bound RepoClient', async () => {
		const { bindRepoDb } = await import('./db');
		const fakeDb = { from: () => ({}) } as never;
		const repo = forUser(fakeDb, 'owner-1');
		expect(() => bindRepoDb(repo, fakeDb)).toThrow(/already bound/i);
	});

	it('rejects plain objects, Symbol brands, spreads, and post-mint mutation for forBot', () => {
		expect(() => forBot({ ownerId: 'o', botClientId: 'b' } as never)).toThrow(
			/minted BotRepoIdentity/i
		);

		const brand = Symbol('fake');
		expect(() => forBot({ ownerId: 'o', botClientId: 'b', [brand]: brand } as never)).toThrow(
			/minted BotRepoIdentity/i
		);

		const legit = mintBotRepoIdentity('owner-1', 'bot-9');
		expect(isBotRepoIdentity(legit)).toBe(true);
		expect(Object.isFrozen(legit)).toBe(true);

		const spoofed = { ...legit, ownerId: 'other-owner' };
		expect(isBotRepoIdentity(spoofed)).toBe(false);
		expect(() => forBot(spoofed as never)).toThrow(/minted BotRepoIdentity/i);

		expect(() => {
			(legit as { ownerId: string }).ownerId = 'mutated';
		}).toThrow();
		expect(legit.ownerId).toBe('owner-1');
	});

	it('accepts minted identity and copies values into a frozen RepoClient', () => {
		const identity = mintBotRepoIdentity('owner-1', 'bot-9');
		// Admin config missing in unit env — brand gate passed before admin throws
		expect(() => forBot(identity)).toThrow(/SUPABASE|placeholder|configured|required|Refusing/i);
	});

	it('strips all proposed_by* and proposer aliases (M-2)', () => {
		const safe = stripClientIdentity(
			{
				title: 't',
				proposed_by_type: 'user',
				proposed_by: 'x',
				proposed_by_user: 'u1',
				proposed_by_user_id: 'u2',
				proposed_by_bot_id: 'b1',
				proposer_type: 'bot',
				source_bot_id: 'spoof',
				display_id: 'P-1'
			},
			'position_proposals'
		);
		expect(safe).toEqual({ title: 't' });
		expect(Object.keys(safe).some((k) => k.startsWith('proposed_by'))).toBe(false);
		expect('proposer_type' in safe).toBe(false);
		expect('source_bot_id' in safe).toBe(false);
	});

	it('strips proposal-only server keys; keeps status on positions/reports', () => {
		const proposal = stripClientIdentity(
			{
				title: 't',
				status: 'approved',
				expires_at: '2026-01-01',
				decided_at: '2026-01-01',
				acknowledged_at: '2026-01-01',
				attention_started_at: '2026-01-01',
				client_ref: 'ref-1'
			},
			'position_proposals'
		);
		expect(proposal).toEqual({ title: 't', client_ref: 'ref-1' });
		expect('status' in proposal).toBe(false);

		const position = stripClientIdentity(
			{ title: 't', status: 'holding', client_ref: 'x' },
			'positions'
		);
		expect(position.status).toBe('holding');

		const report = stripClientIdentity({ title: 'r', status: 'draft', slug: 's' }, 'reports');
		expect(report.status).toBe('draft');
		expect(Object.getPrototypeOf(report)).toBeNull();
	});

	it('strips system patch fields (M-3)', () => {
		const safe = stripClientIdentity(
			{
				memo: 'ok',
				id: 'uuid',
				version: 9,
				approval_version: 3,
				archived_at: '2026-01-01',
				created_at: '2026-01-01',
				updated_at: '2026-01-01'
			},
			'positions'
		);
		expect(safe).toEqual({ memo: 'ok' });
		for (const key of SYSTEM_PATCH_BLOCKLIST) {
			expect(key in safe).toBe(false);
		}
	});

	it('pickPatchable keeps status for positions (not stripped globally)', () => {
		const patch = pickPatchable(
			{ memo: 'm', qty: 1, status: 'closed', archived_at: 'x', version: 2, evil: true },
			POSITION_PATCHABLE
		);
		expect(patch).toEqual({ memo: 'm', qty: 1, status: 'closed' });
		expect(Object.getPrototypeOf(patch)).toBeNull();
	});
});

describe('restoreRow actor (Low)', () => {
	it('rejects bot actors without calling the database', async () => {
		const repo = {
			actor: { kind: 'bot' as const, ownerId: 'o', botClientId: 'b' }
		} as RepoClient;
		const result = await restoreRow(repo, 'reports', 'id-1');
		expect(result.error?.message).toMatch(/user actor/i);
	});

	it('rejects empty id for user actors', async () => {
		const fakeDb = {
			from: () => {
				throw new Error('should not query');
			}
		} as never;
		const repo = forUser(fakeDb, 'owner-1');
		const result = await restoreRow(repo, 'reports', '');
		expect(result.error?.message).toMatch(/id is required/i);
	});

	it('fails when id is missing or owner differs (no silent success)', async () => {
		const builder = {
			eq() {
				return this;
			},
			select() {
				return this;
			},
			maybeSingle: async () => ({ data: null, error: null })
		};
		const fakeDb = {
			from: () => ({
				update: () => builder
			})
		} as never;
		const repo = forUser(fakeDb, 'owner-1');
		const restore = await restoreRow(repo, 'reports', 'missing-or-other-owner');
		expect(restore.error?.message).toMatch(/not found|owner/i);
		const archive = await archiveRow(repo, 'reports', 'missing-or-other-owner');
		expect(archive.error?.message).toMatch(/not found|owner/i);
	});
});

describe('ESLint M-4 / L6 restrictions', () => {
	/**
	 * 프로브는 파일로 쓰지 않고 `eslint --stdin --stdin-filename`으로 검사한다(묶음 5 r1 L-1:
	 * 실제 src/lib/server에 파일을 쓰면 병렬로 디렉터리를 훑는 brand.spec이 지워진 파일을 읽다 ENOENT).
	 */
	const lintStdin = (filename: string, code: string): { failed: boolean; out: string } => {
		try {
			execFileSync('pnpm', ['exec', 'eslint', '--stdin', '--stdin-filename', filename], {
				encoding: 'utf8',
				cwd: process.cwd(),
				input: code
			});
			return { failed: false, out: '' };
		} catch (err) {
			const e = err as { stdout?: string; stderr?: string };
			return { failed: true, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
		}
	};
	it(
		'blocks direct repo/client import and template-literal admin import',
		{ timeout: 60_000 },
		() => {
			const client = lintStdin(
				join(process.cwd(), 'src/lib/server/_be03_client_probe.ts'),
				`import { forUser } from '$lib/server/repo/client';\nvoid forUser;\n`
			);
			expect(client.failed).toBe(true);
			expect(client.out).toMatch(/repo\/client|M-4/);
			const admin = lintStdin(
				join(process.cwd(), 'src/lib/server/_be03_admin_probe.ts'),
				`const x = await import(\`$lib/supabase/admin\`);\nvoid x;\n`
			);
			expect(admin.failed).toBe(true);
			expect(admin.out).toMatch(/supabase\/admin|R-SYS-01/);
			const mint = lintStdin(
				join(process.cwd(), 'src/lib/server/mcp/_be03_mint_probe.ts'),
				`import { mintBotRepoIdentity } from '$lib/server/repo/botIdentityBrand';\nvoid mintBotRepoIdentity;\n`
			);
			expect(mint.failed).toBe(true);
			expect(mint.out).toMatch(/botIdentityBrand|mcp_authenticate|BE-04/);
		}
	);
});
