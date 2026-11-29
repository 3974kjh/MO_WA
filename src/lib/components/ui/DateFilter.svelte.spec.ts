/** 목록 날짜 필터 (사용자 제보 2026-11-29: 날짜 칸이 빈 네모로만 보임) */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DateFilter from './DateFilter.svelte';

const box = (c: HTMLElement) => c.querySelector('[data-testid="date-filter"]') as HTMLElement;

describe('DateFilter', () => {
	it('빈 상태: 달력 아이콘 + 날짜 선택, 접근성 이름은 날짜로 찾기, 지우기 없음', () => {
		const { container } = render(DateFilter, { value: '', onchange: () => {} });
		const b = box(container);
		expect(b.querySelector('svg')).toBeTruthy();
		expect(b.querySelector('.txt')?.textContent).toBe('날짜 선택');
		const input = b.querySelector('input[type="date"]') as HTMLInputElement;
		expect(input.getAttribute('aria-label')).toBe('날짜로 찾기');
		expect(b.querySelector('[aria-label="날짜 지우기"]')).toBeNull();
		// 네이티브 빈 칸은 보이지 않고 상자 전체를 덮는다(탭 어디서나 선택기)
		const cs = getComputedStyle(input);
		expect(cs.opacity).toBe('0');
		expect(cs.position).toBe('absolute');
		expect(b.getBoundingClientRect().width).toBeGreaterThanOrEqual(132);
		// 보이는 높이는 검색창과 같은 mw-input-group, 누름 영역(네이티브 층)은 44 이상
		expect(input.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	});

	it('고른 상태: 11월 25일 (수) + 선택됨 이름 + 지우기(누름 44)', () => {
		const onchange = vi.fn();
		const { container } = render(DateFilter, { value: '2026-11-25', onchange });
		const b = box(container);
		expect(b.querySelector('.txt')?.textContent).toBe('11월 25일 (수)');
		expect(b.querySelector('input')?.getAttribute('aria-label')).toBe(
			'날짜로 찾기, 11월 25일 선택됨'
		);
		const x = b.querySelector('[aria-label="날짜 지우기"]') as HTMLButtonElement;
		const r = x.getBoundingClientRect();
		expect([r.width, r.height]).toEqual([32, 32]);
		const hit = getComputedStyle(x, '::after');
		expect(hit.inset).toBe('-6px');
		x.click();
		expect(onchange).toHaveBeenCalledWith('');
	});

	it('입력 change는 YYYY-MM-DD로 알린다', () => {
		const onchange = vi.fn();
		const { container } = render(DateFilter, { value: '', onchange });
		const input = box(container).querySelector('input') as HTMLInputElement;
		input.value = '2026-11-04';
		input.dispatchEvent(new Event('change', { bubbles: true }));
		expect(onchange).toHaveBeenCalledWith('2026-11-04');
	});
});
