/**
 * B16(t571): 카드 목록의 쪽 이동(이전·다음) 뒤 목록 시작점으로 되돌린다.
 * - 스크롤 주체: 목록을 감싼 가장 가까운 세로 스크롤 상자(overflow-y auto·scroll, 넘침 있음), 없으면 창.
 * - 목표: 목록 시작이 스크롤 주체의 scroll-padding-top(창은 html의 68px = 고정 상단바 + 여백) 아래에 오게.
 * - 목록 시작이 이미 그 선 아래에 보이면(위로 밀려 가려지지 않았으면) 움직이지 않는다. 아래로는 내리지 않는다.
 * - prefers-reduced-motion이면 즉시, 아니면 smooth. 포커스는 목록(tabindex=-1)으로, 스크롤은 위 계산만 따른다(preventScroll).
 */

/** 이동 뒤 `nav.to.url.search`와 비교할 수 있게 정규화한 쿼리(인코딩 차이 없앰) */
export function searchOf(href: string): string {
	return new URL(href, location.href).search;
}

/** 목록 시작이 가려진 만큼(px). 0 이하면 이미 보인다 → 움직이지 않음. */
export function hiddenAbove(listTop: number, viewTop: number, pad: number): number {
	const d = viewTop + pad - listTop;
	return d > 1 ? d : 0;
}

function scrollBox(el: HTMLElement): HTMLElement | null {
	for (
		let p = el.parentElement;
		p && p !== document.body && p !== document.documentElement;
		p = p.parentElement
	) {
		const oy = getComputedStyle(p).overflowY;
		if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
	}
	return null;
}

/** 목록 시작으로 되돌리고 포커스를 옮긴다. 움직였으면 true. */
export function revealListTop(list: HTMLElement): boolean {
	const box = scrollBox(list);
	const target = box ?? document.documentElement;
	const pad = parseFloat(getComputedStyle(target).scrollPaddingTop) || 0;
	const viewTop = box ? box.getBoundingClientRect().top + box.clientTop : 0;
	const d = hiddenAbove(list.getBoundingClientRect().top, viewTop, pad);
	list.focus({ preventScroll: true });
	if (!d) return false;
	const behavior: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches
		? 'instant'
		: 'smooth';
	if (box) box.scrollTo({ top: box.scrollTop - d, behavior });
	else window.scrollTo({ top: window.scrollY - d, behavior });
	return true;
}
