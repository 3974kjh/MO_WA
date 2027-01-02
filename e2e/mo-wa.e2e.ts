import { expect, test } from '@playwright/test';

/** Matches @supabase/ssr default: sb-<first label of project URL hostname>-auth-token */
const SUPABASE_COOKIE_NAME = 'sb-testproject-auth-token';

function forgedBase64SessionCookieValue() {
	const session = {
		access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.forged.signature',
		token_type: 'bearer',
		expires_in: 3600,
		expires_at: Math.floor(Date.now() / 1000) + 3600,
		refresh_token: 'forged-refresh-token',
		user: {
			id: '00000000-0000-4000-8000-000000000099',
			aud: 'authenticated',
			role: 'authenticated',
			email: 'forged@example.com'
		}
	};
	return `base64-${Buffer.from(JSON.stringify(session), 'utf8').toString('base64url')}`;
}

test.describe('MO_WA auth and dashboard shell', () => {
	test('redirects unauthenticated users to login', async ({ page }) => {
		await page.goto('/');
		await expect(page).toHaveURL(/\/login$/);
		await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
	});

	test('t497: unauthenticated deep link keeps its path as next; manifest starts at home', async ({
		page,
		request
	}) => {
		await page.goto('/journal?kind=buy');
		await expect(page).toHaveURL(/\/login\?next=%2Fjournal%3Fkind%3Dbuy$/);
		const manifest = await (await request.get('/site.webmanifest')).json();
		expect(manifest.start_url).toBe('/');
	});

	test('t501: installed app (display-mode standalone) launched at a saved map-tab URL lands on home', async ({
		context
	}) => {
		await context.addInitScript(() => {
			const real = window.matchMedia.bind(window);
			window.matchMedia = (q: string) =>
				q.includes('(display-mode: standalone)')
					? ({ matches: true, media: q } as MediaQueryList)
					: real(q);
		});
		const app = await context.newPage();
		await app.goto('/realestate?tab=map');
		// 가드가 '/'로 바꾸고, 비로그인이라 '/'는 next 없이 /login
		await expect(app).toHaveURL(/\/login$/);
		expect(await app.evaluate(() => sessionStorage.getItem('mowa-launched'))).toBe('1');
		// 같은 세션 안의 이동은 그대로(딥링크 next 유지)
		await app.goto('/journal?kind=buy');
		await expect(app).toHaveURL(/\/login\?next=%2Fjournal%3Fkind%3Dbuy$/);
	});

	test('forged auth cookie cannot enter a protected page (BE-02)', async ({ page, context }) => {
		await context.addCookies([
			{
				name: SUPABASE_COOKIE_NAME,
				value: forgedBase64SessionCookieValue(),
				url: 'http://localhost:4173/'
			}
		]);

		const response = await page.goto('/');
		const status = response?.status() ?? 0;
		const onLogin = /\/login$/.test(page.url());

		// Must not render the authenticated landing (HF-1). testid is landing-only;
		// '로그아웃' must also be absent so a forged cookie cannot look signed-in.
		await expect(page.getByTestId('mo-wa-authenticated-landing')).toHaveCount(0);
		await expect(page.getByRole('button', { name: '로그아웃' })).toHaveCount(0);

		// getUser() 401 → login redirect; unreachable Auth → 503 (L-2). Neither grants access.
		expect(onLogin || status === 503).toBe(true);
		if (onLogin) {
			await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
		}
	});

	test('login page shows email and password fields', async ({ page }) => {
		await page.goto('/login');
		await expect(page.getByLabel('이메일', { exact: true })).toBeVisible();
		await expect(page.getByLabel('비밀번호', { exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: '로그인' })).toBeVisible();
		await expect(page.getByTestId('scroll-top')).toHaveCount(0);
	});
});
