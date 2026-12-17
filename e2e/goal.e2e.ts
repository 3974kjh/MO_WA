import { expect, test } from '@playwright/test';

/** 목표 전략 G1: 로그인 없이는 화면이 열리지 않고, 로그인 뒤 돌아올 경로를 지킨다. */
test.describe('goal (목표 전략) access', () => {
	test('unauthenticated deep link goes to login and keeps the path', async ({ page }) => {
		await page.goto('/goal');
		await expect(page).toHaveURL(/\/login\?next=%2Fgoal$/);
	});
});
