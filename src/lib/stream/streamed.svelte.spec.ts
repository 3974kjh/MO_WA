import { describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { Streamed } from './streamed.svelte';

type Box = { v: string };
const deferred = <T>() => {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
};
const settle = () => new Promise((r) => setTimeout(r, 0));

/** $effect.pre가 돌 수 있게 effect root 안에서 만든다. source는 바꿀 수 있는 상태. */
function make(initial: Box | PromiseLike<Box>) {
	let src = $state<{ p: Box | PromiseLike<Box> }>({ p: initial });
	let s!: Streamed<Box>;
	const stop = $effect.root(() => {
		s = new Streamed(
			() => src.p,
			() => ({ v: 'fallback' })
		);
	});
	flushSync();
	return {
		s,
		stop,
		setSource(p: Box | PromiseLike<Box>) {
			src = { p };
			flushSync();
		}
	};
}

describe('Streamed.retry', () => {
	it('연타(두 번 연속 호출)해도 진행 중인 다시 시도는 1건, 끝나면 그 값', async () => {
		const { s, stop } = make({ v: 'first' });
		const d = deferred<Box>();
		const load = vi.fn(() => d.promise);
		s.retry(load);
		s.retry(load);
		s.retry(load);
		expect(load).toHaveBeenCalledTimes(1);
		expect(s.value).toBeUndefined();
		d.resolve({ v: 'retried' });
		await settle();
		expect(s.value).toEqual({ v: 'retried' });
		// 끝난 뒤에는 다시 누를 수 있다
		s.retry(() => Promise.resolve({ v: 'again' }));
		await settle();
		expect(s.value).toEqual({ v: 'again' });
		stop();
	});

	it('다시 시도가 실패해도 진행 중 표시가 풀려 또 누를 수 있다(처리 안 된 rejection 없음)', async () => {
		const { s, stop } = make({ v: 'first' });
		const load = vi.fn(() => Promise.reject(new Error('net')));
		s.retry(load);
		await settle();
		expect(s.value).toEqual({ v: 'fallback' });
		s.retry(load);
		expect(load).toHaveBeenCalledTimes(2);
		await settle();
		stop();
	});

	it('다시 시도 중 load가 새 값을 주면 늦게 온 다시 시도 결과는 버린다', async () => {
		const { s, stop, setSource } = make({ v: 'first' });
		const d = deferred<Box>();
		s.retry(() => d.promise);
		setSource({ v: 'reloaded' });
		expect(s.value).toEqual({ v: 'reloaded' });
		d.resolve({ v: 'stale' });
		await settle();
		expect(s.value).toEqual({ v: 'reloaded' });
		// 새 세대에서는 진행 중 표시가 없으니 바로 다시 시도할 수 있다
		const load = vi.fn(() => Promise.resolve({ v: 'fresh' }));
		s.retry(load);
		expect(load).toHaveBeenCalledTimes(1);
		await settle();
		expect(s.value).toEqual({ v: 'fresh' });
		stop();
	});

	it('처음 스트리밍 값이 늦게 와도 다시 시도 결과를 덮지 않는다', async () => {
		const first = deferred<Box>();
		const { s, stop } = make(first.promise);
		s.retry(() => Promise.resolve({ v: 'retried' }));
		await settle();
		first.resolve({ v: 'late' });
		await settle();
		expect(s.value).toEqual({ v: 'retried' });
		stop();
	});
});
