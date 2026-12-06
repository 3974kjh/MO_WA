import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TreemapChart from './TreemapChart.svelte';

const items = [
	{ label: 'NAVER', value: 600, delta: 12.3 },
	{ label: 'KT', value: 300, delta: -4.5 },
	{ label: 'SGOV', value: 90, delta: 0 },
	{ label: '작은것', value: 10 }
];

describe('TreemapChart', () => {
	it('칸·범례 표가 함께 나오고 합계 100%', async () => {
		const { container } = render(TreemapChart, {
			items,
			ariaLabel: '보유 종목 비중',
			valueKind: 'KRW'
		});
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelectorAll('.tm-cell').length).toBe(4);
		expect(root.querySelectorAll('.leg-table tbody tr').length).toBe(4);
		expect(root.querySelector('.tm-box')?.getAttribute('aria-label')).toContain('NAVER 60.0%');
		expect(root.querySelector('.leg-table thead')).not.toBeNull();
	});
	it('칸을 누르면 상세가 보이고 다른 칸을 누르면 바뀐다. 수익률 색: 상승 빨강·하락 파랑 클래스', async () => {
		const { container } = render(TreemapChart, { items, ariaLabel: '비중' });
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelectorAll('.tm-cell').length).toBe(4);
		const detail = root.querySelector('.tm-detail') as HTMLElement;
		expect(detail.textContent).toContain('누르면');
		(root.querySelectorAll('.tm-cell')[0] as HTMLElement).click();
		await expect.poll(() => detail.textContent).toContain('NAVER');
		expect(detail.querySelector('.mw-up')?.textContent).toBe('+12.3%');
		(root.querySelectorAll('.tm-cell')[1] as HTMLElement).click();
		await expect.poll(() => detail.querySelector('.mw-down')?.textContent).toBe('−4.5%');
	});
	it('수익률이 하나도 없으면 수익률 열이 없다. 빈 데이터는 안내만', async () => {
		const a = render(TreemapChart, { items: [{ label: 'A', value: 1 }], ariaLabel: '비중' });
		expect((a.container as HTMLElement).querySelectorAll('.leg-table th[scope=col]').length).toBe(
			2
		);
		const b = render(TreemapChart, { items: [{ label: 'A', value: 0 }], ariaLabel: '비중' });
		const root = b.container as HTMLElement;
		expect(root.querySelector('.tm-box')).toBeNull();
		expect(root.textContent).toContain('표시할 비중이 없습니다');
	});
	it('칸이 작으면 글자를 줄인다: 가장 작은 칸은 이름이 없다', async () => {
		const { container } = render(TreemapChart, { items, ariaLabel: '비중' });
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelectorAll('.tm-cell').length).toBe(4);
		const cells = root.querySelectorAll('.tm-cell');
		expect(cells[0].querySelector('.nm')).not.toBeNull();
		expect(cells[3].querySelector('.nm')).toBeNull();
	});
	it('범례 이름을 눌러도 그 칸이 골라진다(아주 작은 칸 대신)', async () => {
		const tiny = [
			{ label: '큰것', value: 990 },
			{ label: '아주작은것', value: 10 }
		];
		const { container } = render(TreemapChart, {
			items: tiny,
			ariaLabel: '비중',
			valueKind: 'KRW'
		});
		const root = container as HTMLElement;
		await expect.poll(() => root.querySelectorAll('.leg-btn').length).toBe(2);
		const btn = root.querySelectorAll('.leg-btn')[1] as HTMLButtonElement;
		btn.click();
		await expect.poll(() => root.querySelector('.tm-detail')?.textContent).toContain('아주작은것');
		expect(btn.getAttribute('aria-pressed')).toBe('true');
		expect(root.querySelectorAll('.tm-cell')[1].classList.contains('on')).toBe(true);
	});
});
