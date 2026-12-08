/**
 * t516u 설정의 'KWGT 위젯 주소 만들기' 폼 동작.
 * 기존 봇 키 발급(handleIssueBotKey)을 그대로 쓴다 — 프로필 custom, 권한 widget:summary 하나, 분당 30회.
 * DB에는 앞자리+해시만 저장되고, 전체 주소는 이 응답에서 한 번만 돌려준다. 폐기는 기존 revoke 동작을 쓴다.
 */
import { fail } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
	deleteWidgetBotClientRpc,
	forUser,
	isMissingRpcError,
	listBotClients,
	revokeBotClient,
	type BotClientPublic
} from '$lib/server/repo';
import type { Database } from '$lib/types/database.types';
import { isWidgetKey, WIDGET_SCOPE } from '$lib/widget/scope';
import { failFromDbError } from './actionErrors';
import { handleIssueBotKey } from './botKeyActions';

/** 동시에 살아 있는 위젯 키 상한(유출·남발 방지). */
export const MAX_ACTIVE_WIDGET_KEYS = 5;
export const WIDGET_RATE_LIMIT_PER_MIN = 30;

export type WidgetIssueSuccess = {
	ok: true;
	/** 한 번만 보여 주는 전체 주소(키 포함). */
	widgetUrl: string;
	botClient: BotClientPublic;
};

function kstStamp(now: Date): string {
	const k = new Date(now.getTime() + 9 * 3_600_000);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${k.getUTCFullYear()}${p(k.getUTCMonth() + 1)}${p(k.getUTCDate())}-${p(k.getUTCHours())}${p(k.getUTCMinutes())}${p(k.getUTCSeconds())}`;
}

async function issueWidgetKey(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	origin: string,
	opts: { setHeaders?: (headers: Record<string, string>) => void; now?: Date } = {}
) {
	// 위젯 키는 DB 방식 인증에서만 통한다. 아니면 만들어 봐야 쓸 수 없으니 먼저 알린다.
	if ((env.MCP_AUTH_MODE ?? 'env') !== 'db') {
		return fail(503, {
			ok: false as const,
			message: 'widget_unavailable',
			ruleIds: [] as string[]
		});
	}

	const listed = await listBotClients(forUser(supabase, ownerId));
	if (!listed.error) {
		const active = listed.data.filter((b) => !b.revoked_at && isWidgetKey(b.scopes)).length;
		if (active >= MAX_ACTIVE_WIDGET_KEYS) {
			return fail(400, {
				ok: false as const,
				message: 'widget_limit',
				ruleIds: [] as string[]
			});
		}
	}

	const form = new FormData();
	form.set('name', `kwgt-widget-${kstStamp(opts.now ?? new Date())}`);
	form.set('profile', 'custom');
	form.set('description', 'KWGT 홈 화면 위젯(읽기 전용 요약)');
	form.set('rate_limit_per_min', String(WIDGET_RATE_LIMIT_PER_MIN));
	form.set('scopes', JSON.stringify([WIDGET_SCOPE]));

	const res = await handleIssueBotKey(supabase, ownerId, form, { setHeaders: opts.setHeaders });
	if (!res || !('ok' in res) || res.ok !== true || !('apiKey' in res)) return res;
	// handleIssueBotKey가 이미 no-store를 걸었다. SvelteKit setHeaders는 같은 헤더를 두 번 걸면 던지므로(500) 다시 걸지 않는다.
	const success: WidgetIssueSuccess = {
		ok: true,
		widgetUrl: `${origin}/api/widget/summary?k=${res.apiKey}`,
		botClient: res.botClient
	};
	return success;
}

const failBody = (status: number, message: string) =>
	fail(status, { ok: false as const, message, ruleIds: [] as string[] });

/** 발급: 예기치 못한 예외도 500 페이지가 아니라 설정 카드 오류 문구로 돌려준다. */
export async function handleIssueWidgetKey(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	origin: string,
	opts: { setHeaders?: (headers: Record<string, string>) => void; now?: Date } = {}
) {
	try {
		return await issueWidgetKey(supabase, ownerId, origin, opts);
	} catch (err) {
		console.error('[widget] issue failed', err instanceof Error ? err.message : 'unknown');
		return failBody(500, 'widget_issue_failed');
	}
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 위젯 주소 폐기 = 물리 삭제(t519u, 사용자 명시 요청). 본인 소유·권한이 정확히 widget:summary인 키만.
 * 일반 봇 키는 이 동작으로 지울 수 없다(그쪽 폐기는 기존 revoke 그대로). 삭제 RPC가 아직 없으면(마이그레이션 전)
 * 기존 방식(폐기 표시)으로 처리한다. 감사 이력이 있는 키는 DB가 폐기 표시만 한다.
 */
export async function handleDeleteWidgetKey(
	supabase: SupabaseClient<Database>,
	ownerId: string,
	form: FormData
) {
	try {
		const raw = form.get('id');
		const id = typeof raw === 'string' ? raw.trim() : '';
		if (!UUID_RE.test(id)) return failBody(400, 'id is required');

		const repo = forUser(supabase, ownerId);
		const listed = await listBotClients(repo);
		if (listed.error) return failFromDbError(503, listed.error);
		const target = listed.data.find((b) => b.id === id);
		if (!target || !isWidgetKey(target.scopes)) return failBody(404, 'bot client not found');

		const del = await deleteWidgetBotClientRpc(repo, id);
		if (del.error) {
			if (!isMissingRpcError(del.error)) return failFromDbError(400, del.error);
			if (target.revoked_at) return { ok: true as const, deleted: false as const };
			const rev = await revokeBotClient(repo, { id, reason: 'user_revoke' });
			if (rev.error) return failFromDbError(400, rev.error);
			return { ok: true as const, deleted: false as const };
		}
		if (del.data === 'not_found' || del.data == null) return failBody(404, 'bot client not found');
		return { ok: true as const, deleted: del.data === 'deleted' };
	} catch (err) {
		console.error('[widget] delete failed', err instanceof Error ? err.message : 'unknown');
		return failBody(500, 'widget_delete_failed');
	}
}
