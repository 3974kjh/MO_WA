/**
 * t486 내부 스크롤 상자 액션. 스크롤러(node)에 붙이면
 *  - 부모(.mw-sbx)에 data-top / data-bot(위·아래로 더 볼 내용 있음)을 켜고 끈다 → 페이드 표시
 *  - 안에 thead가 있으면 그 높이를 --sbx-head로 부모에 적는다(위 페이드가 머리 아래에서 시작)
 *  - 넘칠 때만 tabindex=0(키보드 스크롤), role=region + aria-label
 */
export function vscroll(node: HTMLElement, label: string) {
	const host = node.parentElement;
	let lab = label;
	const sync = () => {
		const {
			scrollTop: t,
			scrollHeight: sh,
			clientHeight: ch,
			scrollWidth: sw,
			clientWidth: cw
		} = node;
		const overY = sh - ch > 1;
		const over = overY || sw - cw > 1;
		if (host) {
			host.toggleAttribute('data-top', overY && t > 1);
			host.toggleAttribute('data-bot', overY && t + ch < sh - 1);
			// §30 P0-4: 가로로 더 있으면 오른쪽 페이드, 왼쪽으로 밀었으면 왼쪽 페이드(끝에서는 숨김)
			const l = Math.abs(node.scrollLeft);
			host.toggleAttribute('data-right', sw - cw > 1 && l + cw < sw - 1);
			host.toggleAttribute('data-left', sw - cw > 1 && l > 1);
			// §30-R1: 고정 첫 열의 실제 너비를 재서 왼쪽 페이드가 그 오른쪽에서 시작하게
			const st = getComputedStyle(host).getPropertyValue('--sbx-stick-w').trim()
				? node.querySelector<HTMLElement>('tbody th')
				: null;
			if (st) host.style.setProperty('--sbx-stick-w', st.offsetWidth + 'px');
			const th = node.querySelector('thead');
			host.style.setProperty(
				'--sbx-head',
				th ? `${(th as HTMLElement).offsetHeight + 1}px` : '1px'
			);
		}
		node.setAttribute('role', 'region');
		node.setAttribute('aria-label', lab);
		if (over) node.tabIndex = 0;
		else node.removeAttribute('tabindex');
		node.toggleAttribute('data-overflow', overY);
	};
	sync();
	node.addEventListener('scroll', sync, { passive: true });
	const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
	ro?.observe(node);
	if (node.firstElementChild) ro?.observe(node.firstElementChild);
	const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(sync);
	mo?.observe(node, { childList: true, subtree: true });
	return {
		update(next: string) {
			lab = next;
			sync();
		},
		destroy() {
			node.removeEventListener('scroll', sync);
			ro?.disconnect();
			mo?.disconnect();
		}
	};
}
