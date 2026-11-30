/**
 * IP-1 `/principles` 화면 데이터 조립(서버 전용, DB 접근 없음 — 판 목록과 본문 읽기 함수를 받는다).
 * 운영 load와 dev 시안(/dev/principles, 픽스처)이 같은 함수를 써서 화면이 어긋나지 않게 한다.
 */
import type { RenderedReport } from '$lib/markdown/types';
import {
	PROFILE_APPENDIX_ON_CURRENT,
	PROFILE_SECTION_TITLE,
	SPLIT_B_PRE_KEY,
	changedSectionKeys,
	charCount,
	memoInfo,
	splitMdSections,
	stripEmoji
} from '$lib/principles/doc';
import type {
	PrincipleDocView,
	PrincipleSectionView,
	PrincipleVersionItem,
	PrinciplesPageData
} from '$lib/principles/types';
import { pickPrincipleVersion, type PrincipleVersionMeta } from '$lib/principles/versions';
import { bHeadOfVersion } from './mdParts';
import { profileAppendix, shapePrinciplesDoc } from './shape';

/** 픽스처·테스트 편의용(목록 메타 + 원문). 운영은 메타 목록 + readBodies로 필요한 판만 읽는다 */
export type PrincipleRowWithBody = PrincipleVersionMeta & { body_md: string | null };
/** 부록 출처를 찾을 때 원문을 읽어 볼 지난 판 수(최신부터) */
export const APPENDIX_SEARCH_LIMIT = 5;
/** 현행으로 303 보내야 할 때(형식 밖·없는 ?v=) */
export const REDIRECT_TO_CURRENT = Symbol('redirect-to-current');

export const EMPTY_PRINCIPLES: PrinciplesPageData = {
	state: 'empty',
	error: null,
	isCurrent: true,
	current: null,
	selected: null,
	history: [],
	doc: null,
	appendix: null,
	changedFromPrev: []
};

/**
 * 두 판의 바뀐 절 키. B 머리말 판정은 렌더러와 같은 토큰으로(F3-4 Nit-2) — 판 id별로 기억해 같은 판은 다시 파싱하지 않는다
 * (tip4 리뷰 L-4). 판마다 원문은 그대로이므로 원문 → 판 id로 되찾는다.
 */
function safeChanged(a: { id: string; md: string }, b: { id: string; md: string }): string[] {
	try {
		return changedSectionKeys(a.md, b.md, (m) =>
			m === a.md ? bHeadOfVersion(a.id, m) : bHeadOfVersion(b.id, m)
		);
	} catch {
		return []; // '바뀜' 계산 실패 → 칩 없이 조용히(§27-7)
	}
}

/**
 * 절 나누기 결과 메모(후속 4 L-4 · 리뷰 Info-2: shapePrinciplesDoc 49KB ~15ms). 렌더 결과는 판마다 그대로이므로
 * 판 id + 렌더 결과 서명(길이 + FNV-1a 32, 분리·대체 여부 포함) + changed 키 목록이 같으면 다시 파싱하지 않는다.
 * 서명이 렌더 결과 전체를 덮어 같은 id에 다른 렌더(렌더러 버전 교체·평문 대체 → 캐시)가 오면 다시 계산한다.
 * 이 요청이 이미 읽은 렌더 결과와 같아야 맞으므로 다른 사용자의 판을 꺼낼 수 없다(키에 내용 서명). 최근 SHAPE_MEMO_MAX개만.
 * 돌려줄 때는 사본(이 뒤에서 doc.memo.date 등을 채우므로 메모 안 값은 바꾸지 않게 — 절의 body 조각까지, 후속 4 리뷰 Nit-1).
 * 렌더 결과가 SHAPE_MEMO_MAX_BYTES(추정, UTF-16 2바이트/글자)보다 크면 기억하지 않는다 — 격리당 최악 메모리를
 * 8 × 상한 정도로 묶는다(리뷰 Info: 항목당 ~1.87MB → 15–30MB).
 */
export const SHAPE_MEMO_MAX = 8;
export const SHAPE_MEMO_MAX_BYTES = 512 * 1024;
const tooBigToMemo = (r: RenderedReport) => (r.a.length + r.b.length) * 2 > SHAPE_MEMO_MAX_BYTES;
const shapeMemo = new Map<string, PrincipleDocView>();
const appendixMemo = new Map<string, ReturnType<typeof profileAppendix>>();
function renderSig(r: RenderedReport): string {
	let h = 0x811c9dc5;
	const s = `${r.fallback ?? ''}|${r.truncated ? 1 : 0}|${r.hasSplit ? 1 : 0}|${r.a}\u0000${r.b}`;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	return `${s.length}:${(h >>> 0).toString(36)}`;
}
function remember<V>(memo: Map<string, V>, key: string, make: () => V, skip = false): V {
	if (skip) return make();
	if (memo.has(key)) {
		const v = memo.get(key) as V;
		memo.delete(key); // 최근 사용으로 올림
		memo.set(key, v);
		return v;
	}
	const v = make();
	memo.set(key, v);
	while (memo.size > SHAPE_MEMO_MAX) memo.delete(memo.keys().next().value!);
	return v;
}
const copySection = (x: PrincipleSectionView): PrincipleSectionView => ({
	...x,
	body: { ...x.body }
});
function shapeOfVersion(
	id: string,
	r: RenderedReport,
	changed: readonly string[]
): PrincipleDocView {
	const key = `${id}\u0000${renderSig(r)}\u0000${[...changed].sort().join('\u0001')}`;
	const d = remember(shapeMemo, key, () => shapePrinciplesDoc(r, { changed }), tooBigToMemo(r));
	return { ...d, memo: d.memo ? { ...d.memo } : null, sections: d.sections.map(copySection) };
}
function appendixOfVersion(id: string, r: RenderedReport): ReturnType<typeof profileAppendix> {
	const a = remember(
		appendixMemo,
		`${id}\u0000${renderSig(r)}`,
		() => profileAppendix(r),
		tooBigToMemo(r)
	);
	return a ? { plain: a.plain, section: copySection(a.section) } : null;
}
/** 시험용 */
export const shapeMemoSize = () => shapeMemo.size + appendixMemo.size;
export const clearShapeMemo = () => {
	shapeMemo.clear();
	appendixMemo.clear();
};

const hasProfile = (md: string) =>
	splitMdSections(md).sections.some((s) => stripEmoji(s.title).trim() === PROFILE_SECTION_TITLE);

export async function buildPrinciplesView(
	rows: readonly PrincipleVersionMeta[],
	v: string | null,
	readBody: (row: PrincipleVersionMeta) => Promise<RenderedReport | null>,
	readBodies: (ids: string[]) => Promise<Map<string, string>>,
	opts: { appendixOnCurrent?: boolean } = {}
): Promise<PrinciplesPageData | typeof REDIRECT_TO_CURRENT> {
	const pick = pickPrincipleVersion<PrincipleVersionMeta>(rows, v);
	if (pick.kind === 'not_found') return REDIRECT_TO_CURRENT;
	if (pick.kind === 'empty') return v !== null ? REDIRECT_TO_CURRENT : EMPTY_PRINCIPLES;
	const { current, selected, isCurrent, history } = pick;
	const appendixOn = opts.appendixOnCurrent ?? PROFILE_APPENDIX_ON_CURRENT;
	// review Info-1: 원문은 필요한 판만 한 번에(현행·선택·직전 + 부록 출처 후보). 실패하면 계산값 없이 진행
	const prev = history[1];
	const appendixCandidates =
		isCurrent && appendixOn ? history.slice(1, 1 + APPENDIX_SEARCH_LIMIT) : [];
	const wanted = [current, selected, ...(isCurrent && prev ? [prev] : []), ...appendixCandidates];
	let bodies = new Map<string, string>();
	try {
		bodies = await readBodies([...new Set(wanted.map((r) => r.id))]);
	} catch {
		bodies = new Map();
	}
	const md = (r: PrincipleVersionMeta) => bodies.get(r.id) ?? '';
	const has = (r: PrincipleVersionMeta) => bodies.has(r.id);
	const item = (r: PrincipleVersionMeta): PrincipleVersionItem => ({
		report_date: r.report_date,
		version: r.version,
		title: r.title,
		summary: r.summary?.trim() || null,
		chars: has(r) ? charCount(md(r)) : null,
		isCurrent: r.id === current.id
	});

	const vm = (r: PrincipleVersionMeta) => ({ id: r.id, md: md(r) });
	let changed =
		isCurrent || !has(selected) || !has(current) ? [] : safeChanged(vm(selected), vm(current));
	let changedFromPrev =
		isCurrent && prev && has(current) && has(prev) ? safeChanged(vm(current), vm(prev)) : [];

	const rendered = await readBody(selected);
	// 렌더러가 원문을 그리지 못하면(크기 초과·오류 폴백) 화면에 B 머리말 절이 없으므로 그 키는 넣지 않는다(리뷰 Info-2)
	if (!rendered || rendered.fallback) {
		changed = changed.filter((k) => k !== SPLIT_B_PRE_KEY);
		changedFromPrev = changedFromPrev.filter((k) => k !== SPLIT_B_PRE_KEY);
	}
	const doc = rendered ? shapeOfVersion(selected.id, rendered, changed) : null;
	if (doc?.memo) {
		const info = memoInfo(md(selected));
		doc.memo.date = info?.date ?? null;
		doc.memo.lines = info?.lines ?? 0;
	}

	let appendix: PrinciplesPageData['appendix'] = null;
	if (isCurrent && appendixOn && doc && !doc.sections.some((s) => s.kind === 'appendix')) {
		const src = appendixCandidates.find((h) => has(h) && hasProfile(md(h)));
		if (src) {
			const r = await readBody(src);
			const a = r ? appendixOfVersion(src.id, r) : null;
			if (a) appendix = { fromDate: src.report_date, section: a.section, plain: a.plain };
		}
	}

	return {
		state: 'ok',
		error: null,
		isCurrent,
		current: item(current),
		selected: item(selected),
		history: history.map(item),
		doc,
		appendix,
		changedFromPrev
	};
}
