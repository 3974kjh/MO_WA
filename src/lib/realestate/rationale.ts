/**
 * 관심 단지 점수 근거(re-rationale R1, 순수 함수). house-signal 이 upsert_re_complexes 로 올린 scores(9항목)·rationale(v1 JSON)을
 * 단지 시트에 그릴 모델로 바꾼다. 쓰기 검증(zod)은 서버 전용 파일(server/mcp/tools/rationaleSchema.ts)이 하고,
 * 여기 parseRationale 은 읽을 때 DB 값을 믿지 않고 다시 거르는 방어용이다(모양이 틀리면 null → '근거 없음').
 * 이 파일은 화면 번들에 zod 를 끌어오지 않는다.
 */
export const SCORE_KEYS = [
	'transit',
	'job',
	'infra',
	'school',
	'dev',
	'complex',
	'price',
	'opinion',
	'liq'
] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];

export const SCORE_LABEL: Readonly<Record<ScoreKey, string>> = {
	transit: '교통·역세권',
	job: '일자리 접근성',
	infra: '생활인프라·환경',
	school: '학군·교육',
	dev: '개발·정비 호재',
	complex: '단지 상품성',
	price: '가격 메리트·추세',
	opinion: '입주민 여론',
	liq: '거래 유동성'
};

/** rationale JSON.stringify(UTF-8) 상한 */
export const RATIONALE_MAX_BYTES = 20_000;
export const RATIONALE_SLUG = 'score-rationale';
export const RATIONALE_KINDS = ['data', 'judged', 'mixed'] as const;
export type RationaleKind = (typeof RATIONALE_KINDS)[number];
export const RATIONALE_LIMITS = {
	value: 160,
	method: 300,
	text: 400,
	linkLabel: 60,
	linkUrl: 500,
	links: 5,
	flow: 6,
	flowText: 160,
	notes: 3,
	noteText: 200,
	anchor: 80
} as const;

export interface RationaleLink {
	label: string;
	url: string;
}
export interface RationaleItem {
	key: ScoreKey;
	score: number;
	weight: number;
	kind: RationaleKind;
	value: string | null;
	method: string | null;
	text: string | null;
	links: RationaleLink[];
	delta: number | null;
}
export interface Rationale {
	v: 1;
	asOf: string;
	items: RationaleItem[];
	totalScore: number | null;
	totalDelta: number | null;
	flow: string[];
	notes: string[];
	report: { date: string; slug: string; anchor: string | null } | null;
	prevAsOf: string | null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number): number | null =>
	typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
const day = (v: unknown): string | null => {
	if (typeof v !== 'string' || !DAY_RE.test(v)) return null;
	const t = Date.parse(v + 'T00:00:00Z');
	return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
};
const str = (v: unknown, max: number): string | null => {
	if (typeof v !== 'string') return null;
	const s = v.trim();
	return s && s.length <= max ? s : null;
};
const strList = (v: unknown, maxN: number, maxLen: number): string[] =>
	Array.isArray(v)
		? v
				.map((x) => str(x, maxLen))
				.filter((x): x is string => x !== null)
				.slice(0, maxN)
		: [];
const httpsUrl = (v: unknown): string | null => {
	const s = str(v, RATIONALE_LIMITS.linkUrl);
	if (!s || !/^https:\/\//i.test(s)) return null;
	try {
		return new URL(s).protocol === 'https:' ? s : null;
	} catch {
		return null;
	}
};

/** DB 의 rationale 값을 화면용으로 거른다. v≠1·9항목이 아님·점수 범위 밖이면 null(통째로 버림 — 일부만 믿지 않는다). */
export function parseRationale(raw: unknown): Rationale | null {
	if (!isObj(raw) || raw.v !== 1) return null;
	const asOf = day(raw.as_of);
	if (!asOf || !Array.isArray(raw.items) || raw.items.length !== SCORE_KEYS.length) return null;
	const byKey = new Map<ScoreKey, RationaleItem>();
	for (const it of raw.items) {
		if (!isObj(it)) return null;
		const key = SCORE_KEYS.find((k) => k === it.key);
		const score = num(it.score, 0, 100);
		const weight = num(it.weight, 0, 100);
		const kind = RATIONALE_KINDS.find((k) => k === it.kind);
		if (!key || byKey.has(key) || score === null || weight === null || !kind) return null;
		const links: RationaleLink[] = [];
		const seenUrl = new Set<string>();
		for (const l of Array.isArray(it.links) ? it.links.slice(0, RATIONALE_LIMITS.links) : []) {
			if (!isObj(l)) continue;
			const label = str(l.label, RATIONALE_LIMITS.linkLabel);
			const url = httpsUrl(l.url);
			// 같은 URL 이 두 번 오면 첫 번째만(옛 자료·직접 쓴 값 방어 — 쓰기 검증은 거절한다)
			if (label && url && !seenUrl.has(new URL(url).href)) {
				seenUrl.add(new URL(url).href);
				links.push({ label, url });
			}
		}
		byKey.set(key, {
			key,
			score,
			weight,
			kind,
			value: str(it.value, RATIONALE_LIMITS.value),
			method: str(it.method, RATIONALE_LIMITS.method),
			text: str(it.text, RATIONALE_LIMITS.text),
			links,
			delta: num(it.delta, -100, 100)
		});
	}
	if (byKey.size !== SCORE_KEYS.length) return null;
	const total = isObj(raw.total) ? raw.total : {};
	const rep = isObj(raw.report) ? raw.report : null;
	const repDate = rep ? day(rep.date) : null;
	return {
		v: 1,
		asOf,
		items: SCORE_KEYS.map((k) => byKey.get(k)!),
		totalScore: num(total.score, 0, 100),
		totalDelta: num(total.delta, -100, 100),
		flow: strList(raw.flow, RATIONALE_LIMITS.flow, RATIONALE_LIMITS.flowText),
		notes: strList(raw.notes, RATIONALE_LIMITS.notes, RATIONALE_LIMITS.noteText),
		report:
			rep && repDate && rep.slug === RATIONALE_SLUG
				? { date: repDate, slug: RATIONALE_SLUG, anchor: str(rep.anchor, RATIONALE_LIMITS.anchor) }
				: null,
		prevAsOf: day(raw.prev_as_of)
	};
}

/** scores 칸(9키 모두 0–100 숫자일 때만) */
export function parseScores(raw: unknown): Record<ScoreKey, number> | null {
	if (!isObj(raw)) return null;
	const out = {} as Record<ScoreKey, number>;
	for (const k of SCORE_KEYS) {
		const v = num(raw[k], 0, 100);
		if (v === null) return null;
		out[k] = v;
	}
	return out;
}

/** 화면이 받는 모델(GET /realestate/complex/{id}/rationale 응답) */
export interface RationaleViewItem {
	key: ScoreKey;
	label: string;
	score: number;
	/** 근거(rationale)가 없고 항목 점수만 있으면 null */
	weight: number | null;
	kind: RationaleKind | null;
	value: string | null;
	method: string | null;
	text: string | null;
	links: RationaleLink[];
	delta: number | null;
}
export interface RationaleView {
	id: string;
	/** rationale 칸이 아직 없음(마이그레이션 전) */
	pending: boolean;
	/** 근거(rationale)가 있는가. false 면 items 는 scores 만으로 만든 것이거나 비어 있다 */
	hasRationale: boolean;
	asOf: string | null;
	total: { score: number | null; delta: number | null; prevAsOf: string | null };
	items: RationaleViewItem[];
	flow: string[];
	notes: string[];
	/** 리포트가 실제로 있을 때만(서버가 확인) */
	report: { date: string; slug: string; anchor: string | null } | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface RationaleViewInput {
	id: string;
	pending: boolean;
	totalScore: unknown;
	scores: unknown;
	rationale: unknown;
	/** 점수가 있는 스냅샷, 최근 날짜 먼저 */
	snaps: readonly { as_of: string; score: unknown }[];
	reportExists: boolean;
}

export function buildRationaleView(i: RationaleViewInput): RationaleView {
	const r = parseRationale(i.rationale);
	const sc = parseScores(i.scores);
	const snapScores = i.snaps
		.map((s) => ({
			as_of: s.as_of,
			score: typeof s.score === 'string' ? Number(s.score) : s.score
		}))
		.filter(
			(s): s is { as_of: string; score: number } =>
				typeof s.score === 'number' && Number.isFinite(s.score)
		);
	const rowTotal =
		typeof i.totalScore === 'string' && i.totalScore.trim() !== ''
			? Number(i.totalScore)
			: i.totalScore;
	const totalScore =
		typeof rowTotal === 'number' && Number.isFinite(rowTotal) ? rowTotal : (r?.totalScore ?? null);
	let delta: number | null;
	let prevAsOf: string | null;
	if (snapScores.length >= 2) {
		delta = round1(snapScores[0]!.score - snapScores[1]!.score);
		prevAsOf = snapScores[1]!.as_of;
	} else {
		delta = r?.totalDelta ?? null;
		prevAsOf = r?.prevAsOf ?? null;
	}
	let items: RationaleViewItem[] = [];
	if (r) {
		items = r.items.map((it) => ({ ...it, label: SCORE_LABEL[it.key] }));
	} else if (sc) {
		items = SCORE_KEYS.map((k) => ({
			key: k,
			label: SCORE_LABEL[k],
			score: sc[k],
			weight: null,
			kind: null,
			value: null,
			method: null,
			text: null,
			links: [],
			delta: null
		}));
	}
	return {
		id: i.id,
		pending: i.pending,
		hasRationale: r !== null,
		asOf: r?.asOf ?? null,
		total: { score: totalScore, delta, prevAsOf },
		items,
		flow: r?.flow ?? [],
		notes: r?.notes ?? [],
		report: r?.report && i.reportExists ? r.report : null
	};
}
