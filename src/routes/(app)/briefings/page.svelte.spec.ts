/** 묶음 5: 브리핑 목록 — 날짜형 slug·주간 행도 상세로 이어지고, headline 없으면 요약 첫 줄(요약에서 발췌). */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BriefingList from './+page.svelte';

const row = (o: Record<string, unknown>) => ({
	id: String(o.slug) + o.report_date,
	kind: 'daily_brief',
	title: 't',
	headline: null,
	summary: null,
	period_start: null,
	period_end: null,
	tags: [],
	kospi_change_pct: null,
	...o
});

describe('브리핑 목록(묶음 5)', () => {
	it('행 링크: 예전 daily · 날짜형 slug · 주간 모두 상세 주소', () => {
		const items = [
			row({ slug: 'daily-2026-11-30', report_date: '2026-11-30', headline: '오늘 헤드라인' }),
			row({
				kind: 'weekly_report',
				slug: 'weekly-2026-w48',
				report_date: '2026-11-29',
				period_start: '2026-11-23',
				period_end: '2026-11-29',
				headline: '주간 헤드라인'
			}),
			row({ slug: 'daily', report_date: '2026-11-27', summary: '요약 첫 줄\n둘째' }),
			row({ slug: 'daily', report_date: '2026-11-26' })
		];
		const { container } = render(BriefingList, {
			data: {
				title: '브리핑',
				query: { q: '', tag: '', month: '', page: 1 },
				error: null,
				briefings: { items, total: 4, page: 1, totalPages: 1 }
			} as never
		});
		const hrefs = [...container.querySelectorAll('a.item')].map((a) => a.getAttribute('href'));
		expect(hrefs).toEqual([
			'/briefings/2026-11-30/daily-2026-11-30',
			'/briefings/2026-11-29/weekly-2026-w48',
			'/briefings/2026-11-27',
			'/briefings/2026-11-26'
		]);
		const hl = [...container.querySelectorAll('.headline')].map((h) => [
			h.getAttribute('data-source'),
			h.textContent
		]);
		expect(hl).toEqual([
			['headline', '오늘 헤드라인'],
			['headline', '주간 헤드라인'],
			['summary', '요약 첫 줄'],
			['none', '요약이 아직 없어요']
		]);
		expect(container.querySelectorAll('.from-summary')).toHaveLength(1);
		const kind = container.querySelector('.kind-row')!;
		expect(kind.textContent).toContain('주간');
		expect(kind.textContent).toContain('11/23(월)–11/29(일)');
		expect(container.textContent).not.toMatch(/headline|미입력/);
	});
});
