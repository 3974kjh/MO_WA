/** B1 당겨서 새로고침(client): 설치형 앱에서만, 맨 위에서 세로로 끌어 기준선을 넘겨 놓을 때만 한 번. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}) }));

import {
	PULL_MAX,
	PULL_RESISTANCE,
	PULL_THRESHOLD,
	attachPullRefresh,
	defaultRefresh,
	pullIntent,
	pullOffset,
	shouldIgnoreStart
} from './pullRefreshImpl';
import { isStandaloneApp } from './pullRefresh';
import { PULL_REFRESH_EVENT } from './refreshEvent';
import { invalidateAll } from '$app/navigation';

function touch(target: EventTarget, type: string, x: number, y: number, active = true) {
	const t = new Touch({ identifier: 1, target, clientX: x, clientY: y });
	target.dispatchEvent(
		new TouchEvent(type, {
			touches: active ? [t] : [],
			changedTouches: [t],
			bubbles: true,
			cancelable: true
		})
	);
}

/** 손가락으로 (0,0)에서 아래로 dy만큼 끌고 놓는다. */
async function drag(target: EventTarget, dy: number, dx = 0) {
	touch(target, 'touchstart', 100, 100);
	const steps = 6;
	for (let i = 1; i <= steps; i++)
		touch(target, 'touchmove', 100 + (dx * i) / steps, 100 + (dy * i) / steps);
	touch(target, 'touchend', 100 + dx, 100 + dy, false);
	await Promise.resolve();
}

describe('pull helpers', () => {
	it('offset follows the finger with resistance and stops at the max', () => {
		expect(pullOffset(-20)).toBe(0);
		expect(pullOffset(50)).toBeCloseTo(50 * PULL_RESISTANCE);
		expect(pullOffset(10_000)).toBe(PULL_MAX);
		// 기준선은 최대 높이 안에 있어야 놓아서 새로고침이 가능하다
		expect(PULL_THRESHOLD).toBeLessThan(PULL_MAX);
	});

	it('intent: waits, then pulls on vertical drag, cancels on sideways or upward drag', () => {
		expect(pullIntent(0, 3)).toBeUndefined();
		expect(pullIntent(0, 14)).toBe('pull');
		expect(pullIntent(30, 20)).toBe('cancel');
		expect(pullIntent(0, -10)).toBe('cancel');
	});

	it('ignores gestures that start in sheets, inputs, charts or an already-scrolled inner area', () => {
		const host = document.createElement('div');
		host.innerHTML =
			'<div role="dialog"><p id="a">x</p></div><input id="b"><div id="c" data-no-pull><i id="c2"></i></div>' +
			'<div id="d" style="height:20px;overflow:auto"><div style="height:200px"><span id="d2">y</span></div></div><p id="e">z</p>';
		document.body.appendChild(host);
		const q = (s: string) => host.querySelector(s);
		expect(shouldIgnoreStart(q('#a'))).toBe(true);
		expect(shouldIgnoreStart(q('#b'))).toBe(true);
		expect(shouldIgnoreStart(q('#c2'))).toBe(true);
		(q('#d') as HTMLElement).scrollTop = 30;
		expect(shouldIgnoreStart(q('#d2'))).toBe(true);
		expect(shouldIgnoreStart(q('#e'))).toBe(false);
		host.remove();
	});
});

describe('attachPullRefresh', () => {
	let host: HTMLDivElement;
	let detach: () => void;
	let refresh: ReturnType<typeof vi.fn<() => Promise<void>>>;

	beforeEach(() => {
		host = document.createElement('div');
		host.style.height = '3000px';
		host.innerHTML =
			'<p id="p">본문</p><div role="dialog" id="dlg"><span id="in">시트</span></div>';
		document.body.appendChild(host);
		window.scrollTo(0, 0);
		refresh = vi.fn(async () => {});
		detach = attachPullRefresh(refresh);
	});
	afterEach(() => {
		detach();
		host.remove();
		window.scrollTo(0, 0);
	});

	const p = () => host.querySelector('#p')!;

	it('refreshes once when pulled past the line from the top', async () => {
		await drag(p(), 200);
		expect(refresh).toHaveBeenCalledTimes(1);
		// 표시가 보이고 읽어 주는 안내가 붙는다
		const ind = document.getElementById('mw-ptr')!;
		expect(ind.getAttribute('role')).toBe('status');
		expect(ind.textContent).toContain('새로고침 중');
	});

	it('does not refresh for a short pull, a sideways drag, or an upward drag', async () => {
		await drag(p(), 40);
		await drag(p(), 150, 150);
		await drag(p(), -150);
		expect(refresh).not.toHaveBeenCalled();
	});

	it('does not start when the page is scrolled down', async () => {
		window.scrollTo(0, 500);
		await drag(p(), 220);
		expect(refresh).not.toHaveBeenCalled();
	});

	it('does not start inside a sheet/dialog', async () => {
		await drag(host.querySelector('#in')!, 220);
		expect(refresh).not.toHaveBeenCalled();
	});

	it('ignores a second finger and keeps working after the first refresh finishes', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
		try {
			await drag(p(), 200);
			expect(refresh).toHaveBeenCalledTimes(1);
			// 진행 중에는 새 끌기를 받지 않는다
			await drag(p(), 200);
			expect(refresh).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(700);
			await drag(p(), 200);
			expect(refresh).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a failing refresh does not throw and the indicator goes away', async () => {
		detach();
		const bad = vi.fn(async () => {
			throw new Error('net');
		});
		detach = attachPullRefresh(bad);
		vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
		try {
			await drag(p(), 200);
			await vi.advanceTimersByTimeAsync(700);
			expect(bad).toHaveBeenCalledTimes(1);
			expect(document.getElementById('mw-ptr')!.style.opacity).toBe('0');
		} finally {
			vi.useRealTimers();
		}
	});

	it('sets overscroll containment while attached and restores it (and removes the indicator) on detach', () => {
		expect(document.documentElement.style.overscrollBehaviorY).toBe('contain');
		detach();
		expect(document.documentElement.style.overscrollBehaviorY).toBe('');
		expect(document.getElementById('mw-ptr')).toBeNull();
		detach = attachPullRefresh(refresh);
	});
});

describe('isStandaloneApp', () => {
	it('is false in a normal browser tab (the feature stays off there)', () => {
		expect(isStandaloneApp()).toBe(false);
	});
	it('is true when the display mode is standalone', () => {
		const orig = window.matchMedia;
		window.matchMedia = ((q: string) =>
			({ matches: q.includes('standalone'), media: q }) as MediaQueryList) as typeof matchMedia;
		try {
			expect(isStandaloneApp()).toBe(true);
		} finally {
			window.matchMedia = orig;
		}
	});
});

describe('시트가 열려 있을 때 (L-2)', () => {
	it('시트가 열려 있으면 어디서 당겨도(바깥 어두운 영역 포함) 새로고침하지 않는다', async () => {
		const { registerOpenSheet } = await import('$lib/components/ui/sheetStack');
		const host = document.createElement('div');
		host.innerHTML = '<p id="bg">뒤 화면</p>';
		document.body.appendChild(host);
		window.scrollTo(0, 0);
		const refresh = vi.fn(async () => {});
		const detach = attachPullRefresh(refresh);
		const sheet = registerOpenSheet(() => {});
		try {
			await drag(host.querySelector('#bg')!, 220);
			expect(refresh).not.toHaveBeenCalled();
			sheet.unregister();
			await drag(host.querySelector('#bg')!, 220);
			expect(refresh).toHaveBeenCalledTimes(1);
		} finally {
			sheet.unregister();
			detach();
			host.remove();
		}
	});
});

describe('B2 리뷰 L-3: 기본 새로고침은 스스로 받는 블록에도 알린다', () => {
	it('defaultRefresh = PULL_REFRESH_EVENT 한 번 + invalidateAll 한 번', async () => {
		const heard = vi.fn();
		window.addEventListener(PULL_REFRESH_EVENT, heard);
		vi.mocked(invalidateAll).mockClear();
		await defaultRefresh();
		window.removeEventListener(PULL_REFRESH_EVENT, heard);
		expect(heard).toHaveBeenCalledTimes(1);
		expect(invalidateAll).toHaveBeenCalledTimes(1);
	});
});
