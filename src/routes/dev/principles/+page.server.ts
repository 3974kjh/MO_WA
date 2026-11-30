import { redirect } from '@sveltejs/kit';
import { GLOSSARY } from '$lib/content/glossary';
import { fixturePrincipleRows, withRichBlock } from '$lib/fixtures/principles';
import { renderPlainText } from '$lib/server/markdown/plainText';
import { renderReport } from '$lib/server/markdown/render';
import {
	EMPTY_PRINCIPLES,
	REDIRECT_TO_CURRENT,
	buildPrinciplesView
} from '$lib/server/principles/view';
import type { PageServerLoad } from './$types';

/**
 * /dev/principles — IP-1 투자 원칙 화면 시안 확인(로컬 개발 전용, dev 레이아웃이 운영에서 404). 가짜 픽스처만, DB 0.
 * ?v=2026-10-12 지난 판 · ?state=error|empty · ?plain=1 렌더 캐시 없음(평문 대체) · ?appendix=0 부록 끔(Q-P1)
 * · ?summary=0 summary 비움(운영 두 판과 같은 상태, Info-2 자동 줄)
 * · ?rich=1 현행 2절에 리치 블록(표·kpi·tranche·flow·배지·체크리스트, review M-2)
 */
export const load: PageServerLoad = async ({ parent, url }) => {
	await parent();
	const state = url.searchParams.get('state');
	if (state === 'error')
		return { ...EMPTY_PRINCIPLES, state: 'error' as const, error: '불러오지 못했어요' };
	if (state === 'empty') return EMPTY_PRINCIPLES;
	const plain = url.searchParams.get('plain') === '1';
	const noSummary = url.searchParams.get('summary') === '0';
	const rich = url.searchParams.get('rich') === '1';
	const rows = fixturePrincipleRows().map((r, i) => ({
		...r,
		summary: noSummary ? null : r.summary,
		body_md: rich && i === 0 ? withRichBlock(r.body_md ?? '') : r.body_md
	}));
	const bodyOf = new Map(rows.map((r) => [r.id, r.body_md ?? '']));
	const view = await buildPrinciplesView(
		rows,
		url.searchParams.get('v'),
		async (row) =>
			plain
				? renderPlainText(bodyOf.get(row.id) ?? '')
				: renderReport(bodyOf.get(row.id) ?? '', { glossary: GLOSSARY }),
		async (ids) => new Map(ids.flatMap((id) => (bodyOf.has(id) ? [[id, bodyOf.get(id)!]] : []))),
		{ appendixOnCurrent: url.searchParams.get('appendix') !== '0' }
	);
	if (view === REDIRECT_TO_CURRENT) redirect(303, '/dev/principles');
	return view;
};
