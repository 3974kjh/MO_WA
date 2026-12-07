/**
 * /realestate/briefs/[date]/[slug] 화면(client): 메타·요약 · 요약/상세 전환 · 본문(상세만, 목차는 떠 있는 ReportToc) · 출처 · 목록으로 링크.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { SanitizedHtml } from '$lib/markdown/types';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	pushState: vi.fn(),
	replaceState: vi.fn()
}));
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/realestate/briefs/2026-12-01/daily'), state: {} }
}));

const html = (s: string) => s as SanitizedHtml;
const BRIEFING = {
	id: 'r1',
	slug: 'daily',
	title: '2026-12-01 수도권 부동산·청약 브리핑',
	headline: '새 청약 공고 없음',
	summary: '첫째 줄\n둘째 줄',
	report_date: '2026-12-01',
	tags: ['부동산', '부동산', '청약'],
	version: 2,
	generated_at: '2026-12-01T08:42:00+09:00',
	updated_at: '2026-12-01T08:42:00+09:00',
	sources: [{ label: '아주경제', publisher: '아주경제', accessed_at: '2026-12-01T00:00:00Z' }]
};
const base = {
	title: '부동산 브리핑',
	backHref: '/realestate?tab=brief',
	path: '/realestate/briefs/2026-12-01/daily'
};
const text = () => document.body.textContent ?? '';

describe('부동산 브리핑 상세 화면', () => {
	it('요약 모드: 제목·헤드라인·요약 줄·출처, 본문·목차 없음, 목록으로 링크', () => {
		const r = render(Page, {
			data: { ...base, mode: 'summary', briefing: BRIEFING, body: null } as never
		});
		expect(document.querySelector('h2')!.textContent).toContain('수도권 부동산·청약 브리핑');
		expect(text()).toContain('새 청약 공고 없음');
		expect([...document.querySelectorAll('.summary li')].map((l) => l.textContent)).toEqual([
			'첫째 줄',
			'둘째 줄'
		]);
		expect(text()).toContain('아주경제');
		expect(document.querySelector('.report-body')).toBeNull();
		expect(document.querySelector('nav[aria-label="목차"]')).toBeNull();
		const back = document.querySelector<HTMLAnchorElement>('a.back')!;
		expect(new URL(back.href).pathname + new URL(back.href).search).toBe('/realestate?tab=brief');
		r.unmount();
	});

	it('상세 모드: 저장된 본문을 보여 주고 위쪽 목록형 목차는 없다(떠 있는 목차만)', () => {
		const r = render(Page, {
			data: {
				...base,
				mode: 'detail',
				briefing: BRIEFING,
				body: {
					a: html('<h2 id="s1">시장</h2><p>본문 문단</p>'),
					b: html(''),
					hasSplit: false,
					toc: [{ id: 's1', text: '시장', level: 2 }]
				}
			} as never
		});
		expect(
			document.querySelector('[data-testid="re-brief-detail"]')!.getAttribute('data-mode')
		).toBe('detail');
		expect(document.querySelector('nav.toc')).toBeNull();
		expect(document.querySelector('a[href="#s1"]')).toBeNull();
		expect(document.querySelector('.report-body')!.textContent).toContain('본문 문단');
		r.unmount();
	});

	it('상세 모드인데 본문이 아직 없으면 준비 중 안내, 요약 없으면 안내 문구', () => {
		const r = render(Page, {
			data: {
				...base,
				mode: 'detail',
				briefing: { ...BRIEFING, summary: null, headline: null, sources: [] },
				body: null
			} as never
		});
		expect(document.querySelector('[data-testid="detail-pending"]')!.textContent).toContain(
			'준비 중'
		);
		expect(text()).toContain('요약이 아직 없어요');
		r.unmount();
	});
});
