import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'client',
					browser: {
						enabled: true,
						provider: playwright(),
						instances: [{ browser: 'chromium', headless: true }]
					},
					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**']
				}
			},

			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}', 'scripts/**/*.{test,spec}.{js,ts,mjs}'],
					// *.perf.spec.ts: 부하에 민감한 시간 경보 — 기본 스위트에서 빼고 `pnpm test:perf`로만(리뷰 I-10)
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}', 'src/**/*.perf.spec.ts']
				}
			},
			...(process.env.MOWA_PERF === '1'
				? [
						{
							extends: './vite.config.ts',
							test: {
								name: 'perf',
								environment: 'node',
								include: ['src/**/*.perf.spec.ts'],
								// 한 번 튄 측정은 다시 잰다(최대 2회 더). 그래도 넘으면 실제 회귀로 본다
								retry: 2
							}
						}
					]
				: [])
		]
	}
});
