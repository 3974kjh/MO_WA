import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import AssetTrendCompare from './AssetTrendCompare.svelte';

const points = Array.from({ length: 12 }, (_, i) => ({
	as_of: `2026-11-${String(10 + i).padStart(2, '0')}`,
	total: 100_000_000 + i * 1_000_000
}));
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});
const btn = (root: Element, label: string) =>
	[...root.querySelectorAll('button')].find(
		(b) => b.textContent?.trim() === label
	) as HTMLButtonElement;

describe('AssetTrendCompare (홈 추이 + 코스피와 비교)', () => {
	it('기본은 기존 추이 차트(첫 응답에 비교 데이터를 읽지 않는다)', async () => {
		const spy = vi.fn(async () => new Response('{}', { status: 404 }));
		globalThis.fetch = spy as unknown as typeof fetch;
		const { container } = render(AssetTrendCompare, { points });
		await expect.poll(() => container.querySelector('.trend .big')).not.toBeNull();
		expect(spy).not.toHaveBeenCalled();
		expect(btn(container, '내 자산').getAttribute('aria-pressed')).toBe('true');
	});

	it('"코스피와 비교"를 누르면 비교 데이터를 읽어 바꿔 보이고, "내 자산"으로 돌아온다', async () => {
		const spy = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						ok: true,
						part: 'bench',
						bench: { state: 'waiting', days: 3, need: 10 }
					})
				)
		);
		globalThis.fetch = spy as unknown as typeof fetch;
		const { container } = render(AssetTrendCompare, { points });
		await expect.poll(() => container.querySelector('.trend .big')).not.toBeNull();
		btn(container, '코스피와 비교').click();
		await expect
			.poll(() => container.querySelector('[data-testid="bench-waiting"]')?.textContent)
			.toContain('기록 3일 · 10일부터 비교');
		expect(container.querySelector('.trend')).toBeNull();
		expect(String((spy.mock.calls[0] as unknown[])[0])).toContain(
			'/portfolio/performance?part=bench'
		);
		btn(container, '내 자산').click();
		await expect.poll(() => container.querySelector('.trend .big')).not.toBeNull();
		expect(container.querySelector('[data-testid="bench-waiting"]')).toBeNull();
	});
});
