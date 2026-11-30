import { redirect } from '@sveltejs/kit';
import { GLOSSARY } from '$lib/content/glossary';
import { fixturePrincipleRows } from '$lib/fixtures/principles';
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
 */
export const load: PageServerLoad = async ({ parent, url }) => {
	await parent();
	const state = url.searchParams.get('state');
	if (state === 'error')
		return { ...EMPTY_PRINCIPLES, state: 'error' as const, error: '불러오지 못했어요' };
	if (state === 'empty') return EMPTY_PRINCIPLES;
	const plain = url.searchParams.get('plain') === '1';
	const view = await buildPrinciplesView(
		fixturePrincipleRows(),
		url.searchParams.get('v'),
		async (row) =>
			plain
				? renderPlainText(row.body_md ?? '')
				: renderReport(row.body_md ?? '', { glossary: GLOSSARY }),
		{ appendixOnCurrent: url.searchParams.get('appendix') !== '0' }
	);
	if (view === REDIRECT_TO_CURRENT) redirect(303, '/dev/principles');
	return view;
};
