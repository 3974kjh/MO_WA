/** t479 diagram 액션(화면 컴포넌트용): 지연 로드 뒤 칸 폭으로 그리고, 바뀌면 다시 그리고, 없어지면 관찰을 끊는다 */
import { describe, expect, it } from 'vitest';
import { diagram } from './action';

const until = async (ok: () => boolean) => {
	for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

describe('diagram 액션', () => {
	it('흐름도·가로 흐름을 칸 폭으로 그린다(가로 넘침 없음), update로 바뀐다', async () => {
		const host = document.createElement('figure');
		host.className = 'dg-fig';
		host.style.width = '360px';
		document.body.appendChild(host);
		const a = diagram(host, {
			kind: 'flow',
			title: '회차 집행',
			items: [
				{ kind: 'step', title: '예정일', n: 1 },
				{ kind: 'decision', title: '조건?', branches: [{ label: '예', title: '매수' }] }
			]
		});
		await until(() => !!host.querySelector('svg.dg'));
		const svg = host.querySelector('svg.dg')!;
		expect(svg.querySelector('title')!.textContent).toBe('회차 집행');
		expect(svg.querySelector('desc')!.textContent).toContain(
			'1. 예정일 → 분기 「조건?」: 예 → 매수'
		);
		expect(svg.getBoundingClientRect().width).toBeLessThanOrEqual(host.clientWidth);
		expect(document.getElementById('dg-css')).not.toBeNull();
		a.update({
			kind: 'chain',
			title: '단계',
			items: ['1차', { title: '2차', sub: '조건' }],
			accent: 0
		});
		await until(() => host.querySelector('svg.dg') !== svg);
		const next = host.querySelectorAll('svg.dg');
		expect(next).toHaveLength(1);
		expect(next[0].querySelectorAll('.dg-n.ac')).toHaveLength(1);
		expect(next[0].querySelector('desc')!.textContent).toBe('흐름도: 2개 마디, 1차 → 2차 — 조건');
		a.destroy();
		host.remove();
	});
});
