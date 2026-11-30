/**
 * IP-1 `/principles` 화면 데이터 조립(서버 전용, DB 접근 없음 — 판 목록과 본문 읽기 함수를 받는다).
 * 운영 load와 dev 시안(/dev/principles, 픽스처)이 같은 함수를 써서 화면이 어긋나지 않게 한다.
 */
import type { RenderedReport } from '$lib/markdown/types';
import {
	PROFILE_APPENDIX_ON_CURRENT,
	PROFILE_SECTION_TITLE,
	changedSectionKeys,
	charCount,
	memoInfo,
	splitMdSections,
	stripEmoji
} from '$lib/principles/doc';
import type { PrincipleVersionItem, PrinciplesPageData } from '$lib/principles/types';
import { pickPrincipleVersion, type PrincipleVersionMeta } from '$lib/principles/versions';
import { profileAppendix, shapePrinciplesDoc } from './shape';

export type PrincipleRowWithBody = PrincipleVersionMeta & { body_md: string | null };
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

function safeChanged(a: string, b: string): string[] {
	try {
		return changedSectionKeys(a, b);
	} catch {
		return []; // '바뀜' 계산 실패 → 칩 없이 조용히(§27-7)
	}
}

const hasProfile = (md: string) =>
	splitMdSections(md).sections.some((s) => stripEmoji(s.title).trim() === PROFILE_SECTION_TITLE);

export async function buildPrinciplesView(
	rows: readonly PrincipleRowWithBody[],
	v: string | null,
	readBody: (row: PrincipleRowWithBody) => Promise<RenderedReport | null>,
	opts: { appendixOnCurrent?: boolean } = {}
): Promise<PrinciplesPageData | typeof REDIRECT_TO_CURRENT> {
	const pick = pickPrincipleVersion<PrincipleRowWithBody>(rows, v);
	if (pick.kind === 'not_found') return REDIRECT_TO_CURRENT;
	if (pick.kind === 'empty') return v !== null ? REDIRECT_TO_CURRENT : EMPTY_PRINCIPLES;
	const { current, selected, isCurrent, history } = pick;
	const md = (r: PrincipleRowWithBody) => r.body_md ?? '';
	const item = (r: PrincipleRowWithBody): PrincipleVersionItem => ({
		report_date: r.report_date,
		version: r.version,
		title: r.title,
		summary: r.summary?.trim() || null,
		chars: charCount(md(r)),
		isCurrent: r.id === current.id
	});

	const changed = isCurrent ? [] : safeChanged(md(selected), md(current));
	const prev = history[1];
	const changedFromPrev = isCurrent && prev ? safeChanged(md(current), md(prev)) : [];

	const rendered = await readBody(selected);
	const doc = rendered ? shapePrinciplesDoc(rendered, { changed }) : null;
	if (doc?.memo) {
		const info = memoInfo(md(selected));
		doc.memo.date = info?.date ?? null;
		doc.memo.lines = info?.lines ?? 0;
	}

	let appendix: PrinciplesPageData['appendix'] = null;
	const appendixOn = opts.appendixOnCurrent ?? PROFILE_APPENDIX_ON_CURRENT;
	if (isCurrent && appendixOn && doc && !doc.sections.some((s) => s.kind === 'appendix')) {
		const src = history.find((h) => h.id !== current.id && hasProfile(md(h)));
		if (src) {
			const r = await readBody(src);
			const d = r ? shapePrinciplesDoc(r) : null;
			const section = d ? profileAppendix(d) : null;
			if (d && section) appendix = { fromDate: src.report_date, section, plain: d.plain };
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
