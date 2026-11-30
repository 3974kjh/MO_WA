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
	const card = () => document.querySelector<HTMLElement>('[data-testid="change-card"]');
	const auto = () => document.querySelector('[data-testid="change-auto"]')?.textContent?.trim();
	const links = () =>
		[...(card()?.querySelectorAll('.c-a a') ?? [])].map((a) => [
			a.textContent?.replace(/\s+/g, ' ').trim(),
			a.getAttribute('href')
		]);
	it('Info-2: summary null + 바뀐 절 1개 → 카드에 자동 한 줄, 링크 줄 그대로', () => {
		render(PrinciplesPage, { props: { data: data() } });
		expect(card()?.querySelector('.c-l')?.textContent).toBe('이번 판에서 바뀐 것');
		expect(auto()).toBe('바뀐 절: 8절 절 8');
		expect(links()).toEqual([
			['8절로 이동', '#sec-8'],
			['개정 이력 2개', '#history']
		]);
		expect(document.querySelector('#sec-8')).not.toBeNull();
	});
	it('Info-2: 바뀐 절 3개 → 모두 · 로, 링크는 첫 절만', () => {
		render(PrinciplesPage, { props: { data: data({ changedFromPrev: ['2', '8', '12'] }) } });
		expect(auto()).toBe('바뀐 절: 2절 절 2·8절 절 8·12절 절 12');
		expect(links().map((l) => l[1])).toEqual(['#sec-2', '#history']);
	});
	it('Info-2: 바뀐 절 4개 이상 → 앞 3개 + 외 n개', () => {
		render(PrinciplesPage, {
			props: { data: data({ changedFromPrev: ['1', '3', '5', '7', '9'] }) }
		});
		expect(auto()).toBe('바뀐 절: 1절 절 1·3절 절 3·5절 절 5 외 2개');
		expect(links().map((l) => l[1])).toEqual(['#sec-1', '#history']);
	});
	it('Info-2: summary도 바뀐 절도 없으면 카드 숨김', () => {
		render(PrinciplesPage, { props: { data: data({ changedFromPrev: [] }) } });
		expect(document.body.textContent).not.toContain('이번 판에서 바뀐 것');
		expect(card()).toBeNull();
		expect(document.querySelector('#sec-8')).not.toBeNull();
		expect(document.querySelector('#history')).not.toBeNull();
	});
	it('Info-2: 지난 판 보기에서는 카드 없음', () => {
		const old = item('2026-10-12', false);
		render(PrinciplesPage, { props: { data: data({ isCurrent: false, selected: old }) } });
		expect(card()).toBeNull();
	});
	it('summary가 있으면 기존 표현(자동 줄 없음)', () => {
		const withSummary = item('2026-10-28', true, '요약 문장');
		render(PrinciplesPage, {
			props: {
				data: data({
					current: withSummary,
					selected: withSummary,
					history: [withSummary, item('2026-10-12', false)]
				})
			}
		});
		expect(card()?.textContent).toContain('요약 문장');
		expect(auto()).toBeUndefined();
	});
	it('Nit-1: 평문 대체가 잘렸으면 "일부만 표시됨" 안내, 안 잘렸으면 없음', () => {
		const base = data();
		render(PrinciplesPage, {
			props: { data: data({ doc: { ...base.doc!, plain: true, truncated: true } }) }
		});
		expect(document.querySelector('[data-testid="trunc-note"]')?.textContent).toContain(
			'일부만 표시됨'
		);
		document.body.replaceChildren();
		render(PrinciplesPage, {
			props: { data: data({ doc: { ...base.doc!, plain: true, truncated: false } }) }
		});
		expect(document.querySelector('[data-testid="trunc-note"]')).toBeNull();
	});
	it('글자 수를 못 읽은 판(chars null)은 글자 수·읽는 시간을 숨김', () => {
		const cur = { ...item('2026-10-28', true), chars: null };
		const old = { ...item('2026-10-12', false), chars: null };
		render(PrinciplesPage, {
			props: { data: data({ current: cur, selected: cur, history: [cur, old] }) }
		});
		expect(document.body.textContent).not.toMatch(/본문 약 \d+분/);
		expect(document.querySelectorAll('.h-meta').length).toBe(0);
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
