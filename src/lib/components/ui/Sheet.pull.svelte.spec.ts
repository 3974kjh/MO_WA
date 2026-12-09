/** L-2: 시트의 바깥 어두운 영역(스크림)에서 당겨도 뒤 화면을 새로고침하지 않는다. */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}) }));

import Harness from '../../../../tests/ui/SheetFocusHarness.svelte';
import { resetOpenSheets } from './sheetStack';
import { attachPullRefresh, shouldIgnoreStart } from '$lib/actions/pullRefreshImpl';

afterEach(() => {
	document.body.style.overflow = '';
	resetOpenSheets();
});

function touch(target: EventTarget, type: string, y: number, active = true) {
	const t = new Touch({ identifier: 1, target, clientX: 100, clientY: y });
	target.dispatchEvent(
		new TouchEvent(type, {
			touches: active ? [t] : [],
			changedTouches: [t],
			bubbles: true,
			cancelable: true
		})
	);
}

describe('Sheet 스크림과 당겨서 새로고침 (L-2)', () => {
	it('스크림은 data-no-pull이라 시작 자체를 무시한다(시트 개수 셈과 따로도)', () => {
		render(Harness);
		document.querySelector<HTMLElement>('[data-testid="sheet-opener"]')!.click();
		flushSync();
		const scrim = document.querySelector<HTMLElement>('.sheet-root .scrim')!;
		expect(scrim.hasAttribute('data-no-pull')).toBe(true);
		resetOpenSheets(); // 시트 개수 검사 없이 속성만으로도 막히는지
		expect(shouldIgnoreStart(scrim)).toBe(true);
	});

	it('열린 시트의 스크림에서 끝까지 당겨 놓아도 새로고침하지 않는다', async () => {
		window.scrollTo(0, 0);
		const refresh = vi.fn(async () => {});
		const detach = attachPullRefresh(refresh);
		try {
			render(Harness);
			document.querySelector<HTMLElement>('[data-testid="sheet-opener"]')!.click();
			flushSync();
			const scrim = document.querySelector<HTMLElement>('.sheet-root .scrim')!;
			touch(scrim, 'touchstart', 100);
			for (let i = 1; i <= 6; i++) touch(scrim, 'touchmove', 100 + i * 40);
			touch(scrim, 'touchend', 340, false);
			await Promise.resolve();
			expect(refresh).not.toHaveBeenCalled();
		} finally {
			detach();
		}
	});
});
