/**
 * t512 표 첫 열 고정의 '밀린 상태' 표시. node(또는 그 안의 가로 스크롤 상자)가 옆으로 밀리면
 * 그 상자에 data-scrolled를 켠다 → styles/sticky-col.css 가 고정 칸 오른쪽에 옅은 경계 그림자를 그린다.
 * - scroll은 거품이 일지 않으므로 캡처 단계로 받는다(서버가 만든 리포트 표처럼 안쪽 상자를 모를 때도 동작).
 * - 쓰기는 속성 하나(바뀔 때만), 읽기는 scrollLeft 하나 — 프레임마다 레이아웃을 흔들지 않는다.
 */
function mark(el: Element) {
	if (!(el instanceof HTMLElement)) return;
	const on = Math.abs(el.scrollLeft) > 1;
	if (on !== el.hasAttribute('data-scrolled')) el.toggleAttribute('data-scrolled', on);
}

export function stickyCol(node: HTMLElement) {
	const onScroll = (e: Event) => mark(e.target as Element);
	node.addEventListener('scroll', onScroll, { capture: true, passive: true });
	mark(node);
	return {
		destroy() {
			node.removeEventListener('scroll', onScroll, { capture: true });
		}
	};
}
