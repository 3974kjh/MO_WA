import adapter from '@sveltejs/adapter-cloudflare';
import { installDevRouteOmit } from './scripts/prod-omit-dev-routes.mjs';

// CF_PAGES=1 only (Pages Git + `pnpm build`). No-op for dev/tests. See scripts/prod-omit-dev-routes.mjs.
installDevRouteOmit();

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	kit: {
		// B4: src/service-worker.ts(웹 푸시 전용)는 설정 화면 '폰 알림 받기'에서만 직접 등록한다(자동 등록 안 함)
		serviceWorker: { register: false },
		adapter: adapter({
			platformProxy: {
				configPath: 'wrangler.jsonc'
			}
		})
	}
};

export default config;
