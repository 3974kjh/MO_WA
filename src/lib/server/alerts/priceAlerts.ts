/**
 * B4 감시가·목표가 도달 알림 — 판정(순수 함수). 피드(submit_daily_market_feed)가 받은 종가로만 판정한다.
 *
 * - 대상: 보관 안 된 보유·매수 계획(positions.status holding|planned) 중 감시가(trigger_price)가 있고 관찰 전용(watch_only)이 아닌 행.
 *   거리·상태는 화면 게이지와 같은 함수(triggerState): below면 (종가−감시가)/감시가, above면 (감시가−종가)/감시가 ×100.
 *   - near(관심가 3% 이내): 0 < 거리 ≤ 3   - hit(관심가 도달): 거리 ≤ 0
 * - target(목표가 도달): 보유(holding) 종목의 최신 공식 목표가(targets_valuation source=internal, 종목 화면의 '공식'과 같은 값),
 *   종가 ≥ 목표가. 통화가 다르면 판정하지 않는다.
 * - 중복 방지(app_settings.alert_state): 키(종목|상태|종류)마다 마지막 알림 거래일(a)·그 피드 날짜(f)·조건 안에 있는지(in).
 *   조건에 '새로 들어올 때'만 알린다 → 같은 날 같은 알림은 한 번, 조건 안에 머무는 동안은 다시 안 보냄, 벗어났다 다시 들어오면 다시 알림.
 *   도달(hit) 상태에서 3% 이내로 되돌아온 것은 근접 알림으로 치지 않는다.
 * - 품질: estimated(추정) 종가로는 판정하지 않는다(상태도 그대로 둠, skipped에 남김). fallback(대체값)으로 판정한 알림은 quality='fallback' + '대체값 기준'.
 */
import { TRIGGER_WARN_PCT, triggerState, type TriggerDirection } from '$lib/dashboard/trigger';
import { formatMoney } from '$lib/format/money';

export const ALERT_STATE_KEY = 'alert_state';
/** 상태에 남기는 키 상한(오래된 것부터 버림) */
export const ALERT_STATE_MAX_KEYS = 200;

export type AlertKind = 'near' | 'hit' | 'target';
export type AlertQuality = 'primary' | 'fallback';

export type AlertPositionInput = {
	instrument_id: string;
	status: 'holding' | 'planned';
	currency: 'KRW' | 'USD';
	trigger_price: number | null;
	trigger_direction: TriggerDirection | null;
	watch_only: boolean;
};
export type AlertInstrument = { id: string; ticker: string; name: string };
export type AlertPriceInput = {
	ticker: string;
	as_of: string;
	close: number;
	currency: 'KRW' | 'USD';
	quality?: 'primary' | 'fallback' | 'estimated';
};
export type AlertTargetInput = {
	instrument_id: string;
	target_price: number;
	currency: 'KRW' | 'USD';
};

export type AlertStateEntry = { a?: string; f?: string; in?: boolean };
export type AlertState = { v: 1; k: Record<string, AlertStateEntry> };

export type FeedAlert = {
	ticker: string;
	name: string;
	kind: AlertKind;
	/** 판정에 쓴 종가와 그 거래일 */
	close: number;
	as_of: string;
	currency: 'KRW' | 'USD';
	/** 감시가(near·hit) 또는 목표가(target) */
	trigger: number;
	direction: TriggerDirection | null;
	/** 감시가·목표가까지 남은 거리(%) — near 양수, hit·target은 0 이하(넘어선 만큼) */
	dist_pct: number;
	quality: AlertQuality;
	status: 'holding' | 'planned';
	/** 한 줄 문장(봇 전달·푸시 본문에 그대로 써도 된다) */
	text: string;
};

export type AlertSkip = { ticker: string; reason: 'estimated' };

export type AlertEvaluation = {
	alerts: FeedAlert[];
	skipped: AlertSkip[];
	next: AlertState;
	changed: boolean;
	/** 이 feed_date에 (이번 호출 포함) 보낸 알림 수 — 현황판 '오늘 알림 n건' */
	todayCount: number;
};

export function emptyAlertState(): AlertState {
	return { v: 1, k: {} };
}

/** 저장된 값이 깨졌거나 옛 모양이면 빈 상태(= 처음 보는 것처럼 판정) */
export function parseAlertState(raw: unknown): AlertState {
	if (!raw || typeof raw !== 'object' || (raw as { v?: unknown }).v !== 1) return emptyAlertState();
	const k = (raw as { k?: unknown }).k;
	if (!k || typeof k !== 'object' || Array.isArray(k)) return emptyAlertState();
	const out: Record<string, AlertStateEntry> = {};
	for (const [key, e] of Object.entries(k as Record<string, unknown>)) {
		if (!e || typeof e !== 'object') continue;
		const x = e as Record<string, unknown>;
		const day = (v: unknown) =>
			typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
		out[key] = { a: day(x.a), f: day(x.f), in: x.in === true };
	}
	return { v: 1, k: out };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const KIND_LABEL: Record<AlertKind, string> = {
	near: `감시가 ${TRIGGER_WARN_PCT}% 이내`,
	hit: '감시가 도달',
	target: '목표가 도달'
};

export function alertText(a: Omit<FeedAlert, 'text'>): string {
	const p = (v: number) => formatMoney(v, a.currency, 'unit').exact;
	const ref = a.kind === 'target' ? '목표가' : '감시가';
	const dir = a.direction === 'above' ? ' 이상' : a.direction === 'below' ? ' 이하' : '';
	const dist = a.kind === 'near' ? ` · 남은 거리 ${a.dist_pct.toFixed(2)}%` : '';
	const fb = a.quality === 'fallback' ? ' · 대체값 기준' : '';
	return `${a.name} ${KIND_LABEL[a.kind]} · 종가 ${p(a.close)} (${a.as_of}) · ${ref} ${p(a.trigger)}${a.kind === 'target' ? '' : dir}${dist}${fb}`;
}

export function evaluateAlerts(input: {
	feedDate: string;
	positions: readonly AlertPositionInput[];
	instruments: readonly AlertInstrument[];
	prices: readonly AlertPriceInput[];
	targets: readonly AlertTargetInput[];
	state: AlertState;
}): AlertEvaluation {
	const inst = new Map(input.instruments.map((i) => [i.id, i]));
	const priceBy = new Map(input.prices.map((p) => [p.ticker, p]));
	const targetBy = new Map(input.targets.map((t) => [t.instrument_id, t]));
	const next: Record<string, AlertStateEntry> = { ...input.state.k };
	const alerts: FeedAlert[] = [];
	const skipped: AlertSkip[] = [];
	const skippedSet = new Set<string>();
	let changed = false;

	const set = (key: string, e: AlertStateEntry) => {
		const prev = next[key];
		if (prev?.a === e.a && prev?.f === e.f && Boolean(prev?.in) === Boolean(e.in)) return;
		next[key] = e;
		changed = true;
	};
	/** 조건 판정 하나: 새로 들어오면 알림 */
	const step = (key: string, cond: boolean, asOf: string, quiet = false): boolean => {
		const prev = next[key];
		if (!cond) {
			if (prev?.in) set(key, { ...prev, in: false });
			return false;
		}
		if (prev?.in || prev?.a === asOf || quiet) {
			set(key, { ...prev, in: true });
			return false;
		}
		set(key, { a: asOf, f: input.feedDate, in: true });
		return true;
	};

	for (const pos of input.positions) {
		const i = inst.get(pos.instrument_id);
		if (!i) continue;
		const price = priceBy.get(i.ticker);
		if (!price || !(price.close > 0)) continue;
		const target = pos.status === 'holding' ? targetBy.get(pos.instrument_id) : undefined;
		const relevant = (pos.trigger_price != null && !pos.watch_only) || target != null;
		if (!relevant) continue;
		if (price.quality === 'estimated') {
			if (!skippedSet.has(i.ticker)) {
				skippedSet.add(i.ticker);
				skipped.push({ ticker: i.ticker, reason: 'estimated' });
			}
			continue;
		}
		if (price.currency !== pos.currency) continue;
		const quality: AlertQuality = price.quality === 'fallback' ? 'fallback' : 'primary';
		const base = {
			ticker: i.ticker,
			name: i.name,
			close: price.close,
			as_of: price.as_of,
			currency: pos.currency,
			quality,
			status: pos.status
		};
		const t = triggerState({
			price: price.close,
			trigger: pos.trigger_price,
			direction: pos.trigger_direction,
			watchOnly: pos.watch_only
		});
		if (t.state === 'hit' || t.state === 'warn' || t.state === 'idle') {
			const kHit = `${i.ticker}|${pos.status}|hit`;
			const kNear = `${i.ticker}|${pos.status}|near`;
			const wasHit = next[kHit]?.in === true;
			const isHit = step(kHit, t.state === 'hit', price.as_of);
			const isNear = step(kNear, t.state === 'warn', price.as_of, wasHit);
			for (const [fire, kind] of [
				[isHit, 'hit'],
				[isNear, 'near']
			] as const) {
				if (!fire) continue;
				const a = {
					...base,
					kind,
					trigger: pos.trigger_price!,
					direction: t.direction,
					dist_pct: round2(t.distance)
				};
				alerts.push({ ...a, text: alertText(a) });
			}
		}
		if (target && target.currency === pos.currency && target.target_price > 0) {
			const dist = ((target.target_price - price.close) / target.target_price) * 100;
			if (step(`${i.ticker}|target`, dist <= 0, price.as_of)) {
				const a = {
					...base,
					kind: 'target' as const,
					trigger: target.target_price,
					direction: null,
					dist_pct: round2(dist)
				};
				alerts.push({ ...a, text: alertText(a) });
			}
		}
	}

	// 상한: 오래된 알림부터 버림(조건 안에 있는 키는 남긴다)
	const keys = Object.keys(next);
	if (keys.length > ALERT_STATE_MAX_KEYS) {
		const drop = keys
			.filter((k) => !next[k]!.in)
			.sort((x, y) => ((next[x]!.a ?? '') < (next[y]!.a ?? '') ? -1 : 1))
			.slice(0, keys.length - ALERT_STATE_MAX_KEYS);
		for (const k of drop) delete next[k];
		if (drop.length) changed = true;
	}
	const todayCount = Object.values(next).filter((e) => e.f === input.feedDate).length;
	return { alerts, skipped, next: { v: 1, k: next }, changed, todayCount };
}

/** 푸시 알림 하나(여러 건이면 묶어서 한 번 — 기기마다 1회 발송) */
export function pushMessage(alerts: readonly FeedAlert[]): {
	title: string;
	body: string;
	url: string;
	tag: string;
} | null {
	if (alerts.length === 0) return null;
	const first = alerts[0]!;
	const title =
		alerts.length === 1 ? `MO_WA ${KIND_LABEL[first.kind]}` : `MO_WA 가격 알림 ${alerts.length}건`;
	const body = alerts
		.slice(0, 4)
		.map((a) => a.text)
		.join('\n')
		.concat(alerts.length > 4 ? `\n외 ${alerts.length - 4}건` : '');
	const url =
		new Set(alerts.map((a) => a.ticker)).size === 1
			? `/stocks/${encodeURIComponent(first.ticker)}`
			: '/stocks';
	return { title, body, url, tag: `alerts-${first.as_of}` };
}
