/**
 * t482 탭 활성 표시 미끄럼(slideIndicatorImpl)을 따로 받아 붙이는 얇은 액션 — 화면 첫 로드 크기를 늘리지 않는다.
 * 받기 전에는 각 항목의 원래 활성 스타일(밑줄·배경)이 그대로 보인다.
 */
export type { SlideKind } from './slideIndicatorImpl';
import type { SlideKind } from './slideIndicatorImpl';

export function slideIndicator(node: HTMLElement, kind: SlideKind = 'pill') {
	let impl: { update(): void; destroy(): void } | null = null;
	let dead = false;
	void import('./slideIndicatorImpl').then((m) => {
		if (!dead) impl = m.slideIndicator(node, kind);
	});
	return {
		update: () => impl?.update(),
		destroy() {
			dead = true;
			impl?.destroy();
		}
	};
}
