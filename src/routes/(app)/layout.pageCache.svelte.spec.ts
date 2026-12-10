/** B16-3: (app) 레이아웃이 로그인 사용자를 화면 보관 모듈(지연 로드)에 알린다. 사용자가 바뀌면 다시 알린다. */
import '../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const m = vi.hoisted(() => ({ start: vi.fn(), bindUser: vi.fn() }));
vi.mock('$lib/cache/pageCache', () => m);
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/'), data: {} },
	navigating: { from: null, to: null, type: null }
}));

import Layout from './+layout.svelte';

afterEach(() => vi.unstubAllGlobals());

describe('(app) 레이아웃 화면 보관 연결', () => {
	it('마운트하면 보관을 켜고 현재 사용자를 알린다', async () => {
		vi.stubGlobal('requestIdleCallback', () => 0);
		render(Layout, {
			data: { user: null, pendingCount: 0, userEmail: 'a@example.com' },
			children: (() => {}) as never
		});
		await vi.waitFor(() => expect(m.bindUser).toHaveBeenCalledWith('a@example.com'));
		expect(m.start).toHaveBeenCalled();
	});
});
