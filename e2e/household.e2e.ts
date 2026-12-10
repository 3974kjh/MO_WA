import { expect, test } from '@playwright/test';

/** t502 자산·현금흐름: 로그인 없이는 화면도 저장 액션도 열리지 않는다. */
test.describe('household (자산·현금흐름) access', () => {
	test('unauthenticated deep link goes to login and keeps the path', async ({ page }) => {
		await page.goto('/assets');
		await expect(page).toHaveURL(/\/login\?next=%2Fassets$/);
	});

	test('B16 t576: 옛 주소 /portfolio/household는 쿼리를 지켜 /assets로 영구 이동(그 뒤 로그인 확인)', async ({
		page,
		request
	}) => {
		const res = await request.get('/portfolio/household?m=2026-11', { maxRedirects: 0 });
		expect(res.status()).toBe(308);
		expect(res.headers().location).toBe('/assets?m=2026-11');
		await page.goto('/portfolio/household?m=2026-11');
		await expect(page).toHaveURL(/\/login\?next=%2Fassets%3Fm%3D2026-11$/);
	});

	test('B16 t576: 옛 주소로 보낸 저장 POST도 새 주소로 308(데이터를 읽지 않고 이동만)', async ({
		request
	}) => {
		const res = await request.post('/portfolio/household?/saveCells', {
			form: { cells: '[]' },
			headers: { origin: 'http://localhost:4173' },
			maxRedirects: 0
		});
		expect(res.status()).toBe(308);
		expect(res.headers().location).toBe('/assets?/saveCells');
	});

	test('unauthenticated grid save is refused', async ({ request }) => {
		const res = await request.post('/assets?/saveCells', {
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
