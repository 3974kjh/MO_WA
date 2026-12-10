/** B5: 매도 일지 평균 단가 칸 — 매도에서만 보이고, 보유 평균 단가를 기본으로 넣고, 저장 본문에 실린다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';
import { userEvent } from 'vitest/browser';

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
	},
	{
		id: 'nv',
		ticker: '035420',
		name: 'NAVER',
		market: 'KRX',
		asset_type: 'stock',
		archived: false
	},
	{
		id: 'hx',
		ticker: '000660',
		name: 'SK하이닉스',
		market: 'KRX',
		asset_type: 'stock',
		archived: false
	},
	{
		id: 'gg',
		ticker: 'GOOGL',
		name: '알파벳',
		market: 'NASDAQ',
		asset_type: 'stock',
		archived: false
	},
	{
		id: 'nh',
		ticker: '035720',
		name: '카카오',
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

/** B5 리뷰 M-2: 종목마다 다른 보유 평균 단가(카카오는 보유 없음) */
const refFor = (id: string) => {
	const meta: Record<string, [string, string, 'KRW' | 'USD', number | null]> = {
		nv: ['035420', 'NAVER', 'KRW', 150_000],
		hx: ['000660', 'SK하이닉스', 'KRW', 480_000],
		gg: ['GOOGL', '알파벳', 'USD', 250],
		nh: ['035720', '카카오', 'KRW', null]
	};
	const m = meta[id];
	if (!m) return REF;
	return {
		...REF,
		instrument: { id, ticker: m[0], name: m[1], currency: m[2] },
		holding: m[3] == null ? null : { ...REF.holding, avg_price: m[3], currency: m[2] }
	};
};

let posted: FormData | null = null;
const realFetch = globalThis.fetch;
beforeEach(() => {
	posted = null;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
		if (url.includes('/journal/ref')) {
			const id = new URL(url, 'http://x').searchParams.get('i') ?? '';
			return new Response(JSON.stringify(refFor(id)));
		}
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
		async function pickInstrument(name = '삼성전자') {
			const testid = 'journal-instrument';
			(document.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
			await vi.waitFor(() =>
				expect(
					document.querySelector(`[data-testid="${testid}-sheet"] [role="radio"]`)
				).not.toBeNull()
			);
			const opt = [
				...document.querySelectorAll(`[data-testid="${testid}-sheet"] [role="radio"]`)
			].find((o) => o.textContent?.includes(name)) as HTMLButtonElement;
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

		it('B5 리뷰 M-2: 손대지 않은 기본값은 종목·통화를 바꾸면 다시 넣는다(035420 → 000660 → GOOGL)', async () => {
			const { container } = render(JournalForm, props());
			kindChip(container, 'sell').click();
			flushSync();
			const note = () => container.querySelector('[role="status"].noted')?.textContent ?? '';
			await pickInstrument('NAVER');
			await expect.poll(() => avgInput(container)!.value).toBe('150000');
			expect(note()).toContain('150,000원');
			await pickInstrument('SK하이닉스');
			await expect.poll(() => avgInput(container)!.value).toBe('480000');
			expect(note()).toContain('480,000원');
			expect(note()).not.toContain('150,000');
			// 달러 종목: 통화도 USD로 바뀌고 달러 평균 단가가 들어간다(원화 값이 남지 않는다)
			await pickInstrument('알파벳');
			await expect.poll(() => avgInput(container)!.value).toBe('250');
			expect(note()).toContain('$250');
			expect(note()).not.toContain('480,000');
			expect(
				container
					.querySelector('[data-field="currency"] [data-value="USD"]')
					?.getAttribute('aria-checked')
			).toBe('true');
		});

		it('B5 리뷰 M-2: 보유가 없는 종목으로 바꾸면 기본값과 안내를 비운다', async () => {
			const { container } = render(JournalForm, props());
			kindChip(container, 'sell').click();
			flushSync();
			await pickInstrument('NAVER');
			await expect.poll(() => avgInput(container)!.value).toBe('150000');
			await pickInstrument('카카오');
			await expect.poll(() => avgInput(container)!.value).toBe('');
			expect(container.querySelector('[role="status"].noted')).toBeNull();
			expect(container.querySelector('[data-rule="R-VAL-J09"]')).not.toBeNull();
		});

		it('B5 리뷰 M-2: 통화를 직접 달러로 바꾸면 원화 기본값을 비운다', async () => {
			const { container } = render(JournalForm, props());
			kindChip(container, 'sell').click();
			flushSync();
			await pickInstrument('NAVER');
			await expect.poll(() => avgInput(container)!.value).toBe('150000');
			container
				.querySelector<HTMLButtonElement>('[data-field="currency"] [data-value="USD"]')!
				.click();
			flushSync();
			await expect.poll(() => avgInput(container)!.value).toBe('');
		});

		it('B5 리뷰 M-2: 사용자가 고친 값은 종목을 바꿔도 그대로 둔다', async () => {
			const { container } = render(JournalForm, props());
			kindChip(container, 'sell').click();
			flushSync();
			await pickInstrument('NAVER');
			await expect.poll(() => avgInput(container)!.value).toBe('150000');
			const input = avgInput(container)!;
			input.value = '149000';
			input.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			expect(container.querySelector('[role="status"].noted')).toBeNull();
			await pickInstrument('SK하이닉스');
			await new Promise((r) => setTimeout(r, 80));
			expect(avgInput(container)!.value).toBe('149000');
		});

		it('B5 재리뷰 Nit: 자동으로 넣은 값을 지우면(합성 입력·전체 지움 포함) 다시 채우지 않는다', async () => {
			const { container } = render(JournalForm, props());
			kindChip(container, 'sell').click();
			flushSync();
			await pickInstrument('NAVER');
			await expect.poll(() => avgInput(container)!.value).toBe('150000');
			await userEvent.clear(avgInput(container)!);
			await new Promise((r) => setTimeout(r, 80));
			expect(avgInput(container)!.value).toBe('');
			expect(container.querySelector('[role="status"].noted')).toBeNull();
			await pickInstrument('SK하이닉스');
			await new Promise((r) => setTimeout(r, 80));
			expect(avgInput(container)!.value).toBe('');
		});
	});
});
