/**
 * B4 감시가·목표가 알림: 판정 입력 읽기, 중복 방지 상태(app_settings.alert_state), 웹 푸시 구독(push_subscriptions).
 * 모두 owner 필터(fromRepo + withOwnerFilter). positions·targets_valuation은 읽기만 한다.
 * push_subscriptions 표가 아직 없으면(마이그레이션 미적용) missing=true로 돌려주고, 부르는 쪽은 조용히 끈다.
 */
import type { RepoClient } from './client';
import { fromRepo } from './db';
import { requireOwnerId, withOwnerFilter } from './owner';

export const ALERT_STATE_SETTING_KEY = 'alert_state';
/** 한 사용자 구독 상한(기기·브라우저 수) */
export const PUSH_SUBSCRIPTIONS_MAX = 5;

type Res<T> = Promise<{ data: T; error: Error | null }>;

export type AlertPositionRow = {
	instrument_id: string;
	status: 'holding' | 'planned';
	currency: 'KRW' | 'USD';
	trigger_price: number | null;
	trigger_direction: 'below' | 'above' | null;
	watch_only: boolean;
};

const num = (v: unknown): number | null => {
	if (v == null) return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

export async function listAlertPositions(repo: RepoClient): Res<AlertPositionRow[]> {
	let q = fromRepo(repo, 'positions')
		.select('instrument_id, status, currency, trigger_price, trigger_direction, watch_only')
		.is('archived_at', null)
		.in('status', ['holding', 'planned']);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	return {
		data: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
			instrument_id: String(r.instrument_id),
			status: r.status === 'planned' ? 'planned' : 'holding',
			currency: r.currency === 'USD' ? 'USD' : 'KRW',
			trigger_price: num(r.trigger_price),
			trigger_direction:
				r.trigger_direction === 'above'
					? 'above'
					: r.trigger_direction === 'below'
						? 'below'
						: null,
			watch_only: r.watch_only === true
		})),
		error: null
	};
}

/** 종목별 최신 공식 목표가(source=internal) — 종목 화면 '공식' 목표가와 같은 기준 */
export async function listOfficialTargets(
	repo: RepoClient,
	instrumentIds: readonly string[]
): Res<{ instrument_id: string; target_price: number; currency: 'KRW' | 'USD' }[]> {
	if (instrumentIds.length === 0) return { data: [], error: null };
	let q = fromRepo(repo, 'targets_valuation')
		.select('instrument_id, as_of, target_price, currency')
		.eq('source', 'internal')
		.in('instrument_id', [...instrumentIds])
		.not('target_price', 'is', null)
		.order('as_of', { ascending: false })
		.limit(200);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	if (error) return { data: [], error: error as Error };
	const seen = new Set<string>();
	const out: { instrument_id: string; target_price: number; currency: 'KRW' | 'USD' }[] = [];
	for (const r of (data ?? []) as Record<string, unknown>[]) {
		const id = String(r.instrument_id);
		const p = num(r.target_price);
		if (seen.has(id) || p == null || p <= 0) continue;
		seen.add(id);
		out.push({
			instrument_id: id,
			target_price: p,
			currency: r.currency === 'USD' ? 'USD' : 'KRW'
		});
	}
	return { data: out, error: null };
}

async function getSettingValue(repo: RepoClient, key: string): Res<unknown> {
	let q = fromRepo(repo, 'app_settings').select('value').eq('key', key).limit(1);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.maybeSingle();
	if (error) return { data: null, error: error as Error };
	return { data: (data as { value: unknown } | null)?.value ?? null, error: null };
}

async function saveSettingValue(
	repo: RepoClient,
	key: string,
	value: unknown
): Promise<{ error: Error | null }> {
	const { error } = await fromRepo(repo, 'app_settings').upsert(
		{ key, value: value as never },
		{ onConflict: 'owner_id,key' }
	);
	return { error: (error as Error | null) ?? null };
}

export const getAlertStateValue = (repo: RepoClient) =>
	getSettingValue(repo, ALERT_STATE_SETTING_KEY);

export const saveAlertStateValue = (repo: RepoClient, value: Record<string, unknown>) =>
	saveSettingValue(repo, ALERT_STATE_SETTING_KEY, value);

/** 시험 알림 쿨다운 기록(app_settings 키 push_test_at, 값 {t: 밀리초}) — 사용자 세션으로 본인 행만 */
export const PUSH_TEST_SETTING_KEY = 'push_test_at';
/** 읽은 쿨다운 기록: t(밀리초, 없거나 깨졌으면 null)와 행 값 그대로(raw, 행이 없으면 null — 조건부 갱신의 비교값) */
export type PushTestStamp = { t: number | null; raw: unknown };
export async function getPushTestAt(repo: RepoClient): Res<PushTestStamp> {
	const r = await getSettingValue(repo, PUSH_TEST_SETTING_KEY);
	const t = (r.data as { t?: unknown } | null)?.t;
	return {
		data: { t: typeof t === 'number' && Number.isFinite(t) ? t : null, raw: r.data },
		error: r.error
	};
}

/**
 * B5 리뷰 L-1(B4 이월): 시험 알림 쿨다운을 원자적으로 차지한다. DB 스키마·RPC 없이 기존 app_settings 한 행으로:
 * - 행이 있으면 `update … where owner_id·key·value = 읽은 값`(비교 후 교체). 같은 값을 읽은 병렬 요청 중
 *   Postgres 행 잠금 뒤 다시 확인한 조건을 통과하는 1건만 1행을 돌려받는다.
 * - 행이 없으면 `insert … on conflict do nothing`. 먼저 넣은 1건만 1행을 돌려받는다.
 * claimed=false면 다른 요청이 먼저 차지한 것(부르는 쪽은 429).
 */
export async function claimPushTestAt(
	repo: RepoClient,
	prev: PushTestStamp,
	now: number
): Promise<{ claimed: boolean; error: Error | null }> {
	const value = { t: now };
	if (prev.raw === null || prev.raw === undefined) {
		const { data, error } = await fromRepo(repo, 'app_settings')
			.upsert(
				{ key: PUSH_TEST_SETTING_KEY, value: value as never },
				{ onConflict: 'owner_id,key', ignoreDuplicates: true }
			)
			.select('key');
		if (error) return { claimed: false, error: error as Error };
		return { claimed: (data ?? []).length === 1, error: null };
	}
	let q = fromRepo(repo, 'app_settings')
		.update({ value: value as never })
		.eq('key', PUSH_TEST_SETTING_KEY)
		.eq('value', JSON.stringify(prev.raw));
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q.select('key');
	if (error) return { claimed: false, error: error as Error };
	return { claimed: (data ?? []).length === 1, error: null };
}

/* ---------------------------------- 웹 푸시 구독 ---------------------------------- */

export type PushSubscriptionRow = {
	id: string;
	endpoint: string;
	p256dh: string;
	auth: string;
	label: string | null;
	created_at: string;
};

/** 표가 없을 때(PostgREST PGRST205 · Postgres 42P01) */
export function isMissingTableError(err: unknown): boolean {
	const e = err as { code?: unknown; message?: unknown } | null;
	if (!e) return false;
	if (e.code === 'PGRST205' || e.code === '42P01') return true;
	return (
		typeof e.message === 'string' &&
		/push_subscriptions/.test(e.message) &&
		/schema cache|does not exist/.test(e.message)
	);
}

export async function listPushSubscriptions(
	repo: RepoClient
): Promise<{ data: PushSubscriptionRow[]; missing: boolean; error: Error | null }> {
	let q = fromRepo(repo, 'push_subscriptions')
		.select('id, endpoint, p256dh, auth, label, created_at')
		.order('created_at', { ascending: true })
		.limit(PUSH_SUBSCRIPTIONS_MAX * 2);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { data, error } = await q;
	if (error) {
		return { data: [], missing: isMissingTableError(error), error: error as Error };
	}
	return { data: (data ?? []) as PushSubscriptionRow[], missing: false, error: null };
}

export async function upsertPushSubscription(
	repo: RepoClient,
	sub: { endpoint: string; p256dh: string; auth: string; label: string | null }
): Promise<{ error: Error | null; missing: boolean }> {
	const { error } = await fromRepo(repo, 'push_subscriptions').upsert(
		{ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, label: sub.label },
		{ onConflict: 'owner_id,endpoint' }
	);
	return { error: (error as Error | null) ?? null, missing: isMissingTableError(error) };
}

export async function deletePushSubscriptionByEndpoint(
	repo: RepoClient,
	endpoint: string
): Promise<{ error: Error | null; missing: boolean }> {
	let q = fromRepo(repo, 'push_subscriptions').delete().eq('endpoint', endpoint);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { error } = await q;
	return { error: (error as Error | null) ?? null, missing: isMissingTableError(error) };
}

/** 푸시 서비스가 404/410으로 답한 구독 지우기 */
export async function deletePushSubscriptionsByIds(
	repo: RepoClient,
	ids: readonly string[]
): Promise<{ error: Error | null }> {
	if (ids.length === 0) return { error: null };
	let q = fromRepo(repo, 'push_subscriptions')
		.delete()
		.in('id', [...ids]);
	q = withOwnerFilter(q, requireOwnerId(repo));
	const { error } = await q;
	return { error: (error as Error | null) ?? null };
}
