import { describe, expect, it, vi } from 'vitest';
import { SESSION_MARKER_COOKIE, clearSessionMarker, syncSessionMarker } from './auth';

const jar = (has: boolean) => ({
	get: vi.fn((n: string) => (has && n === SESSION_MARKER_COOKIE ? 'abc' : undefined)),
	set: vi.fn(),
	delete: vi.fn()
});

describe('B16-3 M1 세대 표시 쿠키(mowa-sid)', () => {
	it('로그인 상태인데 없으면 무작위 값(사용자 정보 없음, HttpOnly 아님, 세션 쿠키)으로 건다', () => {
		const c = jar(false);
		syncSessionMarker(c as never, true, true);
		expect(c.set).toHaveBeenCalledTimes(1);
		const [name, value, opts] = c.set.mock.calls[0];
		expect(name).toBe('mowa-sid');
		expect(value).toMatch(/^[0-9a-f]{18}$/);
		expect(opts).toEqual({ path: '/', httpOnly: false, sameSite: 'lax', secure: true });
		expect(opts).not.toHaveProperty('maxAge');
	});
	it('이미 있으면 그대로 둔다(요청마다 바뀌지 않음)', () => {
		const c = jar(true);
		syncSessionMarker(c as never, true, false);
		expect(c.set).not.toHaveBeenCalled();
		expect(c.delete).not.toHaveBeenCalled();
	});
	it('비로그인(로그아웃·세션 만료)이면 지운다', () => {
		const c = jar(true);
		syncSessionMarker(c as never, false, false);
		expect(c.delete).toHaveBeenCalledWith('mowa-sid', expect.objectContaining({ path: '/' }));
		const d = jar(false);
		syncSessionMarker(d as never, false, false);
		expect(d.delete).not.toHaveBeenCalled();
	});
	it('clearSessionMarker는 경로 / 로 지운다', () => {
		const c = jar(true);
		clearSessionMarker(c as never, true);
		expect(c.delete).toHaveBeenCalledWith(
			'mowa-sid',
			expect.objectContaining({ path: '/', secure: true })
		);
	});
});
