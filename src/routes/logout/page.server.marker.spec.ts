import { describe, expect, it, vi } from 'vitest';
import { actions } from './+page.server';

describe('로그아웃은 세대 표시 쿠키도 지운다(B16-3 M1)', () => {
	it('signOut 뒤 mowa-sid 삭제, /login으로', async () => {
		const signOut = vi.fn(async () => ({}));
		const cookies = { delete: vi.fn() };
		const run = actions.default({
			locals: { supabase: { auth: { signOut } } },
			cookies,
			url: new URL('https://x.example/logout')
		} as never);
		await expect(run).rejects.toMatchObject({ status: 303, location: '/login' });
		expect(signOut).toHaveBeenCalled();
		expect(cookies.delete).toHaveBeenCalledWith('mowa-sid', expect.objectContaining({ path: '/' }));
	});
});
