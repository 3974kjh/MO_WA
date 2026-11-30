/**
 * IP-1 /principles 화면(가짜 데이터). 렌더 결과만 본다 — DB·네트워크 없음.
 */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => ({ page: { url: new URL('http://x/principles'), state: {} } }));
vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(), replaceState: vi.fn() }));

import PrinciplesPage from './PrinciplesPage.svelte';
import type { PrinciplesPageData, PrincipleSectionView } from '$lib/principles/types';

const chunk = (t: string) => ({
	a: `<p>${t}</p>` as never,
	b: '' as never,
	hasSplit: false as const
});
const sec = (n: number, changed = false): PrincipleSectionView => ({
	id: `sec-${n}`,
	kind: 'sec',
	n,
	title: `절 ${n}`,
	short: `절 ${n}`,
	body: chunk(`본문 ${n}`),
	changed
});
const item = (d: string, isCurrent: boolean, summary: string | null = null) => ({
	report_date: d,
	version: 1,
	title: '나의 매매 원칙',
	summary,
	chars: 4000,
	isCurrent
});
function data(over: Partial<PrinciplesPageData> = {}): PrinciplesPageData {
	const cur = item('2026-10-28', true);
	return {
		state: 'ok',
		error: null,
		isCurrent: true,
		current: cur,
		selected: cur,
		history: [cur, item('2026-10-12', false)],
		doc: {
			memo: null,
			sections: Array.from({ length: 12 }, (_, i) => sec(i + 1)),
			plain: false,
			truncated: false
		},
		appendix: {
			fromDate: '2026-10-12',
			plain: false,
			section: {
				...sec(0),
				id: 'appendix-profile',
				kind: 'appendix',
				n: null,
				title: '투자 성향 분석',
				short: '투자 성향 분석'
			}
		},
		changedFromPrev: ['8'],
		...over
	};
}

afterEach(() => document.body.replaceChildren());

describe('IP-1 PrinciplesPage', () => {
	it('summary가 없으면(운영 두 판 모두 null) "이번 판에서 바뀐 것" 카드를 숨긴다', () => {
		render(PrinciplesPage, { props: { data: data() } });
		expect(document.body.textContent).not.toContain('이번 판에서 바뀐 것');
		expect(document.querySelector('.change')).toBeNull();
		// 나머지 머리·본문은 그대로
		expect(document.querySelector('#sec-8')).not.toBeNull();
		expect(document.querySelector('#history')).not.toBeNull();
	});
	it('summary가 공백뿐이어도 숨김(load가 null로 정리), 값이 있으면 보임', () => {
		const withSummary = item('2026-10-28', true, '8절에 **시장관 일치 점검** 추가');
		render(PrinciplesPage, {
			props: {
				data: data({
					current: withSummary,
					selected: withSummary,
					history: [withSummary, item('2026-10-12', false)]
				})
			}
		});
		expect(document.querySelector('.change')?.textContent).toContain('이번 판에서 바뀐 것');
		expect(document.querySelector('.change strong')?.textContent).toBe('시장관 일치 점검');
	});
	it('목차 막대 n/N의 분모 = 시트에 실제로 보이는 목차 항목 수(개정 이력 포함)', async () => {
		render(PrinciplesPage, { props: { data: data() } });
		const bar = document.querySelector<HTMLButtonElement>('.jumpbar')!;
		const total = Number(bar.querySelector('.jb-n')!.textContent!.split('/')[1]);
		bar.click();
		await new Promise((r) => setTimeout(r, 300));
		const sheetLinks = [...document.querySelectorAll('.toc.in-sheet a')];
		expect(sheetLinks.length).toBe(total);
		expect(total).toBe(15);
		expect(sheetLinks.at(-1)?.textContent).toContain('개정 이력');
		// 오른쪽 목차 카드도 같은 목록
		expect(document.querySelectorAll('.pr-toc .toc a').length).toBe(total);
	});
});
