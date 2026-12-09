/**
 * §29 칩 줄 넘침(폭 측정·더보기 버튼·시트/팝오버)을 따로 받아 붙이는 얇은 액션 — 화면 첫 로드 크기를 늘리지 않는다
 * (slideIndicator와 같은 방식). 받기 전(SSR·하이드레이션 전)에는 컴포넌트 CSS의 '한 줄 높이로 자른' 모양이 보인다.
 */
import { lazyImport } from '$lib/lazyImport';
import type { FitOpts } from './overflowFitImpl.svelte';

export type { FitOpts };

const implChunk = lazyImport(() => import('./overflowFitImpl.svelte'));

export function overflowFit(node: HTMLElement, opts: FitOpts) {
	let impl: { update(o: FitOpts): void; destroy(): void } | null = null;
	let dead = false;
	let latest = opts;
	// 화면이 열릴 때 자동으로 받는 청크라 사용자가 시킨 일이 아니다: 실패해도 새로고침하지 않고(silent)
	// 처리되지 않은 거부도 남기지 않는다. 대신 data-fit-failed를 붙여 CSS가 모든 칩에 닿는 모양(가로 밀기)으로 바꾼다.
	implChunk
		.load({ silent: true })
		.then((m) => {
			if (!dead) impl = m.overflowFit(node, latest);
		})
		.catch(() => {
			if (!dead) node.setAttribute('data-fit-failed', '');
		});
	return {
		update(o: FitOpts) {
			latest = o;
			impl?.update(o);
		},
		destroy() {
			dead = true;
			impl?.destroy();
		}
	};
}
