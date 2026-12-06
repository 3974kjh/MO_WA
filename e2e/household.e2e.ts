import { expect, test } from '@playwright/test';

/** t502 자산·현금흐름: 로그인 없이는 화면도 저장 액션도 열리지 않는다. */
test.describe('household (자산·현금흐름) access', () => {
	test('unauthenticated deep link goes to login and keeps the path', async ({ page }) => {
		await page.goto('/portfolio/household');
		await expect(page).toHaveURL(/\/login\?next=%2Fportfolio%2Fhousehold$/);
	});

	test('unauthenticated grid save is refused', async ({ request }) => {
		const res = await request.post('/portfolio/household?/saveCells', {
			headers: {
				accept: 'application/json',
				'x-sveltekit-action': 'true',
				origin: 'http://localhost:4173'
			},
			form: {
				cells: JSON.stringify([
					{
						kind: 'balance',
						id: '11111111-1111-4111-8111-111111111111',
						month: '2026-12',
						value: 1
					}
				])
			},
			maxRedirects: 0
		});
		const body = await res.text();
		expect(body).not.toContain('"ok":true');
		expect(res.status() === 200 ? body : 'refused').toMatch(/redirect|refused|login/);
	});
});
