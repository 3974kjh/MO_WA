/** L-1: 칩 줄 구현 청크가 안 와도 처리되지 않은 거부 없이, 모든 칩이 닿는 가로 밀기 모양(data-fit-failed)으로 바뀐다. */
import { describe, expect, it, vi } from 'vitest';

// 청크가 안 오는 것과 같은 길(.catch)을 타도록, 구현 모듈이 시작하자마자 던지게 한다
vi.mock('./overflowFitImpl.svelte', () => ({
	overflowFit: () => {
		throw new Error('Failed to fetch dynamically imported module: /x/overflowFitImpl.js');
	}
}));

import { overflowFit } from './overflowFit';

describe('overflowFit 구현 청크 실패 (L-1)', () => {
	it('data-fit-failed를 붙이고 처리되지 않은 거부를 남기지 않는다', async () => {
		const unhandled: unknown[] = [];
		const onRej = (e: PromiseRejectionEvent) => {
			unhandled.push(e.reason);
			e.preventDefault();
		};
		window.addEventListener('unhandledrejection', onRej);
		const node = document.createElement('div');
		document.body.appendChild(node);
		const act = overflowFit(node, { tags: [] } as never);
		await vi.waitFor(() => expect(node.hasAttribute('data-fit-failed')).toBe(true));
		// update/destroy는 구현이 없어도 던지지 않는다
		expect(() => act.update({ tags: ['a'] } as never)).not.toThrow();
		expect(() => act.destroy()).not.toThrow();
		await new Promise((r) => setTimeout(r, 50));
		window.removeEventListener('unhandledrejection', onRej);
		expect(unhandled).toEqual([]);
		node.remove();
	});

	it('이미 지워진 뒤에 실패가 와도 속성을 붙이지 않는다', async () => {
		const node = document.createElement('div');
		const act = overflowFit(node, { tags: [] } as never);
		act.destroy();
		await new Promise((r) => setTimeout(r, 50));
		expect(node.hasAttribute('data-fit-failed')).toBe(false);
	});
});
