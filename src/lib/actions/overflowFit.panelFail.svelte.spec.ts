/** L-1: '+N' 누름에 패널 청크가 안 오면 조용히 죽지 않고 안내(토스트)를 준다. */
import '../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { toast } from '$lib/components/ui/toast.svelte';
import Harness from '../../../tests/ui/OverflowChipsHarness.svelte';

// 패널 모듈을 쓰려는 순간(.default) 던지게 해서 '청크가 안 옴'과 같은 길(try/catch)을 탄다
vi.mock('$lib/components/ui/OverflowPanel.svelte', () => ({
	get default(): never {
		throw new Error('boom: not a chunk error');
	}
}));

afterEach(() => {
	for (const t of [...toast.items]) toast.dismiss(t.id);
});

describe('OverflowPanel 청크 실패 (L-1)', () => {
	it('더보기를 눌렀는데 패널을 못 받으면 오류 토스트(새로고침 버튼)를 띄우고 열지 않는다', async () => {
		await page.viewport(360, 700);
		render(Harness, { width: 300 });
		await vi.waitFor(() =>
			expect(document.querySelector('.oc')?.hasAttribute('data-ready')).toBe(true)
		);
		const more = document.querySelector<HTMLButtonElement>('[data-oc-more]')!;
		more.click();
		await vi.waitFor(() => expect(toast.items.length).toBeGreaterThan(0));
		const t = toast.items[0] as { message?: string; tone?: string };
		expect(t.message).toContain('목록을 불러오지 못했어요');
		expect(t.tone).toBe('err');
		expect(more.getAttribute('aria-expanded')).toBe('false');
		expect(document.querySelector('[role="dialog"]')).toBeNull();
	});
});
