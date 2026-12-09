/**
 * B2 대체값 표시(feed 입력의 선택 칸). 칸을 안 보내는 옛 클라이언트도 그대로 통과한다(모두 optional).
 *
 * - 항목별(prices·indicators·corrections): `quality?: 'primary'|'fallback'|'estimated'`, `src?: string`
 *   - primary(기본): 평소 출처의 실제 종가·지표
 *   - fallback: 다른 출처에서 가져온 실제 종가·지표(자산 기록은 그대로 한다)
 *   - estimated: 추정값(전날 값 반복 등). 이 값을 가진 보유 종목이 있으면 그날 자산 기록을 건너뛴다(B1 갈고리)
 * - 피드 전체: `notes?: string[]`(≤5개, 각 ≤120자). 사람이 읽는 사정 메모.
 * - 저장: 가격 행은 extra.feed_quality·feed_src(대체·추정일 때), 감사 행 warnings에 R-FEED-36 요약 1건(JSON).
 *   DB 열·마이그레이션 없음. 현황판은 이 감사 요약을 읽는다(src/lib/status).
 */
import { z } from 'zod';

export const FEED_QUALITIES = ['primary', 'fallback', 'estimated'] as const;
export type FeedQuality = (typeof FEED_QUALITIES)[number];
export type MarkedQuality = Exclude<FeedQuality, 'primary'>;

export const MAX_FEED_NOTES = 5;
export const MAX_FEED_NOTE_CHARS = 120;
/** 요약에 싣는 표시 항목 상한(입력 상한 prices 20 + indicators 10 + corrections 20 안쪽) */
export const MAX_QUALITY_ITEMS = 50;

export const qualityField = z.enum(FEED_QUALITIES).optional();
export const srcField = z
	.string()
	.min(1)
	.max(32)
	.regex(/^[A-Za-z0-9_.:-]+$/, 'src: letters, digits, _ . : - only')
	.optional();
/**
 * 메모에 넣을 수 없는 문자(B2 리뷰 L-1·L-2, R1 Nit-R1-1): 제어 문자 전부(\p{Cc}: NUL·줄바꿈·탭 포함 — NUL은 jsonb 저장을 깨
 * 실제 피드 전체를 실패시킨다), 서식 문자 전부(\p{Cf}: 양방향 제어·폭 0 문자·소프트 하이픈 U+00AD·U+180E·U+2062 등·태그 문자),
 * 줄·문단 구분(\p{Zl} U+2028, \p{Zp} U+2029), 한글 채움 문자(U+115F, U+1160, U+3164, U+FFA0 — 보이지 않는 한글),
 * 이체 선택자(B3 리뷰 L-R1-2): U+FE00–FE0E와 U+E0100–E01EF — 보이지 않게 글 뒤에 붙어 숨은 표시가 된다. 이모지에 쓰는 U+FE0F(VS16)만 허용.
 * (이모지 조합의 ZWJ·태그 깃발은 아래 hasForbiddenNoteChar 예외.) 화면 순서를 뒤섞거나 보이지 않는 글자로 표시를 위조하지 못하게 거부한다. 한 줄짜리 보이는 글자만 남는다.
 * zod 검증이라 dry_run과 실제 실행이 같은 판정이고, 도구 본문이 실행되기 전에 입력 검증 오류(MCP -32602)로 끝난다.
 */
export const NOTE_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0]/u;
/** 이체 선택자 VS1–VS15(U+FE00–FE0E)·VS17–VS256(U+E0100–E01EF). 코드값으로 본다(문자 클래스에 넣으면 lint의 misleading-character-class) */
export function isBannedVariationSelector(c: string): boolean {
	const cp = c.codePointAt(0) ?? 0;
	return (cp >= 0xfe00 && cp <= 0xfe0e) || (cp >= 0xe0100 && cp <= 0xe01ef);
}

/**
 * B3 리뷰 L-3: 이모지 조합은 허용한다. 금지 문자 가운데 두 가지만 이모지에 붙어 있을 때 통과시킨다.
 * - ZWJ(U+200D): 바로 앞(VS16·피부색·키캡 표시는 건너뜀)이 Extended_Pictographic이고, 뒤가 Extended_Pictographic이거나 글 끝일 때
 *   (👨‍👩‍👧 · 🏳️‍🌈 · 🧑‍💻). 단독·글자 사이(a‍b)·이모지 뒤 글자(👍‍b)는 거부.
 * - 태그 문자(U+E0020–E007F): 🏴(U+1F3F4) 바로 뒤의 gbeng·gbsct·gbwls + 취소 태그 U+E007F 세 깃발만(그 밖의 태그는 모두 거부 — 숨은 글 방지).
 * U+FE0F(VS16)는 원래 금지 대상이 아니라(1️⃣처럼 글자 뒤에도 쓰인다) 그대로 둔다. 나머지 금지 문자는 위치와 상관없이 거부.
 */
const PICT = /\p{Extended_Pictographic}/u;
/** VS16 · 키캡 표시 · 피부색(U+1F3FB–1F3FF) — 코드값으로 본다(문자 클래스에 피부색을 넣으면 lint의 misleading-character-class) */
const isEmojiMod = (c: string) => {
	const cp = c.codePointAt(0) ?? 0;
	return cp === 0xfe0f || cp === 0x20e3 || (cp >= 0x1f3fb && cp <= 0x1f3ff);
};
const isTag = (c: string | undefined) => {
	const cp = c?.codePointAt(0) ?? 0;
	return cp >= 0xe0020 && cp <= 0xe007f;
};
function afterEmoji(cps: string[], i: number): boolean {
	let k = i - 1;
	while (k >= 0 && isEmojiMod(cps[k]!)) k--;
	return k >= 0 && PICT.test(cps[k]!);
}

/** 🏴 뒤에 붙는 RGI 지역 깃발 태그 줄기: 잉글랜드·스코틀랜드·웨일스(태그 글자 5개 + U+E007F) */
const TAG_FLAGS = new Set(
	['gbeng', 'gbsct', 'gbwls'].map(
		(t) =>
			Array.from(t, (ch) => String.fromCodePoint(0xe0000 + ch.charCodeAt(0))).join('') + '\u{E007F}'
	)
);

/** 메모에 금지 문자가 (허용된 이모지 조합 밖에서) 있는지 */
export function hasForbiddenNoteChar(s: string): boolean {
	const cps = Array.from(s);
	if (cps.some(isBannedVariationSelector)) return true;
	// B4 리뷰 L-3: U+FE0F(VS16)는 이모지 바로 뒤에 한 번만. 아무 글자 뒤·연속 FE0F는 숨은 비트 통로라 거부
	// B5 리뷰 Nit: 키캡 기본 글자(0-9 # *) 뒤는 키캡 표시(U+20E3)가 바로 이어질 때만(1️⃣). 숫자마다 FE0F를 붙여 숨기지 못하게
	for (let i = 0; i < cps.length; i++) {
		if (cps[i] !== '\uFE0F') continue;
		const prev = i > 0 ? cps[i - 1]! : '';
		if (PICT.test(prev)) continue;
		if (/^[0-9#*]$/.test(prev) && cps[i + 1] === '\u20E3') continue;
		return true;
	}
	if (!NOTE_FORBIDDEN.test(s)) return false;
	for (let i = 0; i < cps.length; i++) {
		const c = cps[i]!;
		if (!NOTE_FORBIDDEN.test(c)) continue;
		if (c === '\u200D') {
			const next = cps[i + 1];
			if (afterEmoji(cps, i) && (next === undefined || PICT.test(next))) continue;
			return true;
		}
		if (isTag(c)) {
			// 태그 줄기는 🏴 바로 뒤의 세 지역 깃발(gbeng·gbsct·gbwls + 취소 태그)만 — 다른 태그로 글을 숨기지 못하게
			if (cps[i - 1] !== '\u{1F3F4}' || !TAG_FLAGS.has(cps.slice(i, i + 6).join(''))) return true;
			i += 5;
			continue;
		}
		return true;
	}
	return false;
}

export const feedNoteText = z
	.string()
	.min(1)
	.max(MAX_FEED_NOTE_CHARS)
	.refine((s) => !hasForbiddenNoteChar(s), {
		message:
			'notes: control, format (bidi, zero-width), line separator and Hangul filler characters are not allowed (single line text only; emoji ZWJ sequences and tag flags are fine)'
	})
	.refine((s) => s.trim().length > 0, { message: 'notes: must not be blank' });
export const feedNotesField = z.array(feedNoteText).max(MAX_FEED_NOTES).optional();

/** 감사 요약 규칙 번호(rule_ids에는 넣지 않는다: RULE_IDS_EXCLUDED) */
export const FEED_QUALITY_RULE = 'R-FEED-36';

export type QualityItem = { k: string; q: MarkedQuality; s?: string };

type PriceLike = { ticker: string; quality?: FeedQuality; src?: string };
type IndLike = { key: string; quality?: FeedQuality; src?: string };

export type QualityInput = {
	prices?: readonly PriceLike[];
	indicators?: readonly IndLike[];
	corrections?: readonly (PriceLike | IndLike)[];
	notes?: readonly string[];
};

function mark(id: string, item: { quality?: FeedQuality; src?: string }): QualityItem | null {
	if (item.quality !== 'fallback' && item.quality !== 'estimated') return null;
	return { k: id, q: item.quality, ...(item.src ? { s: item.src } : {}) };
}

/** 대체·추정으로 표시된 항목. `skipped`는 계획이 건너뛴 칸 이름(prices[i])이라 도착한 값이 아니므로 뺀다. */
export function qualityItems(input: QualityInput, skipped: readonly string[] = []): QualityItem[] {
	const out: QualityItem[] = [];
	const skip = new Set(skipped);
	(input.prices ?? []).forEach((p, i) => {
		if (skip.has(`prices[${i}]`)) return;
		const m = mark(p.ticker, p);
		if (m) out.push(m);
	});
	(input.indicators ?? []).forEach((p, i) => {
		if (skip.has(`indicators[${i}]`)) return;
		const m = mark(p.key, p);
		if (m) out.push(m);
	});
	(input.corrections ?? []).forEach((c, i) => {
		if (skip.has(`corrections[${i}]`)) return;
		const m = mark('ticker' in c ? c.ticker : c.key, c);
		if (m) out.push(m);
	});
	return out.slice(0, MAX_QUALITY_ITEMS);
}

/** 응답에 돌려주는 모양(dry_run·live 공통). */
export function qualityView(input: QualityInput, skipped: readonly string[] = []) {
	return { items: qualityItems(input, skipped), notes: [...(input.notes ?? [])] };
}

/** B1 갈고리: 추정값으로 표시된 가격 종목의 ticker 집합(오늘 feed_date 가격만). */
export function estimatedTickers(input: Pick<QualityInput, 'prices'>): Set<string> {
	const out = new Set<string>();
	for (const p of input.prices ?? []) if (p.quality === 'estimated') out.add(p.ticker);
	return out;
}

/**
 * 환율(usdkrw)을 추정값으로 보냈는지(B2 리뷰 L-4). 달러 보유 종목의 원화 환산에 바로 쓰이므로,
 * 달러 보유가 있으면 그날 자산 기록을 건너뛰는 근거가 된다. 다른 지표(kospi·ust10y 등)는 평가금액에 안 쓰여 무관.
 */
export function estimatedFx(input: Pick<QualityInput, 'indicators' | 'corrections'>): boolean {
	const isFx = (x: PriceLike | IndLike) =>
		'key' in x && x.key === 'usdkrw' && x.quality === 'estimated';
	return (input.indicators ?? []).some(isFx) || (input.corrections ?? []).some(isFx);
}

export type FeedQualityNote = {
	v: 1;
	feed_date: string;
	feed_id: string;
	prices: number;
	inds: number;
	fb: QualityItem[];
	notes: string[];
	/** B4: 이 피드(feed_date)에서 나간 오늘 알림 수(관심가 근접·도달·목표가). 없으면 0으로 읽는다 */
	al?: number;
};

/** 감사 warnings에 남길 R-FEED-36 요약(JSON 문자열). 현황판이 `parseQualityNote`로 읽는다. */
export function buildQualityNote(
	input: QualityInput & {
		feed_date: string;
		feed_id: string;
	},
	skipped: readonly string[] = [],
	alertsToday?: number
): { rule: string; field: string; message: string } {
	const skip = new Set(skipped);
	const accepted = (arr: readonly unknown[] | undefined, prefix: string) =>
		(arr ?? []).filter((_, i) => !skip.has(`${prefix}[${i}]`)).length;
	const note: FeedQualityNote = {
		v: 1,
		feed_date: input.feed_date,
		feed_id: input.feed_id,
		prices: accepted(input.prices, 'prices'),
		inds: accepted(input.indicators, 'indicators'),
		fb: qualityItems(input, skipped),
		notes: [...(input.notes ?? [])],
		...(alertsToday !== undefined ? { al: alertsToday } : {})
	};
	return { rule: FEED_QUALITY_RULE, field: 'quality', message: JSON.stringify(note) };
}
