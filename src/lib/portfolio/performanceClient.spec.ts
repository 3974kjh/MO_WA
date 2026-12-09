import { describe, expect, it, vi } from 'vitest';
import { fetchPerformance } from './performanceClient';

const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('fetchPerformance', () => {
	it('part 쿼리로 GET하고 맞는 응답만 돌려준다', async () => {
		const f = vi.fn(async () =>
			res({ ok: true, part: 'bench', bench: { state: 'waiting', days: 0, need: 10 } })
		);
		const r = await fetchPerformance('bench', f as unknown as typeof fetch);
		expect(r?.bench.state).toBe('waiting');
		expect((f.mock.calls[0] as unknown[])[0]).toBe('/portfolio/performance?part=bench');
	});
	it.each([
		['http 오류', () => res({ ok: false, part: 'bench' }, 503)],
		['ok:false', () => res({ ok: false, part: 'bench' })],
		['다른 part', () => res({ ok: true, part: 'realized', realized: {} })],
		['JSON 아님', () => new Response('<html>')]
	])('%s → null', async (_n, make) => {
		expect(
			await fetchPerformance('bench', (async () => make()) as unknown as typeof fetch)
		).toBeNull();
	});
	it('네트워크 예외 → null', async () => {
		const f = (async () => {
			throw new TypeError('offline');
		}) as unknown as typeof fetch;
		expect(await fetchPerformance('realized', f)).toBeNull();
	});
});
