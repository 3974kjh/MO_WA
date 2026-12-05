/** 흐름도 액션 몸체(지연 로드 덩어리, t479). ./action.ts가 import()로 불러 화면 첫 JS에 넣지 않는다 */
import { describeFlow, layoutChain, layoutFlow } from './layout';
import { mountDiagram } from './svg';
import type { DiagramParam } from './action';

export function mount(node: HTMLElement, p: DiagramParam): () => void {
	if (p.kind === 'flow')
		return mountDiagram(node, (w) => layoutFlow(p.items, w), {
			title: p.title,
			desc: `흐름도: ${describeFlow(p.items)}`
		});
	const text = p.items.map((it) =>
		typeof it === 'string' ? it : it.sub ? `${it.title} — ${it.sub}` : it.title
	);
	return mountDiagram(node, (w) => layoutChain(p.items, w, p.accent), {
		title: p.title,
		desc: `흐름도: ${text.length}개 마디, ${text.join(' → ')}`
	});
}
