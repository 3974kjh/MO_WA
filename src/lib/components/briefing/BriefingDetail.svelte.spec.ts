/** 묶음 5: 브리핑 상세 — 주간 배지·기간(§28-A A-3), 이전·다음 카드(A-4), 헤드라인 없을 때 개발어 없음. */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BriefingDetail from './BriefingDetail.svelte';

const base = {
	id: 'r1',
	kind: 'daily_brief',
	slug: 'daily-2026-11-30',
	title: '데일리 경제이슈 브리핑',
	headline: null,
	summary: '첫 줄\n둘째 줄',
	report_date: '2026-11-30',
	period_start: null,
	period_end: null,
	tags: [],
	sources: [],
	generated_at: null,
	updated_at: null,
	version: 1
};
const data = (over: Record<string, unknown> = {}, b: Record<string, unknown> = {}) =>
	({
		title: '브리핑',
		mode: 'summary',
		body: null,
		path: '/briefings/2026-11-30/daily-2026-11-30',
		prev: null,
		next: null,
		briefing: { ...base, ...b },
		...over
	}) as never;

describe('브리핑 상세(묶음 5)', () => {
	it('헤드라인이 없으면 헤드라인 줄 없이 요약만, 개발어 없음', () => {
		const { container } = render(BriefingDetail, { data: data() });
		expect(container.querySelector('.headline')).toBeNull();
		expect(container.querySelectorAll('.summary li')).toHaveLength(2);
		expect(container.textContent).not.toMatch(/headline|미입력/);
	});
	it('주간: 주간 배지 + 기간(en dash), 이전·다음 문구도 주간', () => {
		const { container } = render(BriefingDetail, {
			data: data(
				{
					path: '/briefings/2026-11-29/weekly-2026-w48',
					prev: { path: '/briefings/2026-11-22/weekly', report_date: '2026-11-22', title: '지난주' }
				},
				{
					kind: 'weekly_report',
					slug: 'weekly-2026-w48',
					report_date: '2026-11-29',
					period_start: '2026-11-23',
					period_end: '2026-11-29',
					headline: '한 주 요약'
				}
			)
		});
		expect(container.querySelector('.head .date')?.textContent).toContain('주간');
		expect(container.querySelector('[data-testid="briefing-period"]')?.textContent).toBe(
			'11/23(월)–11/29(일)'
		);
		expect(container.querySelector('.headline')?.textContent).toBe('한 주 요약');
		const prev = container.querySelector('[data-testid="briefing-prev"]')!;
		expect(prev.getAttribute('href')).toBe('/briefings/2026-11-22/weekly');
		expect(prev.textContent).toContain('‹ 이전 주간 브리핑');
		expect(prev.textContent).toContain('11/22(일)');
		expect(container.querySelector('[data-testid="briefing-next"]')).toBeNull();
		// 없는 쪽은 빈 칸(반 폭 유지)
		expect(container.querySelector('.adj-empty.next')).not.toBeNull();
	});
	it('이전·다음 둘 다 있으면 카드 전체가 링크, 둘 다 없으면 영역 없음', () => {
		const both = render(BriefingDetail, {
			data: data({
				prev: { path: '/briefings/2026-11-27', report_date: '2026-11-27', title: '전' },
				next: {
					path: '/briefings/2026-12-01/daily-2026-12-01',
					report_date: '2026-12-01',
					title: '후'
				}
			})
		});
		const next = both.container.querySelector('a[data-testid="briefing-next"]')!;
		expect(next.getAttribute('href')).toBe('/briefings/2026-12-01/daily-2026-12-01');
		expect(next.textContent).toContain('다음 브리핑 ›');
		expect(both.container.querySelector('a[data-testid="briefing-prev"]')).not.toBeNull();
		const none = render(BriefingDetail, { data: data() });
		expect(none.container.querySelector('[data-testid="briefing-adjacent"]')).toBeNull();
	});
});
