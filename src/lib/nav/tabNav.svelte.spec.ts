/**
 * t484 탭 먼저 바꾸기(createTabNav): 누르면 활성 키가 바로 바뀌고(진행 표시), 캐시가 있으면 진행 표시 없이,
 * 연타하면 마지막 것만, 끝나지 않으면 실패(오류 + 다시 시도).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';

const pendingGotos: { href: string; resolve: () => void; reject: (e: unknown) => void }[] = [];
vi.mock('$app/navigation', () => ({
	goto: (href: string) =>
		new Promise<void>((resolve, reject) => pendingGotos.push({ href, resolve, reject }))
}));
const { createTabNav } = await import('./tabNav.svelte');

afterEach(() => {
	pendingGotos.length = 0;
	vi.useRealTimers();
});

function setup(timeoutMs?: number) {
	const st = $state({ key: 'a', data: 'A자료' });
	let nav!: ReturnType<typeof createTabNav<string>>;
	const stop = $effect.root(() => {
		nav = createTabNav<string>({ key: () => st.key, data: () => st.data, timeoutMs });
	});
	flushSync();
	return { st, nav, stop };
}

describe('createTabNav', () => {
	it('누르면 활성 키가 바로 바뀌고 진행 표시 → 도착하면 끝, 다시 오면 캐시로 바로', async () => {
		const { st, nav, stop } = setup();
		const p = nav.go('/x?tab=b', 'b');
		expect(nav.activeKey).toBe('b');
		expect(nav.loading).toBe(true);
		st.key = 'b';
		st.data = 'B자료';
		flushSync();
		pendingGotos[0].resolve();
		await p;
		expect(nav.pending).toBeNull();
		expect(nav.activeKey).toBe('b');
		// 이미 본 a로: 캐시 → 진행 표시 없음 + 캐시 자료
		void nav.go('/x?tab=a', 'a');
		expect(nav.loading).toBe(false);
		expect(nav.cachedView).toBe('A자료');
		stop();
	});

	it('연타: 앞 요청이 늦게 끝나도 마지막 탭만 남고 실패로 보지 않는다', async () => {
		const { st, nav, stop } = setup();
		const p1 = nav.go('/x?tab=b', 'b');
		const p2 = nav.go('/x?tab=c', 'c');
		expect(nav.activeKey).toBe('c');
		st.key = 'c';
		flushSync();
		pendingGotos[1].resolve();
		await p2;
		pendingGotos[0].resolve();
		await p1;
		expect(nav.failed).toBeNull();
		expect(nav.activeKey).toBe('c');
		stop();
	});

	it('이동이 실패하거나 끝나지 않으면 failed(오류 + 다시 시도)', async () => {
		vi.useFakeTimers();
		const { nav, stop } = setup(1000);
		const p = nav.go('/x?tab=b', 'b');
		vi.advanceTimersByTime(1001);
		expect(nav.failed).toBe('b');
		expect(nav.loading).toBe(false);
		pendingGotos[0].reject(new Error('net'));
		await p;
		expect(nav.failed).toBe('b');
		stop();
	});

	it('PPMB-50 깨진 JSON(처리되지 않은 SyntaxError 거부)이면 타임아웃 없이 바로 failed', () => {
		const { nav, stop } = setup(60_000);
		void nav.go('/x?tab=b', 'b');
		expect(nav.loading).toBe(true);
		// 다른 종류의 거부는 무시
		window.dispatchEvent(
			new PromiseRejectionEvent('unhandledrejection', {
				promise: Promise.resolve(),
				reason: new Error('other')
			})
		);
		expect(nav.failed).toBeNull();
		window.dispatchEvent(
			new PromiseRejectionEvent('unhandledrejection', {
				promise: Promise.resolve(),
				reason: new SyntaxError('Unexpected token')
			})
		);
		expect(nav.failed).toBe('b');
		expect(nav.loading).toBe(false);
		stop();
	});
});
