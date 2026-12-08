/**
 * §29-7 탭 줄(가로 스크롤 유지): 넘치는 쪽 가장자리에 페이드(data-l·data-r → tab-fade.css)를 띄우고,
 * 현재 탭(aria-current="true")이 보이게 가운데로 민다(처음엔 바로, 탭이 바뀌면 부드럽게 — 동작 줄이기면 바로).
 */
import '$lib/styles/tab-fade.css';

/** 페이드를 켜는 최소 가림 폭(px). 1~2px 넘침에 첫 글자가 흐려지지 않게(§29-R1 M-1). */
export const FADE_MIN = 8;

/** 각 쪽에 가려진 폭이 FADE_MIN 이상일 때만 그쪽 페이드. */
export function fadeEdges(scrollLeft: number, scrollWidth: number, clientWidth: number) {
	const max = Math.max(0, scrollWidth - clientWidth);
	const left = Math.min(Math.max(0, scrollLeft), max);
	return { l: left >= FADE_MIN, r: max - left >= FADE_MIN };
}

export function tabFade(node: HTMLElement) {
	const edges = () => {
		const f = fadeEdges(node.scrollLeft, node.scrollWidth, node.clientWidth);
		node.toggleAttribute('data-l', f.l);
		node.toggleAttribute('data-r', f.r);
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
