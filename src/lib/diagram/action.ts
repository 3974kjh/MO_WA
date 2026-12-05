/**
 * Svelte 액션: 화면 컴포넌트(원칙·종목 화면)에 흐름도를 그린다(t479). 서버 렌더에는 칸(글 제목)만 나오고
 * 그림은 마운트 뒤 브라우저에서만 그린다(SSR CPU 0). 쓰는 쪽 요소에 class="dg-fig"를 준다.
 * 배치·그리기 코드는 import()로 지연 로드한다(그 화면의 첫 JS 크기에 넣지 않음).
 */
import type { ChainNode, FlowItem } from './layout';

export type DiagramParam =
	| { kind: 'flow'; items: FlowItem[]; title: string }
	| { kind: 'chain'; items: ChainNode[]; title: string; accent?: number };

export function diagram(node: HTMLElement, p: DiagramParam) {
	let off: (() => void) | null = null;
	let cur = p;
	let dead = false;
	const run = () =>
		import('./mountParam').then(({ mount }) => {
			if (dead) return;
			off?.();
			node.querySelector(':scope > svg.dg')?.remove();
			off = mount(node, cur);
		});
	void run();
	return {
		update(next: DiagramParam) {
			cur = next;
			void run();
		},
		destroy() {
			dead = true;
			off?.();
		}
	};
}
