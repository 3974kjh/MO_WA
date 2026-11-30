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
import type { PrincipleVersionItem, PrinciplesPageData } from '$lib/principles/types';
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
	const doc = rendered ? shapePrinciplesDoc(rendered, { changed }) : null;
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
			const a = r ? profileAppendix(r) : null;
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
