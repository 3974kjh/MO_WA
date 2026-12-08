/**
 * §29 칩 줄 넘침(폭 측정·더보기 버튼·시트/팝오버)을 따로 받아 붙이는 얇은 액션 — 화면 첫 로드 크기를 늘리지 않는다
 * (slideIndicator와 같은 방식). 받기 전(SSR·하이드레이션 전)에는 컴포넌트 CSS의 '한 줄 높이로 자른' 모양이 보인다.
 */
import type { FitOpts } from './overflowFitImpl.svelte';

export type { FitOpts };

export function overflowFit(node: HTMLElement, opts: FitOpts) {
	let impl: { update(o: FitOpts): void; destroy(): void } | null = null;
	let dead = false;
	let latest = opts;
	void import('./overflowFitImpl.svelte').then((m) => {
		if (!dead) impl = m.overflowFit(node, latest);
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
