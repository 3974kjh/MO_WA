import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import PortfolioPerformance from './PortfolioPerformance.svelte';

function router() {
	const calls: string[] = [];
	const fetchFn = (async (input: RequestInfo | URL) => {
		const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
		calls.push(url);
		if (url.includes('part=realized'))
			return new Response(
				JSON.stringify({
					ok: true,
					part: 'realized',
					realized: {
						counted: 0,
						missingAvg: 0,
						wins: 0,
						winRate: null,
						totalKrw: 0,
						usd: { pnl: 0, n: 0 },
						noFx: 0,
						estFx: 0,
						invalid: 0,
						months: [],
						stocks: []
					}
				})
			);
		return new Response(
			JSON.stringify({ ok: true, part: 'bench', bench: { state: 'waiting', days: 2, need: 10 } })
		);
	}) as unknown as typeof fetch;
	return { calls, fetchFn };
}
const btn = (root: Element, label: string) =>
	[...root.querySelectorAll('button')].find(
		(b) => b.textContent?.trim() === label
	) as HTMLButtonElement;

describe('PortfolioPerformance', () => {
	it('처음엔 실현손익만 읽고, 코스피 비교는 탭을 눌러야 읽는다(한 번만)', async () => {
		const { calls, fetchFn } = router();
		const { container } = render(PortfolioPerformance, { fetchFn });
		await expect
			.poll(() => container.querySelector('[data-testid="realized-empty"]'))
			.not.toBeNull();
		expect(calls).toHaveLength(1);
		expect(calls[0]).toContain('part=realized');
		btn(container, '코스피와 비교').click();
		await expect
			.poll(() => container.querySelector('[data-testid="bench-waiting"]'))
			.not.toBeNull();
		expect(calls).toHaveLength(2);
		btn(container, '실현손익').click();
		btn(container, '코스피와 비교').click();
		await new Promise((r) => setTimeout(r, 50));
		expect(calls).toHaveLength(2);
	});

	it('탭 전환: 고른 쪽만 보이고 aria-pressed가 따라간다', async () => {
		const { fetchFn } = router();
		const { container } = render(PortfolioPerformance, { fetchFn });
		const panes = () =>
			[...container.querySelectorAll('.pane')].map((p) => (p as HTMLElement).hidden);
		expect(panes()).toEqual([false]);
		btn(container, '코스피와 비교').click();
		await expect.poll(() => panes()).toEqual([true, false]);
		expect(btn(container, '코스피와 비교').getAttribute('aria-pressed')).toBe('true');
		expect(btn(container, '실현손익').getAttribute('aria-pressed')).toBe('false');
	});
});
