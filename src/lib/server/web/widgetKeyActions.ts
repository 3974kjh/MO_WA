/**
 * t516u 설정의 'KWGT 위젯 주소 만들기' 폼 동작.
 * 기존 봇 키 발급(handleIssueBotKey)을 그대로 쓴다 — 프로필 custom, 권한 widget:summary 하나, 분당 30회.
 * DB에는 앞자리+해시만 저장되고, 전체 주소는 이 응답에서 한 번만 돌려준다. 폐기는 기존 revoke 동작을 쓴다.
 */
import { fail } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { SupabaseClient } from '@supabase/supabase-js';
import { forUser, listBotClients, type BotClientPublic } from '$lib/server/repo';
import type { Database } from '$lib/types/database.types';
import { isWidgetKey, WIDGET_SCOPE } from '$lib/widget/scope';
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

export async function handleIssueWidgetKey(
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
	opts.setHeaders?.({ 'cache-control': 'no-store' });
	const success: WidgetIssueSuccess = {
		ok: true,
		widgetUrl: `${origin}/api/widget/summary?k=${res.apiKey}`,
		botClient: res.botClient
	};
	return success;
}
