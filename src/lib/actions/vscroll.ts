/**
 * t486 내부 스크롤 상자 액션(얇은 껍데기). 높이 제한·스크롤은 CSS(styles/scroll.css)가 바로 하고,
 * 페이드·tabindex·role·aria-label은 vscrollImpl을 따로 받아 붙인다(화면 첫 로드 크기를 늘리지 않음).
 */
export function vscroll(node: HTMLElement, label: string) {
	let impl: { update(next: string): void; destroy(): void } | null = null;
	let dead = false;
	let lab = label;
	node.setAttribute('aria-label', label);
	void import('./vscrollImpl').then((m) => {
		if (!dead) impl = m.vscroll(node, lab);
	});
	return {
		update(next: string) {
			lab = next;
			impl?.update(next);
		},
		destroy() {
			dead = true;
			impl?.destroy();
		}
	};
}
