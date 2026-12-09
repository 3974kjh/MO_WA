/** B5: 매도 일지 평균 단가 칸 — 매도에서만 보이고, 보유 평균 단가를 기본으로 넣고, 저장 본문에 실린다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

import JournalForm from './JournalForm.svelte';

const INST = [
	{
		id: 'i1',
		ticker: '005930',
		name: '삼성전자',
		market: 'KRX',
		asset_type: 'stock',
		archived: false
	}
];
const REF = {
	instrument: { id: 'i1', ticker: '005930', name: '삼성전자', currency: 'KRW' },
	holding: {
		status: 'holding',
		qty: 10,
		avg_price: 70500,
		breakeven: null,
		trigger_price: null,
		trigger_direction: 'below',
		currency: 'KRW',
		base_at: null
	},
	quote: null,
	plan: null,
	buyPlan: null,
	body: null,
	targets: [],
	principles: null,
	journal: { items: [], total: 0 },
	reports: [],
	failed: []
};

let posted: FormData | null = null;
const realFetch = globalThis.fetch;
beforeEach(() => {
	posted = null;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
		if (url.includes('/journal/ref')) return new Response(JSON.stringify(REF));
		if (url.includes('/journal?/')) {
			posted = init?.body as FormData;
			return new Response(
				JSON.stringify({ type: 'success', status: 200, data: { id: 'x', trade: true } })
			);
		}
		return new Response('{}', { status: 404 });
	}) as typeof fetch;
});
afterEach(() => {
	globalThis.fetch = realFetch;
});

const item = (over: Record<string, unknown> = {}) =>
	({
		id: 'j1',
		entry_date: '2026-12-01',
		kind: 'sell',
		state: 'done',
		title: '매도',
		tickers: ['005930'],
		instrument_id: 'i1',
		instrument_ticker: '005930',
		instrument_name: '삼성전자',
		instrument_asset_type: 'stock',
		price: 80000,
		qty: 3,
		avg_price: null,
		breakeven: null,
		currency: 'KRW',
		memo_md: null,
		source_url: null,
		report_id: null,
		bot: null,
		...over
	}) as never;

const props = (over: Record<string, unknown> = {}) => ({
	instruments: INST as never,
	reports: [],
	today: '2026-12-09',
	onsaved: () => {},
	formId: 'f',
	...over
});
const avgInput = (root: Element) => root.querySelector<HTMLInputElement>('input[name="avg_price"]');

describe('JournalForm 평균 단가(B5)', () => {
	it('매도 일지에만 평균 단가 칸이 보인다', async () => {
		const sell = render(JournalForm, props({ item: item() }));
		expect(avgInput(sell.container)).not.toBeNull();
		sell.unmount();
		const buy = render(JournalForm, props({ item: item({ kind: 'buy' }) }));
		expect(avgInput(buy.container)).toBeNull();
	});

	it('수정: 값이 비어 있으면 경고만(저장 막지 않음), 저절로 채우지 않지만 [넣기] 단추가 보유 평균 단가를 넣는다', async () => {
		const { container } = render(JournalForm, props({ item: item() }));
		await expect
			.poll(() => container.querySelector('[data-rule="R-VAL-J09"]')?.textContent)
			.toContain('평균 단가가 없으면');
		expect(avgInput(container)!.value).toBe('');
		const btn = await vi.waitFor(() => {
			const b = [...container.querySelectorAll('button')].find((x) =>
				x.textContent?.includes('보유 평균 단가')
			);
			if (!b) throw new Error('no fill button yet');
			return b;
		});
		btn.click();
		flushSync();
		expect(avgInput(container)!.value).toBe('70500');
		expect(container.querySelector('[data-rule="R-VAL-J09"]')).toBeNull();
	});

	it('수정: 이미 값이 있으면 그대로 보이고 덮어쓰지 않는다', async () => {
		const { container } = render(JournalForm, props({ item: item({ avg_price: 65000.5 }) }));
		expect(avgInput(container)!.value).toBe('65000.5');
		await new Promise((r) => setTimeout(r, 50));
		expect(avgInput(container)!.value).toBe('65000.5');
	});

	it('저장 본문에 avg_price가 실린다(기존 값 보존)', async () => {
		const { container } = render(JournalForm, props({ item: item({ avg_price: 65000.5 }) }));
		const form = container.querySelector('form')!;
		form.requestSubmit();
		await expect.poll(() => posted).not.toBeNull();
		expect(posted!.get('avg_price')).toBe('65000.5');
		expect(posted!.get('kind')).toBe('sell');
	});

	it('0 이하·글자는 오류 문구, 저장 요청을 보내지 않는다', async () => {
		const { container } = render(JournalForm, props({ item: item({ avg_price: 65000 }) }));
		const input = avgInput(container)!;
		input.value = '-5';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		container.querySelector('form')!.requestSubmit();
		await expect
			.poll(() => container.querySelector('.err[data-rule="R-VAL-J05"]')?.textContent)
			.toContain('평균 단가는 0보다 큰 숫자');
		expect(posted).toBeNull();
	});

	describe('새 매도 일지의 기본값', () => {
		async function pickInstrument() {
			const testid = 'journal-instrument';
			(document.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
			await vi.waitFor(() =>
				expect(
					document.querySelector(`[data-testid="${testid}-sheet"] [role="radio"]`)
				).not.toBeNull()
			);
			const opt = [
				...document.querySelectorAll(`[data-testid="${testid}-sheet"] [role="radio"]`)
			].find((o) => o.textContent?.includes('삼성전자')) as HTMLButtonElement;
			opt.click();
			flushSync();
			(document.querySelector('[data-testid="picker-apply"]') as HTMLButtonElement).click();
			await vi.waitFor(() =>
				expect(
					document.querySelector(`[data-testid="${testid}-sheet"]`)?.closest('.sheet.open')
				).toBeFalsy()
			);
			flushSync();
		}
		const kindChip = (root: Element, k: string) =>
			root.querySelector<HTMLButtonElement>(`[data-field="kind"] [data-value="${k}"]`)!;

		it('매도 + 종목을 고르면 보유 평균 단가가 기본으로 들어가고 안내가 보인다. 고치면 다시 덮지 않는다', async () => {
			const { container } = render(JournalForm, props());
			expect(avgInput(container)).toBeNull(); // 기본 구분(생각)에는 없음
			kindChip(container, 'sell').click();
			flushSync();
			expect(avgInput(container)).not.toBeNull();
			await pickInstrument();
			await expect.poll(() => avgInput(container)!.value).toBe('70500');
			expect(container.querySelector('[role="status"].noted')?.textContent).toContain('70,500');
			expect(container.querySelector('[data-rule="R-VAL-J09"]')).toBeNull();
			// 사용자가 지우고 직접 입력하면 그 값을 쓴다
			const input = avgInput(container)!;
			input.value = '';
			input.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			await new Promise((r) => setTimeout(r, 50));
			expect(avgInput(container)!.value).toBe('');
			expect(container.querySelector('[data-rule="R-VAL-J09"]')).not.toBeNull();
		});

		it('통화가 보유 통화와 다르면(달러로 고름) 기본값을 넣지 않는다', async () => {
			const { container } = render(JournalForm, props());
			kindChip(container, 'sell').click();
			flushSync();
			container
				.querySelector<HTMLButtonElement>('[data-field="currency"] [data-value="USD"]')!
				.click();
			flushSync();
			await pickInstrument();
			await new Promise((r) => setTimeout(r, 80));
			expect(avgInput(container)!.value).toBe('');
		});
	});
});
