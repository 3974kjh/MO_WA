import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_MAX_ENTRIES, cachedHistory, fetchHistory } from './historyClient';
import type { HistoryModel } from './history';

const model = (n = 1): HistoryModel =>
	({
		points: Array.from({ length: n }, (_, i) => ({
			d: `2026-12-${String(i + 1).padStart(2, '0')}`,
			med: 1
		})),
		capped: false
	}) as unknown as HistoryModel;
const okRes = (m: HistoryModel = model()) =>
	new Response(JSON.stringify(m), { status: 200, headers: { 'content-type': 'application/json' } });

let seq = 0;
const uid = () => `hc-${++seq}`;

describe('historyClient', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('B10 L-1: 같은 id를 동시에 부르면 요청은 1번이고 같은 결과를 받는다', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
			await gate;
			return okRes();
		});
		const id = uid();
		const a = fetchHistory(id);
		const b = fetchHistory(id);
		release();
		const [ra, rb] = await Promise.all([a, b]);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(ra).toBe(rb);
		// 끝난 뒤에는 보관에서 읽는다
		expect(cachedHistory(id)).toBe(ra);
	});

	it('다른 id는 각자 요청한다', async () => {
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okRes());
		await Promise.all([fetchHistory(uid()), fetchHistory(uid())]);
		expect(spy).toHaveBeenCalledTimes(2);
	});

	it('한 호출이 중단돼도 같이 기다리는 다른 호출은 결과를 받고, 요청은 1번이다', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
			await gate;
			return okRes();
		});
		const id = uid();
		const ac = new AbortController();
		const a = fetchHistory(id, ac.signal);
		const b = fetchHistory(id);
		ac.abort();
		await expect(a).rejects.toBeDefined();
		release();
		await expect(b).resolves.toMatchObject({ capped: false });
		expect(spy).toHaveBeenCalledTimes(1);
		// 이미 중단된 신호로 부르면 바로 거부(요청도 새로 하지 않는다)
		await expect(fetchHistory(id, ac.signal)).rejects.toBeDefined();
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it('실패한 요청은 진행 중 목록에서 빠져 다음 호출이 다시 요청한다', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response('x', { status: 500 }))
			.mockResolvedValueOnce(okRes());
		const id = uid();
		const [r1, r2] = await Promise.allSettled([fetchHistory(id), fetchHistory(id)]);
		expect(r1.status).toBe('rejected');
		expect(r2.status).toBe('rejected'); // 동시 호출은 같은 실패를 같이 받는다
		expect(spy).toHaveBeenCalledTimes(1);
		await expect(fetchHistory(id)).resolves.toBeDefined();
		expect(spy).toHaveBeenCalledTimes(2);
	});

	it('B10 F23: HTTP 오류는 보관되지 않고 던져진다', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"points":[]}', { status: 503 }));
		const id = uid();
		await expect(fetchHistory(id)).rejects.toThrow('503');
		expect(cachedHistory(id)).toBeNull();
	});

	it('B10 F24: 모양이 틀린 응답(points 없음·null)은 보관되지 않고 던져진다', async () => {
		const id = uid();
		for (const body of [{}, { points: 'x' }, null]) {
			vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
				new Response(JSON.stringify(body), { status: 200 })
			);
			await expect(fetchHistory(id)).rejects.toThrow('shape');
			expect(cachedHistory(id)).toBeNull();
		}
	});

	it('B10 F22: 60초 보관은 59.999초까지 적중하고 60.000초에 만료되며 만료 항목은 지워진다', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(okRes());
		const id = uid();
		const m = await fetchHistory(id);
		const t = Date.now();
		expect(cachedHistory(id, t + 59_999)).toBe(m);
		expect(cachedHistory(id, t + 60_000)).toBeNull();
		expect(cachedHistory(id, t)).toBeNull(); // 만료 때 지웠다
	});

	it('B10 Nit-1: 보관은 항목 수 상한이 있고 가장 오래 안 쓴 것부터 버린다(적중하면 최근으로)', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okRes());
		// 상한 값 자체도 고정한다(B13 리뷰 Nit-2: 상수를 가져다 쓰면 값이 바뀌어도 통과)
		expect(CACHE_MAX_ENTRIES).toBe(100);
		const ids = Array.from({ length: 100 }, () => uid());
		for (const id of ids) await fetchHistory(id);
		// ids[0]을 읽어 최근으로 옮기고, 하나 더 넣으면 ids[1]이 밀려난다
		expect(cachedHistory(ids[0]!)).not.toBeNull();
		await fetchHistory(uid());
		expect(cachedHistory(ids[1]!)).toBeNull();
		expect(cachedHistory(ids[0]!)).not.toBeNull();
		expect(cachedHistory(ids[2]!)).not.toBeNull();
	});

	it('이상한 id(__proto__·경로 문자)도 안전하다: URL은 인코딩되고 객체 프로토타입은 그대로', async () => {
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okRes());
		for (const id of ['__proto__', 'constructor', '../x?y#z']) await fetchHistory(id);
		expect(String(spy.mock.calls[2]![0])).toBe('/realestate/complex/..%2Fx%3Fy%23z/history');
		expect(({} as Record<string, unknown>).points).toBeUndefined();
		expect(cachedHistory('__proto__')).not.toBeNull();
	});
});
