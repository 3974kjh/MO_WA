/**
 * PPMB-48 날짜 필터: 요약 버튼(네이티브 date input 없음) → 커스텀 달력 창. 범위 고르기, 취소는 그대로, 적용만 반영.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import FilterDate from './FilterDate.svelte';
import { addMonths, todayKst } from './calendar';

/**
 * 모든 대기에 같은 넉넉한 한도(5초)를 준다. 달력 창·일자 칸은 지연 청크라 전체 실행 부하에서 첫 로드가 vi.waitFor 기본 1초를 넘어
 * 플래키했다(B10 L-4·B11 Nit-8). 첫 테스트가 청크를 받아 둔 덕에 나머지가 통과하던 순서 의존도 없앤다 —
 * 어느 테스트가 먼저(또는 혼자) 돌아도 같은 한도다. 조건이 맞으면 바로 반환하므로 한가할 때는 느려지지 않는다.
 */
const waitFor = (fn: () => void, opts: { timeout?: number } = {}) =>
	vi.waitFor(fn, { timeout: 5000, ...opts });
const sheet = () => document.querySelector<HTMLElement>('[data-testid="date-sheet"]');
const btn = (label: string) =>
	document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const day = (d: string) => sheet()!.querySelector<HTMLButtonElement>(`[data-day="${d}"]`)!;

describe('FilterDate', () => {
	it('요약 글 → 달력에서 기간 고르기 → 취소는 그대로, 적용하면 {from,to}', async () => {
		const onapply = vi.fn();
		const { container } = render(FilterDate, { from: '', to: '', onapply });
		expect(container.querySelector('input[type="date"]')).toBeNull();
		const trig = container.querySelector<HTMLButtonElement>('[data-testid="date-filter"]')!;
		expect(trig.textContent?.trim()).toBe('전체 기간');
		trig.click();
		await waitFor(() => expect(sheet()).toBeTruthy());
		await waitFor(() => expect(trig.getAttribute('aria-expanded')).toBe('true'));
		const prev = addMonths(todayKst().slice(0, 7), -1);
		btn('이전 달').click();
		await waitFor(() => expect(day(`${prev}-10`)).toBeTruthy());
		day(`${prev}-10`).click();
		day(`${prev}-20`).click();
		await waitFor(() =>
			expect(day(`${prev}-15`).closest('[role="gridcell"]')!.getAttribute('aria-selected')).toBe(
				'true'
			)
		);
		// 취소: 반영 없음
		btn('취소').click();
		await waitFor(() => expect(trig.getAttribute('aria-expanded')).toBe('false'));
		expect(onapply).not.toHaveBeenCalled();
		// 다시 열면 임시 값은 버려져 있다
		trig.click();
		await waitFor(() => expect(trig.getAttribute('aria-expanded')).toBe('true'));
		expect(sheet()!.querySelector('[role="gridcell"][aria-selected="true"]')).toBeNull();
		btn('이전 달').click();
		await waitFor(() => expect(day(`${prev}-10`)).toBeTruthy());
		day(`${prev}-10`).click();
		day(`${prev}-20`).click();
		btn('적용').click();
		await waitFor(() =>
			expect(onapply).toHaveBeenCalledWith({ from: `${prev}-10`, to: `${prev}-20` })
		);
	});

	it('빠른 범위와 키보드(화살표로 하루 이동, Enter로 고르기), 오늘 이후는 못 고름', async () => {
		const onapply = vi.fn();
		const today = todayKst();
		const { container } = render(FilterDate, { from: today, to: '', onapply });
		const trig = container.querySelector<HTMLButtonElement>('[data-testid="date-filter"]')!;
		trig.click();
		await waitFor(() => expect(trig.getAttribute('aria-expanded')).toBe('true'));
		await waitFor(() => expect(day(today)).toBeTruthy());
		const tomorrowBtn = sheet()!.querySelector<HTMLButtonElement>(
			`[data-day="${new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10)}"]`
		);
		if (tomorrowBtn) expect(tomorrowBtn.disabled).toBe(true);
		sheet()!.querySelector<HTMLButtonElement>('[data-quick="all"]')!.click();
		await waitFor(() =>
			expect(sheet()!.querySelector('[data-quick="all"]')!.getAttribute('aria-pressed')).toBe(
				'true'
			)
		);
		day(today).focus();
		await userEvent.keyboard('{ArrowLeft}');
		const y = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
		await waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe(y));
		await userEvent.keyboard('{Enter}');
		btn('적용').click();
		await waitFor(() => expect(onapply).toHaveBeenCalledWith({ from: y, to: '' }));
	});

	it('PPMB-50 하루 고르기(range=false): 빠른 선택은 오늘만, max로 미래 날짜를 고를 수 있다', async () => {
		const onapply = vi.fn();
		const today = todayKst();
		const nextMonth = addMonths(today.slice(0, 7), 1);
		const { container } = render(FilterDate, {
			from: today,
			to: '',
			range: false,
			max: `${addMonths(today.slice(0, 7), 12)}-01`,
			onapply,
			testid: 'one-date'
		});
		const trig = container.querySelector<HTMLButtonElement>('[data-testid="one-date"]')!;
		trig.click();
		await waitFor(() => expect(trig.getAttribute('aria-expanded')).toBe('true'));
		await waitFor(() => expect(day(today)).toBeTruthy());
		const quick = [...sheet()!.querySelectorAll<HTMLElement>('[data-quick]')].map(
			(b) => b.dataset.quick
		);
		expect(quick).toEqual(['today']);
		btn('다음 달').click();
		await waitFor(() => expect(day(`${nextMonth}-15`)).toBeTruthy());
		expect(day(`${nextMonth}-15`).disabled).toBe(false);
		day(`${nextMonth}-15`).click();
		btn('적용').click();
		await waitFor(() => expect(onapply).toHaveBeenCalledWith({ from: `${nextMonth}-15`, to: '' }));
	});
});
