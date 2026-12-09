/**
 * B4 피드 뒤 알림: 판정 입력 읽기 → 판정(evaluateAlerts) → 중복 방지 상태 저장 → 웹 푸시(응답 뒤 waitUntil).
 * - 어떤 단계가 실패해도 피드 결과는 그대로 성공이다(던지지 않는다). 실패는 meta.error(단계)와 서버 로그 한 줄.
 * - dry_run: 판정만(미리 보기). 상태를 쓰지 않고 푸시도 보내지 않는다.
 * - 웹 푸시: VAPID 설정이 없으면 'off'(no_keys), 구독 표가 없으면 응답 뒤 로그만 남기고 끈다(no_table). 404/410 구독은 지운다.
 *   발송은 응답을 막지 않도록 waitUntil 안에서만 한다(구독 읽기 포함).
 */
import {
	deletePushSubscriptionsByIds,
	getAlertStateValue,
	listAlertPositions,
	listOfficialTargets,
	listPushSubscriptions,
	saveAlertStateValue,
	type RepoClient
} from '$lib/server/repo';
import { sendPush, type VapidConfig } from '$lib/server/push/webpush';
import { isAllowedPushEndpoint } from '$lib/server/push/subscription';
import {
	evaluateAlerts,
	parseAlertState,
	pushMessage,
	type AlertInstrument,
	type AlertPriceInput,
	type AlertSkip,
	type FeedAlert
} from './priceAlerts';

export type PushPlan =
	| { status: 'dry_run' | 'none' }
	| { status: 'off'; reason: 'no_keys' | 'state_not_saved' }
	| { status: 'queued' };

export type FeedAlertsMeta = {
	today_count: number;
	skipped: AlertSkip[];
	/** dry_run: 미리 보기 · saved/unchanged: 상태 저장 결과 */
	state: 'dry_run' | 'saved' | 'unchanged' | 'error';
	push: PushPlan;
	/** 판정을 못 한 단계(있으면 alerts는 빈 배열) */
	error?: 'positions' | 'targets' | 'state_read' | 'unexpected';
};

export type FeedAlertsOutcome = { alerts: FeedAlert[]; meta: FeedAlertsMeta; stateSaved: boolean };

export type PushDeps = {
	vapid: VapidConfig | null;
	waitUntil?: (p: Promise<unknown>) => void;
	fetch?: typeof fetch;
};

export type PushRunLog = {
	sent: number;
	ok: number;
	gone: number;
	failed: number;
	status: 'sent' | 'no_table' | 'no_subscriptions' | 'list_error';
};

const LOG = 'feed_alerts';

export async function deliverPush(
	repo: RepoClient,
	alerts: readonly FeedAlert[],
	vapid: VapidConfig,
	fetchFn: typeof fetch = fetch
): Promise<PushRunLog> {
	const msg = pushMessage(alerts);
	const empty = { sent: 0, ok: 0, gone: 0, failed: 0 };
	if (!msg) return { ...empty, status: 'no_subscriptions' };
	const subs = await listPushSubscriptions(repo);
	if (subs.missing) return { ...empty, status: 'no_table' };
	if (subs.error) return { ...empty, status: 'list_error' };
	if (subs.data.length === 0) return { ...empty, status: 'no_subscriptions' };
	const payload = JSON.stringify(msg);
	// 저장 때 검사했지만 보내기 전에도 한 번 더(알려진 푸시 서비스로만 나간다)
	const targets = subs.data.filter((s) => isAllowedPushEndpoint(s.endpoint));
	if (targets.length === 0) return { ...empty, status: 'no_subscriptions' };
	const results = await Promise.all(
		targets.map((s) =>
			sendPush(s, payload, vapid, fetchFn, { ttl: 86_400, urgency: 'normal', topic: msg.tag })
		)
	);
	const goneIds = results.filter((r) => r.gone && r.id).map((r) => r.id!);
	if (goneIds.length) await deletePushSubscriptionsByIds(repo, goneIds);
	const log: PushRunLog = {
		sent: results.length,
		ok: results.filter((r) => r.ok).length,
		gone: goneIds.length,
		failed: results.filter((r) => !r.ok && !r.gone).length,
		status: 'sent'
	};
	// 주소(endpoint)·키는 남기지 않는다. 호스트와 상태 코드만.
	console.log(
		JSON.stringify({
			evt: LOG,
			...log,
			results: results.map((r) => ({ host: r.host, status: r.status }))
		})
	);
	return log;
}

export async function runFeedAlerts(
	repo: RepoClient,
	input: {
		feedDate: string;
		dryRun: boolean;
		prices: readonly AlertPriceInput[];
		instruments: readonly AlertInstrument[];
	},
	push: PushDeps
): Promise<FeedAlertsOutcome> {
	const fail = (error: NonNullable<FeedAlertsMeta['error']>, err?: unknown): FeedAlertsOutcome => {
		console.warn(
			JSON.stringify({
				evt: LOG,
				stage: error,
				err: String((err as Error)?.message ?? err).slice(0, 160)
			})
		);
		return {
			alerts: [],
			stateSaved: false,
			meta: {
				today_count: 0,
				skipped: [],
				state: input.dryRun ? 'dry_run' : 'error',
				push: { status: 'none' },
				error
			}
		};
	};
	try {
		// 서로 독립인 두 읽기는 한 번에(B4 리뷰 Nit). 목표가는 보유 종목 id가 필요해서 그 뒤
		const [pos, st] = await Promise.all([listAlertPositions(repo), getAlertStateValue(repo)]);
		if (pos.error) return fail('positions', pos.error);
		const holdingIds = [
			...new Set(pos.data.filter((p) => p.status === 'holding').map((p) => p.instrument_id))
		];
		const targets = await listOfficialTargets(repo, holdingIds);
		if (targets.error) return fail('targets', targets.error);
		if (st.error) return fail('state_read', st.error);

		const ev = evaluateAlerts({
			feedDate: input.feedDate,
			positions: pos.data,
			instruments: input.instruments,
			prices: input.prices,
			targets: targets.data,
			state: parseAlertState(st.data)
		});

		let state: FeedAlertsMeta['state'] = 'dry_run';
		let stateSaved = false;
		if (!input.dryRun) {
			if (ev.changed) {
				const w = await saveAlertStateValue(repo, ev.next);
				state = w.error ? 'error' : 'saved';
				stateSaved = !w.error;
				if (w.error)
					console.warn(
						JSON.stringify({
							evt: LOG,
							stage: 'state_write',
							err: String(w.error.message).slice(0, 160)
						})
					);
			} else state = 'unchanged';
		}

		let plan: PushPlan;
		if (input.dryRun) plan = { status: 'dry_run' };
		else if (ev.alerts.length === 0) plan = { status: 'none' };
		// 상태를 못 저장했으면 보내지 않는다(다음 피드에서 같은 알림이 한 번 더 가는 것을 막는다, B4 리뷰 Nit-7)
		else if (state === 'error') plan = { status: 'off', reason: 'state_not_saved' };
		else if (!push.vapid) plan = { status: 'off', reason: 'no_keys' };
		else {
			const vapid = push.vapid;
			const job = deliverPush(repo, ev.alerts, vapid, push.fetch ?? fetch).then(
				(log) => {
					if (log.status !== 'sent') console.log(JSON.stringify({ evt: LOG, ...log }));
				},
				(err) =>
					console.warn(JSON.stringify({ evt: LOG, stage: 'push', err: String(err).slice(0, 160) }))
			);
			if (push.waitUntil) push.waitUntil(job);
			else void job;
			plan = { status: 'queued' };
		}

		return {
			alerts: ev.alerts,
			stateSaved,
			meta: { today_count: ev.todayCount, skipped: ev.skipped, state, push: plan }
		};
	} catch (err) {
		return fail('unexpected', err);
	}
}
