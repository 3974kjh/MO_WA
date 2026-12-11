import { expect, test } from '@playwright/test';

/**
 * B16-3 M1: 화면 보관의 '같은 세션' 확인은 세대 표시 쿠키(mowa-sid)로 한다.
 * 미리보기 빌드는 인증·DB가 없어 실제 로그인 두 탭 시나리오는 못 돌린다(그 부분은 브라우저 vitest pageCache.svelte.spec의 M1 묶음).
 * 여기서는 서버·쿠키 계약을 실제 브라우저로 확인한다: 비로그인 요청은 표시를 지우고, 같은 컨텍스트의 다른 탭도 즉시 그 변화를 본다.
 */
test.describe('page cache session marker (B16-3 M1)', () => {
	test('비로그인 응답은 mowa-sid를 지우고, 같은 세션의 다른 탭도 바로 그 변화를 본다', async ({
		context,
		baseURL
	}) => {
		await context.addCookies([{ name: 'mowa-sid', value: 'stale1', url: baseURL! }]);
		const tab1 = await context.newPage();
		const tab2 = await context.newPage();
		await tab1.goto('/login');
		// /login 문서는 시작할 때 이 탭의 화면 보관(sessionStorage 'mowa-pc*')을 비운다
		await tab1.evaluate(() => sessionStorage.setItem('mowa-pc:x|/assets/__data.json', 'A'));
		await tab1.reload();
		expect(
			await tab1.evaluate(() => sessionStorage.getItem('mowa-pc:x|/assets/__data.json'))
		).toBeNull();

		// (/login 응답도 표시를 지웠으므로) 다시 '로그인 중' 표시를 건 뒤 탭2 시나리오
		await context.addCookies([{ name: 'mowa-sid', value: 'stale2', url: baseURL! }]);
		expect(await tab1.evaluate(() => document.cookie.includes('mowa-sid=stale2'))).toBe(true);
		// 탭2가 보호 화면에 갔다가(세션 없음 = 로그아웃 상태) 로그인으로 → 서버가 표시를 지운다
		await tab2.goto('/assets');
		await expect(tab2).toHaveURL(/\/login\?next=%2Fassets$/);
		expect((await context.cookies()).find((c) => c.name === 'mowa-sid')).toBeUndefined();
		// 탭1(아무 요청 없이)도 같은 출처 쿠키 변화를 바로 본다 → 보관분 replay 불가
		expect(await tab1.evaluate(() => document.cookie.includes('mowa-sid='))).toBe(false);
	});
});
