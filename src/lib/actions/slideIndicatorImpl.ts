/**
 * t482 탭 활성 표시가 미끄러지며 옮겨 가는 액션. 컨테이너 안 활성 항목(aria-pressed/aria-current/aria-selected/data-active)을
 * 찾아 표시 하나(span.mw-ind)를 그 자리로 transform으로 옮긴다(레이아웃 흔들림 없음).
 * - kind 'pill': 항목 크기 그대로의 배경(세그먼트). 'bar': 아래쪽 막대(탭 줄).
 * - 처음 자리 잡을 때는 전환 없이, 그다음부터 --mw-dur-2로 움직인다. 동작 줄이기면 전역 규칙으로 바로 옮겨진다.
 * - 활성 항목이 없으면 표시를 숨긴다. 서버 렌더·하이드레이션 전에는 표시가 없고 각 항목의 원래 활성 스타일이 보인다
 *   (컨테이너에 data-ind="pill|bar"가 붙으면 indicator.css가 항목 배경·밑줄을 끄고 표시를 쓴다).
 */
import '$lib/styles/indicator.css';

export type SlideKind = 'pill' | 'bar';

const ACTIVE =
	':scope > [aria-pressed="true"], :scope > [aria-current="page"], :scope > [aria-current="true"], :scope > [aria-selected="true"], :scope > [data-active="true"]';

export function slideIndicator(node: HTMLElement, kind: SlideKind = 'pill') {
	const ind = node.ownerDocument.createElement('span');
	ind.className = `mw-ind mw-ind-${kind}`;
	ind.setAttribute('aria-hidden', 'true');
	node.appendChild(ind);
	let placed = false;
	let raf = 0;

	function place() {
		raf = 0;
		const a = node.querySelector<HTMLElement>(ACTIVE);
		if (!a || a.offsetWidth === 0) {
			ind.style.opacity = '0';
			return;
		}
		const x = a.offsetLeft;
		const y = a.offsetTop;
		const w = a.offsetWidth;
		const h = a.offsetHeight;
		if (!placed) ind.style.transition = 'none';
		// transform·opacity만 움직인다: 막대는 1px 너비를 scaleX로 늘리고, 알약은 너비는 바로·자리는 translate로
		if (kind === 'pill') {
			ind.style.width = `${w}px`;
			ind.style.height = `${h}px`;
			ind.style.transform = `translate(${x}px, ${y}px)`;
		} else {
			ind.style.transform = `translateX(${x}px) scaleX(${w})`;
		}
		ind.style.opacity = '1';
		if (!placed) {
			void ind.offsetWidth; // 첫 자리는 전환 없이
			ind.style.transition = '';
			placed = true;
			node.dataset.ind = kind;
		}
	}
	const schedule = () => {
		if (!raf) raf = requestAnimationFrame(place);
	};
	const mo = new MutationObserver(schedule);
	mo.observe(node, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ['aria-pressed', 'aria-current', 'aria-selected', 'data-active']
	});
	const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
	ro?.observe(node);
	place();
	return {
		update: schedule,
		destroy() {
			mo.disconnect();
			ro?.disconnect();
			if (raf) cancelAnimationFrame(raf);
			ind.remove();
			delete node.dataset.ind;
		}
	};
}
