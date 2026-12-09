/**
 * t484 탭 먼저 바꾸기(createTabNav): 누르면 활성 키가 바로 바뀌고(진행 표시), 캐시가 있으면 진행 표시 없이,
 * 연타하면 마지막 것만, 끝나지 않으면 실패(오류 + 다시 시도).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';

const pendingGotos: {
	href: string;
	opts?: { invalidateAll?: boolean };
	resolve: () => void;
	reject: (e: unknown) => void;
}[] = [];
const shallow: { kind: 'push' | 'replace'; href: string; state: App.PageState }[] = [];
const pageMock = vi.hoisted(() => ({
	url: new URL('http://x/x?tab=a'),
	state: {} as App.PageState
}));
vi.mock('$app/state', () => ({ page: pageMock }));
vi.mock('$app/navigation', () => ({
	goto: (href: string, opts?: { invalidateAll?: boolean }) =>
		new Promise<void>((resolve, reject) => pendingGotos.push({ href, opts, resolve, reject })),
	pushState: (href: string, state: App.PageState) => {
		shallow.push({ kind: 'push', href, state });
		pageMock.state = state;
	},
	replaceState: (href: string, state: App.PageState) => {
		shallow.push({ kind: 'replace', href, state });
		pageMock.state = state;
	}
}));
const { createTabNav } = await import('./tabNav.svelte');

afterEach(() => {
	pendingGotos.length = 0;
	shallow.length = 0;
	pageMock.state = {};
	pageMock.url = new URL('http://x/x?tab=a');
	vi.useRealTimers();
});

function setup(timeoutMs?: number, freshMs = 0) {
	const st = $state({ key: 'a', data: 'A자료' });
	let nav!: ReturnType<typeof createTabNav<string>>;
	const stop = $effect.root(() => {
		nav = createTabNav<string>({ key: () => st.key, data: () => st.data, timeoutMs, freshMs });
	});
	flushSync();
	return { st, nav, stop };
}

describe('createTabNav', () => {
	it('누르면 활성 키가 바로 바뀌고 그리는 쪽은 이전 그대로 → 도착하면 한 번만 바뀐다(t527), 다시 오면 지난 캐시는 쓰지 않고 새로 받는다', async () => {
		const { st, nav, stop } = setup();
		const p = nav.go('/x?tab=b', 'b');
		expect(nav.activeKey).toBe('b');
		// t527: 기다리는 동안 그리는 쪽은 이전 화면 그대로(패널 안 진행 표시·캐시 먼저 그리기 없음)
		expect(nav.viewKey).toBe('a');
		expect(nav.view).toBe('A자료');
		st.key = 'b';
		st.data = 'B자료';
		flushSync();
		pendingGotos[0].resolve();
		await p;
		expect(nav.pending).toBeNull();
		expect(nav.activeKey).toBe('b');
		// 이미 본 a로(freshMs 0이라 신선하지 않음): 지난 캐시를 먼저 그리지 않는다 — 지금 자료(b) 그대로, goto로 새로 받는다
		void nav.go('/x?tab=a', 'a');
		expect(nav.activeKey).toBe('a');
		expect(nav.viewKey).toBe('b');
		expect(nav.view).toBe('B자료');
		expect(pendingGotos).toHaveLength(2);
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
		pendingGotos[0].reject(new Error('net'));
		await p;
		expect(nav.failed).toBe('b');
		stop();
	});

	it('PPMB-50 깨진 JSON(처리되지 않은 SyntaxError 거부)이면 타임아웃 없이 바로 failed', () => {
		const { nav, stop } = setup(60_000);
		void nav.go('/x?tab=b', 'b');
		expect(nav.pending).toBe('b');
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
		expect(nav.pending).toBeNull();
		stop();
	});

	describe('t514 신선한 캐시 탭은 다시 묻지 않는다(요청 0번, 다시 그리기 0번)', () => {
		/** a → b(실제 이동) 한 뒤의 상태 */
		async function toB(freshMs: number) {
			const t = setup(undefined, freshMs);
			const p = t.nav.go('/x?tab=b', 'b');
			pageMock.url = new URL('http://x/x?tab=b');
			t.st.key = 'b';
			t.st.data = 'B자료';
			flushSync();
			pendingGotos[0].resolve();
			await p;
			pendingGotos.length = 0;
			return t;
		}
		it('이미 받은 탭으로: goto 없이 주소만(그 자료를 받은 주소) + 캐시 자료, 진행 표시 없음', async () => {
			const { nav, stop } = await toB(60_000);
			await nav.go('/x?tab=a&extra=1', 'a');
			expect(pendingGotos).toHaveLength(0);
			expect(shallow).toEqual([{ kind: 'push', href: '/x?tab=a', state: { mwTab: { tab: 'a' } } }]);
			flushSync();
			expect(nav.viewKey).toBe('a');
			expect(nav.activeKey).toBe('a');
			expect(nav.view).toBe('A자료');
			// 지금 자료의 탭(b)으로 돌아옴: 역시 요청 없이, 얕은 키를 지운다
			await nav.go('/x?tab=b', 'b');
			expect(pendingGotos).toHaveLength(0);
			expect(shallow[1]).toEqual({ kind: 'push', href: '/x?tab=b', state: {} });
			expect(nav.viewKey).toBe('b');
			expect(nav.view).toBe('B자료');
			stop();
		});
		it('뒤로 가기로 얕은 상태가 사라지면 지금 자료를 그린다', async () => {
			const { nav, stop } = await toB(60_000);
			await nav.go('/x?tab=a', 'a');
			expect(nav.view).toBe('A자료');
			pageMock.state = {};
			expect(nav.viewKey).toBe('b');
			expect(nav.view).toBe('B자료');
			stop();
		});
		it('같은 탭 자료가 새로 고쳐지면(invalidate·폼) 다른 탭 캐시는 다시 받는다', async () => {
			const { st, nav, stop } = await toB(60_000);
			st.data = 'B자료2';
			flushSync();
			void nav.go('/x?tab=a', 'a');
			expect(shallow).toHaveLength(0);
			expect(pendingGotos).toHaveLength(1);
			expect(nav.viewKey).toBe('b'); // 지난 캐시(A)를 먼저 그리지 않는다 — 지금 자료 그대로, 받아서 한 번만 바뀐다
			expect(nav.view).toBe('B자료2');
			stop();
		});
		it('얕게 보던 중 지금 자료가 새로 고쳐지면(다시 시도·폼) 보이는 탭 주소를 실제로 받는다', async () => {
			const { st, nav, stop } = await toB(60_000);
			await nav.go('/x?tab=a', 'a');
			expect(pendingGotos).toHaveLength(0);
			st.data = 'B자료2';
			flushSync();
			await Promise.resolve();
			expect(pendingGotos).toHaveLength(1);
			stop();
		});
		it('freshMs 0(또는 지난 캐시)이면 goto로 새로 받는다(캐시 먼저 그리기 없음)', async () => {
			const { nav, stop } = await toB(0);
			void nav.go('/x?tab=a', 'a');
			expect(shallow).toHaveLength(0);
			expect(pendingGotos).toHaveLength(1);
			stop();
		});
		it('얕게 보다 신선함이 지난 지금 자료 탭으로 돌아오면 invalidateAll로 다시 받는다', async () => {
			vi.useFakeTimers({ now: 0 });
			const { nav, stop } = await toB(60_000);
			await nav.go('/x?tab=a', 'a');
			vi.setSystemTime(61_000);
			void nav.go('/x?tab=b', 'b');
			expect(pendingGotos).toHaveLength(1);
			expect(pendingGotos[0].opts?.invalidateAll).toBe(true);
			stop();
		});
	});
});
