/**
 * PPMB-49 일지 쓰기 '참고 자료' 패널 — 데이터 모양과 순수 계산(서버 GET /journal/ref와 화면이 함께 쓴다).
 *
 * 원칙(사용자 결정): 사이트 DB에 **이미 저장된 값만** 보인다. 근사치·추정값을 만들지 않고, 없으면 '없음'.
 * - 계산은 저장된 두 값의 사칙연산만 한다(예: 평균 단가 × 0.7 = −30% 선, 현재가 대비 거리). 계산값은 `calc`로 표시한다.
 * - 리포트 본문에서는 R-FMT-14 구조 블록(`:::tranche`·`:::kpi`)만 읽는다. 자유 문장 속 숫자는 꺼내지 않는다.
 * - 통화가 다른 가격은 같은 막대에 올리지 않는다(환산하지 않음).
 * - 이 파일은 읽기·표시 전용이다. 보유 기록을 바꾸거나 일지 칸을 자동으로 채우지 않는다.
 */
import type { JournalType } from '$lib/routing/listQuery';

export type RefCurrency = 'KRW' | 'USD';
export type RefReport = {
	id: string;
	kind: string;
	slug: string;
	title: string;
	report_date: string;
	subtype?: string | null;
};
export type RefHolding = {
	status: 'holding' | 'planned';
	qty: number | null;
	avg_price: number | null;
	breakeven: number | null;
	trigger_price: number | null;
	trigger_direction: 'below' | 'above';
	currency: RefCurrency;
	base_at: string | null;
};
export type RefQuote = {
	close: number;
	as_of: string;
	change_pct: number | null;
	currency: string;
};
export type RefPlanStep = {
	label: string;
	ratio_pct: number;
	filled: boolean;
	condition: string | null;
};
export type RefPlanTrigger = { price: number; direction: 'above' | 'below'; label: string };
/** stock_profiles.payload.plan(종목 리포트의 매수 계획) */
export type RefProfilePlan = {
	as_of: string;
	status: string;
	steps: RefPlanStep[];
	triggers: RefPlanTrigger[];
};
/** 매수 계획서(reports.subtype='buy_plan') meta에서 형식이 맞는 것만 */
export type RefBuyPlan = {
	report: RefReport;
	term: 'short' | 'long' | null;
	target_return_pct: number | null;
	stop_pct: number | null;
	stop_price: number | null;
	tranches: Array<{ weight_pct: number; scheduled_date: string | null; condition: string | null }>;
};
export type RefTrancheRow = { label: string; weight_pct: number; condition: string | null };
export type RefKpiPrice = { label: string; low: number; high: number | null; text: string };
/** 최신 기업분석·계획서 본문의 구조 블록 */
export type RefBodyBlocks = {
	report: RefReport;
	trancheTitle: string | null;
	tranche: RefTrancheRow[];
	kpis: RefKpiPrice[];
};
export type RefTarget = {
	as_of: string;
	target_price: number;
	currency: RefCurrency;
	source: 'internal' | 'broker';
	source_name: string;
	opinion: 'buy' | 'hold' | 'sell';
};
export type RefJournalItem = {
	id: string;
	entry_date: string;
	kind: string;
	state: string;
	title: string;
};
export type RefSection =
	| 'holding'
	| 'quote'
	| 'plan'
	| 'buyPlan'
	| 'targets'
	| 'journal'
	| 'reports'
	| 'principles';

export type JournalRef = {
	instrument: { id: string; ticker: string; name: string; currency: RefCurrency | null };
	holding: RefHolding | null;
	quote: RefQuote | null;
	plan: RefProfilePlan | null;
	buyPlan: RefBuyPlan | null;
	body: RefBodyBlocks | null;
	targets: RefTarget[];
	/** 현행 원칙 본문에서 이 종목 이름·코드가 나온 줄(종목별 예외 기록 등) */
	/** titles: 현행 원칙의 번호 절 이름(키 = 절 번호, PPMB-50). 비면 절을 읽지 못한 것 */
	principles: { report_date: string; notes: string[]; titles: Record<string, string> } | null;
	journal: { items: RefJournalItem[]; total: number };
	/** 이 종목이 든 최근 리포트(리포트 연결 추천) */
	reports: RefReport[];
	/** 읽지 못한 칸(화면은 그 칸만 '불러오지 못했어요') */
	failed: RefSection[];
};

export const REF_REPORTS_MAX = 5;
export const REF_NOTES_MAX = 3;
const NOTE_MAX_CHARS = 180;
/** 원칙 12절: −30%면 논지와 상관없이 50% 축소 */
export const PRINCIPLE_HARD_CUT_PCT = -30;

/* ---------------- 리포트 본문 구조 블록 ---------------- */

const PCT_RE = /^(\d{1,3}(?:\.\d+)?)\s*%$/;

/**
 * 본문에서 `:::tranche 제목` / `:::kpi` 블록만 읽는다(렌더러 rich.ts와 같은 항목 형식).
 * - tranche: `- 1회차 | 10% | 조건` (최대 10)
 * - kpi: `- 라벨: 값 · 보조` (최대 8) — 이 중 가격 라벨이고 값이 숫자 하나(또는 A~B)인 것만 돌려준다.
 */
export function readBodyBlocks(
	md: string,
	currency: RefCurrency | null
): { trancheTitle: string | null; tranche: RefTrancheRow[]; kpis: RefKpiPrice[] } {
	let trancheTitle: string | null = null;
	const tranche: RefTrancheRow[] = [];
	const kpis: RefKpiPrice[] = [];
	let mode: 'tranche' | 'kpi' | null = null;
	let tranchesSeen = false;
	for (const raw of md.split('\n')) {
		const line = raw.trim();
		if (mode === null) {
			const m = /^:::\s*(tranche|kpi)\b\s*(.*)$/.exec(line);
			if (!m) continue;
			if (m[1] === 'tranche') {
				// 첫 tranche 블록만(여러 개면 첫 계획이 기준)
				if (tranchesSeen) {
					mode = null;
					continue;
				}
				tranchesSeen = true;
				trancheTitle = m[2].trim() || null;
			}
			mode = m[1] as 'tranche' | 'kpi';
			continue;
		}
		if (line === ':::') {
			mode = null;
			continue;
		}
		const item = /^[-*]\s+(.+)$/.exec(line);
		if (!item) continue;
		if (mode === 'tranche' && tranche.length < 10) {
			const parts = item[1].split('|').map((s) => s.trim());
			const pm = PCT_RE.exec(parts[1] ?? '');
			if (!parts[0] || !pm) continue;
			const p = Number(pm[1]);
			if (!(p > 0 && p <= 100)) continue;
			tranche.push({ label: parts[0], weight_pct: p, condition: parts[2] || null });
		} else if (mode === 'kpi' && kpis.length < 8) {
			const k = kpiPrice(item[1], currency);
			if (k) kpis.push(k);
		}
	}
	return { trancheTitle, tranche, kpis };
}

const PRICE_LABEL_RE =
	/(목표|손절|중단|매수\s*(가|구간|가격|선)|진입|지지|저항|회차|평단|매도\s*(가|선))/;
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const PRICE_VALUE_RE = new RegExp(
	String.raw`^(₩|\$|US\$)?\s*${NUM}\s*(?:(?:~|–|−|-)\s*(₩|\$)?\s*${NUM})?\s*(원|달러|USD|KRW)?$`
);

function toNum(int: string, frac: string | undefined): number {
	return Number(int.replace(/,/g, '') + (frac ? `.${frac}` : ''));
}

/** `라벨: 값 · 보조` → 가격 라벨이고 값이 순수 가격이면 그 값. 통화 표시가 종목 통화와 다르면 버린다. */
export function kpiPrice(item: string, currency: RefCurrency | null): RefKpiPrice | null {
	const c = item.indexOf(':');
	if (c <= 0) return null;
	const label = item.slice(0, c).trim().replace(/\*\*/g, '');
	if (!PRICE_LABEL_RE.test(label)) return null;
	const value = item
		.slice(c + 1)
		.split('·')[0]
		.trim()
		.replace(/\*\*/g, '');
	const m = PRICE_VALUE_RE.exec(value);
	if (!m) return null;
	const [, pre, i1, f1, pre2, i2, f2, suf] = m;
	const marks = [pre, pre2, suf].filter(Boolean).join(' ');
	const krw = /₩|원|KRW/.test(marks);
	const usd = /\$|달러|USD/.test(marks);
	if (krw && usd) return null;
	if (currency === 'KRW' && usd) return null;
	if (currency === 'USD' && krw) return null;
	if (!krw && !usd && currency == null) return null;
	const low = toNum(i1, f1);
	const high = i2 ? toNum(i2, f2) : null;
	if (!(low > 0) || (high != null && !(high > low))) return null;
	return { label, low, high, text: value };
}

/* ---------------- 원칙 본문에서 이 종목 줄 ---------------- */

function plainLine(s: string): string {
	return s
		.replace(/^\s{0,3}(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
		.replace(/\*\*|__|`/g, '')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * 원칙 요약 규칙에 현행 원칙의 절 이름을 붙인다. 절을 읽었는데 그 번호가 없으면 missing(숨기지 않고 알린다).
 * 절을 하나도 못 읽었으면(형식이 다름·불러오기 실패) 이름 없이 그대로.
 */
export function currentRules(
	rules: PrincipleRule[],
	titles: Record<string, string> | undefined
): (PrincipleRule & { title: string; missing: boolean })[] {
	const has = !!titles && Object.keys(titles).length > 0;
	return rules.map((r) => {
		const t = has ? titles[String(r.sec)] : undefined;
		return { ...r, title: t ?? '', missing: has && t === undefined };
	});
}

/** 현행 원칙 원문에서 종목 이름·코드가 나온 줄(최대 REF_NOTES_MAX, 줄마다 180자). 계산 없음. */
export function principleNotes(md: string, ticker: string, name: string): string[] {
	const keys = [ticker, name].filter((k) => k && [...k].length >= 2);
	if (keys.length === 0) return [];
	const out: string[] = [];
	for (const raw of md.split('\n')) {
		if (!keys.some((k) => raw.includes(k))) continue;
		const p = plainLine(raw);
		if (!p || out.includes(p)) continue;
		out.push(
			[...p].length > NOTE_MAX_CHARS ? [...p].slice(0, NOTE_MAX_CHARS - 1).join('') + '…' : p
		);
		if (out.length >= REF_NOTES_MAX) break;
	}
	return out;
}

/* ---------------- 가격 막대 ---------------- */

/** mine = 내 기록(보유·계획서) · rec = 리포트가 제시 · calc = 저장값으로 계산 · now = 현재가 */
export type LevelKind = 'mine' | 'rec' | 'calc' | 'now';
export type RefLevel = {
	key: string;
	label: string;
	price: number;
	/** 구간 끝(kpi `A~B`) */
	high?: number;
	kind: LevelKind;
	/** 출처 한 줄(예: '보유 기록', '계획서 2026-11-20') */
	source: string;
};

export function refCurrency(
	ref: Pick<JournalRef, 'instrument' | 'holding' | 'quote'>
): RefCurrency | null {
	const q = ref.quote?.currency;
	if (q === 'KRW' || q === 'USD') return q;
	return ref.holding?.currency ?? ref.instrument.currency;
}

/** '2026-12-04' → '2026.12.04' */
const dd = (d: string | null | undefined) => (d ?? '').slice(0, 10).replaceAll('-', '.');
const MINUS = '\u2212';

const pos = (v: number | null | undefined): v is number =>
	typeof v === 'number' && Number.isFinite(v) && v > 0;
const round = (v: number, cur: RefCurrency | null) =>
	cur === 'KRW' ? Math.round(v) : Math.round(v * 100) / 100;

/** 막대에 올릴 가격들(같은 통화만, 가격 오름차순). 값이 없는 것은 넣지 않는다. */
export function refLevels(ref: JournalRef): RefLevel[] {
	const cur = refCurrency(ref);
	const out: RefLevel[] = [];
	const h = ref.holding && ref.holding.currency === cur ? ref.holding : null;
	// 같은 가격은 먼저 넣은 것(우선순위: 현재가 → 내 기록 → 종목 리포트 → 계획서 → 계산 → 목표가 → 본문 kpi)만 남긴다
	const add = (l: RefLevel) => {
		if (!pos(l.price)) return;
		if (out.some((o) => o.price === l.price && (o.high ?? null) === (l.high ?? null))) return;
		out.push(l);
	};
	if (ref.quote && pos(ref.quote.close) && ref.quote.currency === cur)
		add({
			key: 'now',
			label: '현재가',
			price: ref.quote.close,
			kind: 'now',
			source: `종가 ${dd(ref.quote.as_of)}`
		});
	if (h) {
		if (pos(h.avg_price) && h.status === 'holding')
			add({
				key: 'avg',
				label: '평균 단가',
				price: h.avg_price,
				kind: 'mine',
				source: '보유 기록'
			});
		if (pos(h.breakeven) && h.breakeven !== h.avg_price)
			add({ key: 'be', label: '손익분기', price: h.breakeven, kind: 'mine', source: '보유 기록' });
		if (pos(h.trigger_price))
			add({
				key: 'trig',
				label: h.trigger_direction === 'above' ? '감시 가격(이상)' : '감시 가격(이하)',
				price: h.trigger_price,
				kind: 'mine',
				source: h.status === 'planned' ? '매수 계획 기록' : '보유 기록'
			});
	}
	ref.plan?.triggers.forEach((t, i) =>
		add({
			key: `pt${i}`,
			label: t.label || '계획 가격',
			price: t.price,
			kind: 'rec',
			source: `종목 리포트 ${dd(ref.plan?.as_of)}`
		})
	);
	const bp = ref.buyPlan;
	if (bp) {
		const src = `계획서 ${dd(bp.report.report_date)}`;
		if (pos(bp.stop_price))
			add({ key: 'stop', label: '손절선', price: bp.stop_price, kind: 'mine', source: src });
		const avg = h?.status === 'holding' && pos(h.avg_price) ? h.avg_price : null;
		if (avg && bp.stop_pct != null && !pos(bp.stop_price))
			add({
				key: 'stopc',
				label: `손절선 ${MINUS}${Math.abs(bp.stop_pct)}%`,
				price: round(avg * (1 + bp.stop_pct / 100), cur),
				kind: 'calc',
				source: `평균 단가 × 계획서 손절 %`
			});
		if (avg && pos(bp.target_return_pct))
			add({
				key: 'tgt',
				label: `목표 +${bp.target_return_pct}%`,
				price: round(avg * (1 + bp.target_return_pct / 100), cur),
				kind: 'calc',
				source: '평균 단가 × 계획서 목표 수익률'
			});
	}
	if (h?.status === 'holding' && pos(h.avg_price))
		add({
			key: 'cut30',
			label: '−30% 선',
			price: round(h.avg_price * (1 + PRINCIPLE_HARD_CUT_PCT / 100), cur),
			kind: 'calc',
			source: '원칙 12절 · 평균 단가 × 0.7'
		});
	const seenTarget = new Set<string>();
	for (const t of ref.targets) {
		if (t.currency !== cur || seenTarget.has(t.source_name)) continue;
		seenTarget.add(t.source_name);
		add({
			key: `tv${seenTarget.size}`,
			label: `목표가 · ${t.source_name}`,
			price: t.target_price,
			kind: 'rec',
			source: `${t.source === 'internal' ? '내부' : '증권사'} ${dd(t.as_of)}`
		});
		if (seenTarget.size >= 2) break;
	}
	ref.body?.kpis.forEach((k, i) =>
		add({
			key: `kpi${i}`,
			label: k.label,
			price: k.low,
			...(k.high != null ? { high: k.high } : {}),
			kind: 'rec',
			source: `리포트 ${dd(ref.body?.report.report_date)}`
		})
	);
	return out.sort((a, b) => a.price - b.price);
}

/** 목록에 먼저 보일 가격: 현재가 위·아래로 가까운 것 각 `n`개(현재가 포함). 현재가가 없으면 앞에서 2n개. */
export function nearLevels(levels: readonly RefLevel[], n = 3): RefLevel[] {
	const i = levels.findIndex((l) => l.key === 'now');
	if (i < 0) return levels.slice(0, n * 2);
	return levels.slice(Math.max(0, i - n), i + n + 1);
}

/** 막대 눈금 범위(가격들 + 5% 여백). 가격이 하나뿐이면 ±10%. */
export function levelScale(levels: readonly RefLevel[]): { min: number; max: number } | null {
	if (levels.length === 0) return null;
	let lo = Infinity;
	let hi = -Infinity;
	for (const l of levels) {
		lo = Math.min(lo, l.price);
		hi = Math.max(hi, l.high ?? l.price);
	}
	if (hi === lo) return { min: lo * 0.9, max: hi * 1.1 };
	const pad = (hi - lo) * 0.05;
	return { min: lo - pad, max: hi + pad };
}

/* ---------------- 체크리스트 ---------------- */

export type CheckLine = {
	key: string;
	text: string;
	/** 부호 있는 % 값(빨강·파랑 표시). 없으면 글만 */
	pct?: number;
	/** 근거(작은 글) */
	basis?: string;
};

const pctOf = (to: number, from: number) => (to / from - 1) * 100;

/**
 * 현재 상태 체크리스트: 저장된 값끼리의 비율만. 현재가가 없으면 거리 줄은 만들지 않는다.
 */
export function refChecklist(
	ref: JournalRef,
	levels: readonly RefLevel[] = refLevels(ref)
): CheckLine[] {
	const out: CheckLine[] = [];
	const now = levels.find((l) => l.key === 'now')?.price ?? null;
	const h = ref.holding;
	const avg = levels.find((l) => l.key === 'avg')?.price ?? null;
	if (now && avg)
		out.push({
			key: 'ret',
			text: '평균 단가 대비 수익률',
			pct: pctOf(now, avg),
			basis: '현재가 ÷ 평균 단가'
		});
	if (now) {
		const near = (keys: string[]) => levels.filter((l) => keys.some((k) => l.key.startsWith(k)));
		for (const l of near(['stop', 'cut30'])) {
			out.push({
				key: `d-${l.key}`,
				text: `${l.label}까지`,
				pct: pctOf(l.price, now),
				basis: l.source
			});
		}
		const below = levels
			.filter((l) => (l.key === 'trig' || l.key.startsWith('pt')) && l.price < now)
			.sort((a, b) => b.price - a.price)[0];
		if (below)
			out.push({
				key: 'd-next',
				text: `아래쪽 다음 가격(${below.label})까지`,
				pct: pctOf(below.price, now),
				basis: below.source
			});
		for (const l of near(['tgt', 'tv'])) {
			out.push({
				key: `d-${l.key}`,
				text: `${l.label}까지`,
				pct: pctOf(l.price, now),
				basis: l.source
			});
		}
	}
	const next = ref.plan?.steps.find((s) => !s.filled);
	if (next)
		out.push({
			key: 'step',
			text: `다음 회차: ${next.label} (${next.ratio_pct}%)${next.condition ? ` · 조건 ${next.condition}` : ''}`,
			basis: `종목 리포트 ${dd(ref.plan?.as_of)}`
		});
	else if (ref.plan && ref.plan.steps.length > 0)
		out.push({
			key: 'step',
			text: '계획한 회차를 모두 채웠어요',
			basis: `종목 리포트 ${dd(ref.plan.as_of)}`
		});
	if (h?.status === 'planned' && !now)
		out.push({ key: 'noq', text: '현재가 기록이 없어 거리를 계산하지 않았어요' });
	return out;
}

/* ---------------- 원칙 요약·쓰는 법 ---------------- */

/**
 * 원칙 요약(코드 상수, 원칙 2026-10-28 판 8~12절·2~3절의 문장을 줄인 것 — PRINCIPLE_PLAN_FIELDS와 같은 기준).
 * 숫자는 원문에 적힌 기준값만. `sec`는 /principles 앵커(sec-n).
 */
export const PRINCIPLE_DIGEST_BASIS = '2026-10-28';
export type PrincipleRule = { sec: number; text: string };
const R = {
	noJournal: { sec: 2, text: '매매일지 없이 매수하지 않아요.' },
	afterClose: { sec: 3, text: '정규장 마감 후, 계획서(8절)가 확정된 종목만 지정가로 사요.' },
	gate: {
		sec: 9,
		text: '회차 날짜가 지났고 그날 마감 기준 직전 매수가보다 낮거나 외국인·기관 동시 순매수일 때만 집행해요. 앞당기기·합치기 금지.'
	},
	sell2: {
		sec: 10,
		text: 'T 도달 시 50% 매도(가격 P1). 나머지는 P1×(1+T) 또는 P1×(1−max(T/3, 7%))에서 팔아요.'
	},
	stop: {
		sec: 12,
		text: '가격 손절선 장기 −20%·단기 −8%(제안). −30%면 논지와 상관없이 50% 축소. 손절선은 아래로 옮기지 않아요.'
	},
	thesis: {
		sec: 12,
		text: '논지가 깨지는 신호가 보이면 다음 장 마감 후 50% 매도. 뉴스 하루 하락은 신호가 아니에요.'
	},
	market: { sec: 8, text: '시장관과 같은 방향인지, 반대면 독립 근거를 한 줄로 쓸 수 있는지 봐요.' },
	once: { sec: 5, text: '평일에는 종가 때 한 번만 시세를 봐요.' }
} as const satisfies Record<string, PrincipleRule>;

export function principleRules(kind: JournalType): PrincipleRule[] {
	switch (kind) {
		case 'buy':
			return [R.afterClose, R.gate, R.noJournal];
		case 'sell':
			return [R.sell2, R.thesis, R.stop];
		case 'plan':
			return [R.gate, R.stop, R.market];
		case 'review':
			return [R.stop, R.sell2, R.once];
		default:
			return [R.thesis, R.market, R.stop];
	}
}

/** 구분별 '이렇게 쓰면 좋아요' 한 줄 */
export const KIND_GUIDE: Record<JournalType, string> = {
	buy: '몇 회차인지, 근거 가격(직전 매수가·계획 가격)과 집행 조건을 채웠는지 적어요.',
	sell: '어느 단계 매도인지(T 도달 50%·나머지·손절)와 기준 가격을 적어요.',
	thought: '무엇을 확인했고, 무엇을 기다리는지 적어요.',
	plan: '다음 회차의 가격·날짜·조건과, 계획이 깨지는 신호를 적어요.',
	review: '계획대로 했는지, 어긋났다면 왜인지와 다음에 바꿀 점을 적어요.'
};

/** 구분별 제목·메모 예시(placeholder) */
export const KIND_PLACEHOLDER: Record<JournalType, { title: string; memo: string }> = {
	buy: {
		title: '예: 2회차 분할 매수 (직전 매수가 아래)',
		memo: '예: 계획서 2회차(20%). 직전 매수가보다 낮게 마감해서 집행 조건을 채웠어요.'
	},
	sell: {
		title: '예: 목표 +30% 도달, 50% 매도',
		memo: '예: T 도달로 절반 매도(P1). 나머지는 P1×(1+T) 또는 하락 매도선에서 정리할 계획이에요.'
	},
	thought: {
		title: '예: 실적 발표 전 비중 유지 판단',
		memo: '예: 확인한 것 — 외국인 순매수 3일째. 기다리는 것 — 다음 주 실적 발표와 가이던스.'
	},
	plan: {
		title: '예: 3회차 매수 조건 정리',
		memo: '예: 3회차(40%)는 날짜가 지나고 직전 매수가보다 낮게 마감할 때. 논지가 깨지는 신호는 …'
	},
	review: {
		title: '예: 11월 매매 점검',
		memo: '예: 계획대로 한 것 / 어긋난 것과 이유 / 다음에 바꿀 점.'
	}
};
