import { expect, test } from '@playwright/test';

/**
 * 묶음 5: 브리핑 상세 주소 세 가지(예전 일간 · 날짜형 slug · 주간)가 모두 실제 라우트로 존재하고
 * 로그인 보호를 받는지(404·500이 아니라 로그인으로) 확인한다. 로그인 뒤 목록→상세 이동은
 * 미리보기 빌드에 실제 인증·DB가 없어 여기서 돌리지 않는다 — 컴포넌트·load 테스트와 QA 스크립트가 맡는다.
 */
const paths = [
	'/briefings/2026-11-27',
	'/briefings/2026-11-30/daily-2026-11-30',
	'/briefings/2026-11-29/weekly-2026-w48'
];

test.describe('briefing detail routes (bundle 5)', () => {
	for (const p of paths) {
		test(`${p} is protected and routed to login`, async ({ page }) => {
			const res = await page.goto(p);
			expect(res?.status() ?? 0).toBeLessThan(400);
			await expect(page).toHaveURL(/\/login(\?|$)/);
		});
	}
});
