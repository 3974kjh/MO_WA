/**
 * §29-7 탭 줄(가로 스크롤 유지): 넘치는 쪽 가장자리에 페이드(data-l·data-r → tab-fade.css)를 띄우고,
 * 현재 탭(aria-current="true")이 보이게 가운데로 민다(처음엔 바로, 탭이 바뀌면 부드럽게 — 동작 줄이기면 바로).
 */
import '$lib/styles/tab-fade.css';

export function tabFade(node: HTMLElement) {
	const edges = () => {
		const max = node.scrollWidth - node.clientWidth;
		node.toggleAttribute('data-l', node.scrollLeft > 1);
		node.toggleAttribute('data-r', node.scrollLeft < max - 1);
	};
	const center = (smooth: boolean) => {
		const a = node.querySelector<HTMLElement>('[aria-current="true"]');
		if (a)
			node.scrollTo({
				left: a.offsetLeft - (node.clientWidth - a.offsetWidth) / 2,
				behavior:
					smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto'
			});
		edges();
	};
	node.addEventListener('scroll', edges, { passive: true });
	const ro = new ResizeObserver(() => center(false));
	ro.observe(node);
	const mo = new MutationObserver(() => center(true));
	mo.observe(node, { attributes: true, attributeFilter: ['aria-current'], subtree: true });
	center(false);
	return {
		destroy() {
			node.removeEventListener('scroll', edges);
			ro.disconnect();
			mo.disconnect();
		}
	};
}
