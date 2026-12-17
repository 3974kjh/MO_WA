/**
 * re-rationale D2: 같은 날 점수 근거 리포트는 줄 수에 세지 않고 그날 카드의 '점수 근거' 링크로만 보인다.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BriefTab from './BriefTab.svelte';

const b = (d: string, o: Record<string, unknown> = {}) => ({
	id: 'id-' + d,
	slug: 'daily',
	title: d + ' 브리핑',
	headline: null,
	summary: d + ' 요약',
	report_date: d,
	...o
});
const comp = { slug: 'score-rationale', title: '단지 점수와 근거' };

describe('BriefTab 부속 리포트(점수 근거)', () => {
	it('최신 카드에는 버튼, 목록 줄에는 링크 — 모두 score-rationale 상세로, 본 줄 링크는 그대로 daily', () => {
		const { container } = render(BriefTab, {
			briefs: [
				b('2026-12-18', { companion: comp }),
				b('2026-12-17', { companion: comp }),
				b('2026-12-16')
			],
			todayKst: '2026-12-18',
			error: null
		});
		const top = container.querySelector<HTMLAnchorElement>(
			'[data-testid="re-brief-open-companion"]'
		)!;
		expect(top.getAttribute('href')).toBe('/realestate/briefs/2026-12-18/score-rationale');
		expect(
			container
				.querySelector<HTMLAnchorElement>('[data-testid="re-brief-open"]')!
				.getAttribute('href')
		).toBe('/realestate/briefs/2026-12-18/daily');
		const links = [
			...container.querySelectorAll<HTMLAnchorElement>('[data-testid="re-brief-companion"]')
		];
		expect(links).toHaveLength(1);
		expect(links[0]!.getAttribute('href')).toBe('/realestate/briefs/2026-12-17/score-rationale');
		// 목록 줄(2건)은 daily 본 링크 — 점수 근거는 별도 줄이 아니다
		const rows = [...container.querySelectorAll<HTMLAnchorElement>('.row')];
		expect(rows).toHaveLength(2);
		expect(rows.every((r) => r.getAttribute('href')!.endsWith('/daily'))).toBe(true);
	});

	it('부속이 없는 날에는 링크·버튼이 없다(예전 그대로)', () => {
		const { container } = render(BriefTab, {
			briefs: [b('2026-12-18'), b('2026-12-17')],
			todayKst: '2026-12-18',
			error: null
		});
		expect(container.querySelector('[data-testid="re-brief-open-companion"]')).toBeNull();
		expect(container.querySelector('[data-testid="re-brief-companion"]')).toBeNull();
	});
});
