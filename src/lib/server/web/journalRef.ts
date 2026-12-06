/**
 * PPMB-49 GET /journal/ref?i=<instrument id> — 일지 쓰기 참고 자료(읽기 전용).
 *
 * - 사용자 세션 RLS + owner 조건. 쓰기 없음(보유 기록은 읽기만, 일지 칸을 채우지 않음).
 * - 종목 한 개에 대해 독립 읽기 8개를 한 번에(Promise.all). 하나가 실패해도 그 칸만 failed에 넣고 나머지는 보인다.
 * - CPU: JSON 조각만 받고(payload 전체·meta 전체 X), 본문은 줄 단위 짧은 정규식 한 번씩만. 원문은 응답에 싣지 않는다.
 * - 값은 저장된 것만. 형식이 다른 조각은 버리고(없음으로 보임) 고쳐 채우지 않는다.
 */
import type { SupabaseClient, User } from '@supabase/supabase-js';
import {
	forUser,
	getCurrentPrincipleBody,
	getJournalInstrument,
	getLatestQuote,
	getProfilePlan,
	listJournalMentions,
	listStockPositions,
	listTargetHistory,
	listTickerEquityDocs,
	listTickerReports,
	type RefEquityRow
} from '$lib/server/repo';
import { publicListError } from '$lib/server/web/listError';
import { marketCurrency } from '$lib/journal/form';
import {
	REF_REPORTS_MAX,
	principleNotes,
	readBodyBlocks,
	type JournalRef,
	type RefBuyPlan,
	type RefCurrency,
	type RefPlanStep,
	type RefPlanTrigger,
	type RefProfilePlan,
	type RefReport,
	type RefSection
} from '$lib/journal/ref';
import { sectionKey, shortTitle } from '$lib/principles/doc';
import type { Database } from '$lib/types/database.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRefInstrumentId = (s: string | null): s is string => s != null && UUID_RE.test(s);

const isObj = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** stock_profiles.payload.plan 조각 → 형식이 맞는 단계·가격만 */
export function readProfilePlan(asOf: string, plan: unknown): RefProfilePlan | null {
	if (!isObj(plan)) return null;
	const steps: RefPlanStep[] = Array.isArray(plan.steps)
		? plan.steps
				.filter(
					(s): s is Record<string, unknown> =>
						isObj(s) && str(s.label) && num(s.ratio_pct) && typeof s.filled === 'boolean'
				)
				.slice(0, 12)
				.map((s) => ({
					label: s.label as string,
					ratio_pct: s.ratio_pct as number,
					filled: s.filled as boolean,
					condition: str(s.condition) && s.condition.trim() ? s.condition : null
				}))
		: [];
	const triggers: RefPlanTrigger[] = Array.isArray(plan.triggers)
		? plan.triggers
				.filter(
					(t): t is Record<string, unknown> =>
						isObj(t) &&
						num(t.price) &&
						t.price > 0 &&
						(t.direction === 'above' || t.direction === 'below')
				)
				.slice(0, 8)
				.map((t) => ({
					price: t.price as number,
					direction: t.direction as 'above' | 'below',
					label: str(t.label) ? t.label : ''
				}))
		: [];
	if (steps.length === 0 && triggers.length === 0) return null;
	return { as_of: asOf, status: str(plan.status) ? plan.status : '', steps, triggers };
}

/** 계획서 meta 조각 → 형식이 맞는 항목만(buyPlanMeta 스키마와 같은 범위). 하나도 없으면 null */
export function readBuyPlan(row: RefEquityRow): RefBuyPlan | null {
	const h =
		isObj(row.horizon) && (row.horizon.term === 'short' || row.horizon.term === 'long')
			? row.horizon.term
			: null;
	const t = num(row.target_return_pct) && row.target_return_pct > 0 ? row.target_return_pct : null;
	const sl = isObj(row.stop_line) ? row.stop_line : null;
	const sp = sl && num(sl.pct) && sl.pct < 0 && sl.pct >= -100 ? sl.pct : null;
	const spr = sl && num(sl.price) && sl.price > 0 ? sl.price : null;
	const tranches = Array.isArray(row.tranches)
		? row.tranches
				.filter(
					(x): x is Record<string, unknown> => isObj(x) && num(x.weight_pct) && x.weight_pct > 0
				)
				.slice(0, 10)
				.map((x) => ({
					weight_pct: x.weight_pct as number,
					scheduled_date:
						str(x.scheduled_date) && DAY_RE.test(x.scheduled_date) ? x.scheduled_date : null,
					condition: str(x.condition) && x.condition.trim() ? x.condition : null
				}))
		: [];
	if (h == null && t == null && sp == null && spr == null && tranches.length === 0) return null;
	return {
		report: reportOf(row),
		term: h,
		target_return_pct: t,
		stop_pct: sp,
		stop_price: spr,
		tranches
	};
}

function reportOf(r: {
	id: string;
	kind: string;
	slug: string;
	title: string;
	report_date: string;
	subtype?: string | null;
}): RefReport {
	return {
		id: r.id,
		kind: r.kind,
		slug: r.slug,
		title: r.title,
		report_date: r.report_date,
		subtype: r.subtype ?? null
	};
}

export type JournalRefResult =
	| { status: 'ok'; ref: JournalRef }
	| { status: 'not_found' }
	| { status: 'error' };

export async function loadJournalRef(
	locals: { supabase: SupabaseClient<Database>; user: User },
	instrumentId: string
): Promise<JournalRefResult> {
	const repo = forUser(locals.supabase, locals.user.id);
	const inst = await getJournalInstrument(repo, instrumentId);
	if (inst.error) {
		publicListError('journal.ref.instrument', inst.error);
		return { status: 'error' };
	}
	if (!inst.data) return { status: 'not_found' };
	const i = inst.data;
	const currency: RefCurrency | null = marketCurrency(i.market);

	const [pos, quote, plan, docs, targets, journal, reports, principles] = await Promise.all([
		listStockPositions(repo, i.id),
		getLatestQuote(repo, i.id),
		getProfilePlan(repo, i.id),
		listTickerEquityDocs(repo, i.ticker),
		listTargetHistory(repo, i.id),
		listJournalMentions(repo, i.ticker),
		listTickerReports(repo, i.ticker, REF_REPORTS_MAX),
		getCurrentPrincipleBody(repo)
	]);
	const failed: RefSection[] = [];
	const fail = (s: RefSection, e: Error | null) => {
		if (!e) return false;
		publicListError(`journal.ref.${s}`, e);
		failed.push(s);
		return true;
	};

	let holding: JournalRef['holding'] = null;
	if (!fail('holding', pos.error)) {
		const p =
			pos.data.find((x) => x.status === 'holding') ?? pos.data.find((x) => x.status === 'planned');
		if (p)
			holding = {
				status: p.status as 'holding' | 'planned',
				qty: p.qty,
				avg_price: p.avg_price,
				breakeven: p.breakeven,
				trigger_price: p.trigger_price,
				trigger_direction: p.trigger_direction,
				currency: p.currency,
				base_at: p.base_at
			};
	}
	const q = fail('quote', quote.error) ? null : quote.data;
	const profilePlan =
		fail('plan', plan.error) || !plan.data
			? null
			: readProfilePlan(plan.data.as_of, plan.data.plan);

	let buyPlan: JournalRef['buyPlan'] = null;
	let body: JournalRef['body'] = null;
	if (!fail('buyPlan', docs.error)) {
		const bp = docs.data.find((d) => d.subtype === 'buy_plan');
		buyPlan = bp ? readBuyPlan(bp) : null;
		// 구조 블록: 계획서 본문 먼저, 블록이 없으면 최신 기업분석 본문
		for (const d of docs.data) {
			if (!d.body_md) continue;
			const b = readBodyBlocks(d.body_md, currency);
			if (b.tranche.length || b.kpis.length) {
				body = { report: reportOf(d), ...b };
				break;
			}
		}
	}
	const tgt = fail('targets', targets.error)
		? []
		: targets.data
				.filter((t) => num(t.target_price) && (t.target_price as number) > 0)
				.slice(0, 6)
				.map((t) => ({
					as_of: t.as_of,
					target_price: t.target_price as number,
					currency: t.currency,
					source: t.source,
					source_name: t.source_name,
					opinion: t.opinion
				}));
	const notes =
		fail('principles', principles.error) || !principles.data
			? null
			: {
					report_date: principles.data.report_date,
					notes: principleNotes(principles.data.body_md ?? '', i.ticker, i.name),
					titles: principleSections(principles.data.body_md ?? '')
				};
	const ref: JournalRef = {
		instrument: { id: i.id, ticker: i.ticker, name: i.name, currency },
		holding,
		quote: q,
		plan: profilePlan,
		buyPlan,
		body,
		targets: tgt,
		principles: notes,
		journal: fail('journal', journal.error) ? { items: [], total: 0 } : journal.data,
		reports: fail('reports', reports.error) ? [] : reports.data.map(reportOf),
		failed
	};
	return { status: 'ok', ref };
}

/**
 * 현행 원칙의 번호 절 이름(PPMB-50): 최상위 `## n. 제목` 줄만(원칙 화면 sec-n과 같은 sectionKey). 코드 블록 안은 건너뛴다.
 * 같은 번호가 두 번이면 앞의 것(원칙 화면 앵커와 같은 규칙).
 */
export function principleSections(md: string): Record<string, string> {
	const out: Record<string, string> = {};
	let fence = false;
	for (const raw of md.split('\n')) {
		if (/^\s*(```|~~~)/.test(raw)) fence = !fence;
		if (fence || !raw.startsWith('## ')) continue;
		const title = raw.slice(3).trim();
		const { n } = sectionKey(title);
		if (n !== null && !(String(n) in out)) out[String(n)] = shortTitle(title);
	}
	return out;
}
