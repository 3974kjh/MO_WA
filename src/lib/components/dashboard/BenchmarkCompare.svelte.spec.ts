import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BenchmarkCompare from './BenchmarkCompare.svelte';
import type { BenchResult } from '$lib/dashboard/benchmark';

const reply = (bench: BenchResult, status = 200) =>
	(async () =>
		new Response(JSON.stringify({ ok: true, part: 'bench', bench }), {
			status
		})) as unknown as typeof fetch;

const ready = (mine: number, kospi: number): BenchResult => ({
	state: 'ready',
	days: 12,
	usedPairs: 10,
	from: '2026-11-20',
	to: '2026-12-08',
	points: Array.from({ length: 12 }, (_, i) => ({
		as_of: `2026-11-${String(20 + i).padStart(2, '0')}`,
		mine: (mine * i) / 11,
		kospi: (kospi * i) / 11
	})),
	skipped: [{ as_of: '2026-11-25', reason: 'fp_changed' }],
	mine,
	kospi,
	diff: Math.round((mine - kospi) * 100) / 100
});

describe('BenchmarkCompare', () => {
	it('10일 미만이면 선 없이 "기록 n일 · 10일부터 비교"', async () => {
		const { container } = render(BenchmarkCompare, {
			fetchFn: reply({ state: 'waiting', days: 4, need: 10 })
		});
		await expect
			.poll(() => container.querySelector('[data-testid="bench-waiting"]')?.textContent)
			.toContain('기록 4일 · 10일부터 비교');
		expect(container.querySelector('svg')).toBeNull();
	});

	it('비교할 구간이 없으면 안내', async () => {
		const { container } = render(BenchmarkCompare, {
			fetchFn: reply({ state: 'no_pairs', days: 11 })
		});
		await expect
			.poll(() => container.querySelector('[data-testid="bench-waiting"]')?.textContent)
			.toContain('비교할 구간이 아직 없어요');
	});

	it('준비되면 두 선 + 내·코스피·차이(%p) 숫자, 앞서면 빨강', async () => {
		const { container } = render(BenchmarkCompare, { fetchFn: reply(ready(5.2, 3.1)) });
		await expect.poll(() => container.querySelector('svg path.me')).not.toBeNull();
		expect(container.querySelector('svg path.k')).not.toBeNull();
		const deltas = [...container.querySelectorAll('.head .delta')];
		expect(deltas.map((d) => d.getAttribute('data-dir'))).toEqual(['up', 'up', 'up']);
		expect(deltas[2].textContent).toContain('%p');
		expect(deltas[2].textContent).toContain('+2.10');
		expect(container.querySelector('.note')?.textContent).toContain(
			'1곳은 두 선 모두 건너뛰었어요'
		);
		expect(container.querySelectorAll('.sr-only table tbody tr')).toHaveLength(12);
	});

	it('뒤처지면 차이는 파랑', async () => {
		const { container } = render(BenchmarkCompare, { fetchFn: reply(ready(-1, 2)) });
		await expect.poll(() => container.querySelector('.head .delta')).not.toBeNull();
		const deltas = [...container.querySelectorAll('.head .delta')];
		expect(deltas.map((d) => d.getAttribute('data-dir'))).toEqual(['down', 'up', 'down']);
	});

	it('키보드로 날짜별 값 읽기', async () => {
		const { container } = render(BenchmarkCompare, { fetchFn: reply(ready(5, 3)) });
		await expect.poll(() => container.querySelector('.plot')).not.toBeNull();
		const plot = container.querySelector('.plot') as HTMLElement;
		plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		await expect.poll(() => container.querySelector('.rd')?.textContent).toContain('2026.11.30');
	});

	it('읽기 실패 → 안내와 다시 시도', async () => {
		let n = 0;
		const fetchFn = (async () =>
			++n === 1
				? new Response('{}', { status: 503 })
				: new Response(
						JSON.stringify({
							ok: true,
							part: 'bench',
							bench: { state: 'waiting', days: 1, need: 10 }
						})
					)) as unknown as typeof fetch;
		const { container } = render(BenchmarkCompare, { fetchFn });
		await expect
			.poll(() => container.querySelector('[role="alert"]')?.textContent)
			.toContain('불러오지 못했어요');
		(container.querySelector('[role="alert"] button') as HTMLButtonElement).click();
		await expect
			.poll(() => container.querySelector('[data-testid="bench-waiting"]'))
			.not.toBeNull();
	});
});
