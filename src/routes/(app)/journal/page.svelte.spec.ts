/**
 * FE-06 매매일지 화면(client). 값은 시안 샘플과 겹치지 않는 임의 값.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';

const nav = vi.hoisted(() => ({
	pushState: vi.fn(),
	replaceState: vi.fn(),
	goto: vi.fn<(url: string, opts?: unknown) => Promise<void>>(async () => {}),
	invalidateAll: vi.fn(async () => {}),
	beforeNavigate: () => {},
	afterNav: [] as ((n: { to: { url: URL } | null }) => void)[],
	afterNavigate(cb: (n: { to: { url: URL } | null }) => void) {
		nav.afterNav.push(cb);
	}
}));
vi.mock('$app/navigation', () => nav);
vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));
const pageMock = vi.hoisted(() => ({
	url: new URL('http://x/journal'),
	state: {} as { journalId?: string | null; journalFromList?: boolean }
}));
vi.mock('$app/state', () => ({ page: pageMock }));
const mq = vi.hoisted(() => ({ pc: false }));
vi.mock('svelte/reactivity', async (orig) => {
	const actual = await orig<typeof import('svelte/reactivity')>();
	return {
		...actual,
		MediaQuery: class {
			get current() {
				return mq.pc;
			}
		}
	};
});

import Page from './+page.svelte';
import DetailPage from './[id]/+page.svelte';
import { countKinds, toJournalItem, type InstrumentOption } from '$lib/journal/view';
import { resetOpenSheets } from '$lib/components/ui/sheetStack';

const I1 = '11111111-1111-4111-8111-111111111111';
const I2 = '22222222-2222-4222-8222-222222222222';
const instruments: InstrumentOption[] = [
	{
		id: 'i-a',
		ticker: '000111',
		name: '가나종목',
		market: 'KRX',
		asset_type: 'stock',
		archived: false
	},
	{
		id: 'i-b',
		ticker: 'QQQX',
		name: '라마종목',
		market: 'NASDAQ',
		asset_type: 'etf',
		archived: false
	}
];
const ctx = {
	instruments: new Map(instruments.map((i) => [i.id, i])),
	botNames: new Map([['bot-1', '테스트 봇']])
};
const items = [
	toJournalItem(
		{
			id: I1,
			entry_date: '2026-10-07',
			kind: 'buy',
			state: 'done',
			title: '가나 3주 매수 기록',
			instrument_id: 'i-a',
			tickers: ['000111'],
			price: 1234567,
			qty: 3,
			currency: 'KRW',
			source_bot_id: null
		},
		ctx
	),
	toJournalItem(
		{
			id: I2,
			entry_date: '2026-10-05',
			kind: 'thought',
			state: 'hold',
			title: '라마 관찰 메모',
			tickers: ['QQQX'],
			memo_md: '봇이 남긴 메모',
			source_bot_id: 'bot-1'
		},
		ctx
	)
];

function makeData(over: Record<string, unknown> = {}) {
	return {
		title: '매매일지',
		user: null,
		query: { type: '', ticker: '', view: 'tl', q: '' },
		journal: { items, page: 1, pageSize: 30, total: 2, totalPages: 1 },
		kindCounts: countKinds(['buy', 'thought', 'thought', 'review']),
		kindCountsOk: true,
		instruments,
		reports: [],
		selected: null,
		error: null,
		auxError: null,
		...over
	} as never;
}

const text = (el: Element | null | undefined) => el?.textContent ?? '';
const chip = (c: Element, label: string) =>
	[...c.querySelectorAll('[data-testid="journal-chips"] button')].find((b) =>
		text(b).startsWith(label)
	) as HTMLButtonElement;

beforeEach(() => {
	vi.clearAllMocks();
	nav.afterNav.length = 0;
	pageMock.url = new URL('http://x/journal');
	pageMock.state = {};
	mq.pc = false;
	document.body.style.overflow = '';
	resetOpenSheets();
	document.querySelectorAll('.sheet-root').forEach((n) => n.remove());
});

describe('FE-06 매매일지 목록', () => {
	it('기본 보기는 타임라인, ?view=tb일 때만 표', () => {
		const tl = render(Page, { data: makeData() });
		expect(tl.container.querySelector('[data-testid="journal-timeline"]')).toBeTruthy();
		expect(tl.container.querySelector('[data-testid="journal-table"]')).toBeNull();
		tl.unmount();
		const tb = render(Page, {
			data: makeData({ query: { type: '', ticker: '', view: 'tb', q: '' } })
		});
		expect(tb.container.querySelector('[data-testid="journal-table"]')).toBeTruthy();
		expect(tb.container.querySelector('[data-testid="journal-timeline"]')).toBeNull();
	});

	it('구분 칩 5종 + 전체: 건수와 aria-pressed', () => {
		const { container } = render(Page, {
			data: makeData({ query: { type: 'thought', ticker: '', view: 'tl', q: '' } })
		});
		const chips = container.querySelectorAll('[data-testid="journal-chips"] button[aria-pressed]');
		expect(chips.length).toBe(6);
		expect(text(chip(container, '전체'))).toContain('4');
		expect(text(chip(container, '생각·판단'))).toContain('2');
		expect(text(chip(container, '매도'))).toContain('0');
		expect(chip(container, '생각·판단').getAttribute('aria-pressed')).toBe('true');
		expect(chip(container, '전체').getAttribute('aria-pressed')).toBe('false');
		for (const l of ['매수', '매도', '계획', '점검']) {
			expect(chip(container, l).getAttribute('aria-pressed')).toBe('false');
		}
	});

	it('건수를 못 읽으면 칩에 숫자를 붙이지 않는다', () => {
		const { container } = render(Page, { data: makeData({ kindCountsOk: false }) });
		expect(text(chip(container, '매수')).trim()).toBe('매수');
	});

	it('필터 결과 건수는 aria-live', () => {
		const { container } = render(Page, { data: makeData() });
		const c = container.querySelector('[data-testid="journal-count"]')!;
		expect(c.getAttribute('aria-live')).toBe('polite');
		expect(text(c)).toBe('2건');
	});

	it('봇 배지는 봇이 쓴 행에만', () => {
		const { container } = render(Page, { data: makeData() });
		const cards = [...container.querySelectorAll('.tl-card')];
		expect(cards[0].querySelector('[data-testid="bot-badge"]')).toBeNull();
		expect(text(cards[1].querySelector('[data-testid="bot-badge"]'))).toContain('테스트 봇');
	});

	it('가격은 단가 전체 값(만 원 축약 안 함)', () => {
		const { container } = render(Page, { data: makeData() });
		const card = container.querySelector('.tl-card')!;
		expect(text(card)).toContain('1,234,567');
		expect(text(card)).not.toContain('만');
		expect(text(card)).toContain('3주');
	});

	it('G-10 상태 라벨: hold=보류, done=실행', () => {
		const { container } = render(Page, { data: makeData() });
		const cards = [...container.querySelectorAll('.tl-card')];
		expect(text(cards[0])).toContain('실행');
		expect(text(cards[1])).toContain('보류');
	});

	it('빈 목록 + 필터면 필터 초기화(샘플 숫자로 채우지 않음)', () => {
		const { container } = render(Page, {
			data: makeData({
				query: { type: 'sell', ticker: '', view: 'tl', q: '' },
				journal: { items: [], page: 1, pageSize: 30, total: 0, totalPages: 0 }
			})
		});
		expect(text(container)).toContain('조건에 맞는 일지가 없어요');
		expect(text(container)).toContain('필터 초기화');
	});
});

describe('FE-06 상세 URL(shallow routing)', () => {
	it('카드를 누르면 /journal/[id]?쿼리 로 pushState', () => {
		pageMock.url = new URL('http://x/journal?type=buy&view=tb');
		const { container } = render(Page, { data: makeData() });
		(container.querySelector(`[data-id="${I1}"]`) as HTMLButtonElement).click();
		expect(nav.pushState).toHaveBeenCalledWith(`/journal/${I1}?type=buy&view=tb`, {
			journalId: I1,
			journalFromList: true
		});
	});

	it('page.state.journalId면 모바일 전체 시트로 상세, 이전/다음은 replaceState', () => {
		pageMock.url = new URL(`http://x/journal/${I1}`);
		pageMock.state = { journalId: I1, journalFromList: true };
		render(Page, { data: makeData() });
		const detail = document.querySelector('[data-testid="journal-detail"]')!;
		expect(detail.getAttribute('data-id')).toBe(I1);
		// t485: 이전·다음·위치는 본문이 아니라 시트 아래 고정 칸(.sheet-foot 맨 위, 구분선)
		expect(detail.querySelector('[data-testid="journal-position"]')).toBeNull();
		const jnav = document.querySelector(
			'.sheet.full.open .sheet-foot [data-testid="journal-nav"]'
		)!;
		expect(text(jnav.querySelector('[data-testid="journal-position"]'))).toBe('1 / 2');
		expect(text(document.querySelector('.sheet.full.open'))).toContain('목록으로');
		(jnav.querySelector('[aria-label="다음 일지"]') as HTMLButtonElement).click();
		expect(nav.replaceState).toHaveBeenCalledWith(`/journal/${I2}`, {
			journalId: I2,
			journalFromList: true
		});
		expect((jnav.querySelector('[aria-label="이전 일지"]') as HTMLButtonElement).disabled).toBe(
			true
		);
	});

	it('pushState로 연 상세는 Esc로 닫으면 history.back()', () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		pageMock.state = { journalId: I1, journalFromList: true };
		render(Page, { data: makeData() });
		const sheet = document.querySelector('.sheet.full.open') as HTMLElement;
		sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(back).toHaveBeenCalled();
		back.mockRestore();
	});

	it('/journal/[id] 직접 진입: 서버 selected로 상세가 렌더되고, 닫으면 목록 URL로 pushState', () => {
		pageMock.url = new URL(`http://x/journal/${I2}?ticker=QQQX`);
		const { container } = render(DetailPage, { data: makeData({ selected: items[1] }) });
		expect(container.querySelector('[data-testid="journal-timeline"]')).toBeTruthy();
		const detail = document.querySelector('[data-testid="journal-detail"]')!;
		expect(detail.getAttribute('data-id')).toBe(I2);
		expect(text(detail)).toContain('봇이 남긴 메모');
		(document.querySelector('.sheet.full.open .back') as HTMLButtonElement).click();
		expect(nav.pushState).toHaveBeenCalledWith('/journal?ticker=QQQX', { journalId: null });
	});

	it('직접 진입 뒤 이전/다음으로 옮겨도 닫기는 history.back이 아니라 목록 URL', () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		pageMock.url = new URL(`http://x/journal/${I2}`);
		pageMock.state = { journalId: I2, journalFromList: false };
		render(DetailPage, { data: makeData({ selected: items[1] }) });
		(document.querySelector('.sheet.full.open .back') as HTMLButtonElement).click();
		expect(back).not.toHaveBeenCalled();
		expect(nav.pushState).toHaveBeenCalledWith('/journal', { journalId: null });
		back.mockRestore();
	});

	it('목록 쪽에 없는 행도 직접 진입하면 상세가 보인다(이전/다음 없음)', () => {
		const other = {
			...items[0],
			id: '33333333-3333-4333-8333-333333333333',
			title: '다른 쪽 일지'
		};
		render(DetailPage, { data: makeData({ selected: other }) });
		const detail = document.querySelector('[data-testid="journal-detail"]')!;
		expect(text(detail)).toContain('다른 쪽 일지');
		expect(detail.querySelector('[data-testid="journal-position"]')).toBeNull();
	});

	it('PC(≥1024)는 우측 패널에 상세(시트 없음)', () => {
		mq.pc = true;
		pageMock.state = { journalId: I1 };
		const { container } = render(Page, { data: makeData() });
		const panel = container.querySelector('[data-testid="journal-panel"]')!;
		expect(panel.querySelector('[data-testid="journal-detail"]')?.getAttribute('data-id')).toBe(I1);
		expect(document.querySelector('.sheet.full.open')).toBeNull();
	});

	it('상세 가격은 Money kind=unit(행 통화 전체 값)', () => {
		pageMock.state = { journalId: I1 };
		render(Page, { data: makeData() });
		expect(text(document.querySelector('[data-testid="journal-price"]')).trim()).toBe(
			'1,234,567원'
		);
	});
});

describe('FE-06 작성 폼', () => {
	// 일지 폼은 처음 열 때 받는 청크(§29 크기 한도 offset): 열린 뒤 폼이 붙을 때까지 기다린다
	async function openForm() {
		const btn = [...document.querySelectorAll('button')].find((b) => text(b) === '일지 쓰기')!;
		btn.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="journal-form"]')).not.toBeNull()
		);
		return document.querySelector('[data-testid="journal-form"]') as HTMLFormElement;
	}

	/** PPMB-49: 구분·통화·상태는 칩(radiogroup, data-field), 종목은 선택 창(FilterSelect) */
	const chip = (form: HTMLElement, field: string, value: string) => {
		(
			form.querySelector(`[data-field="${field}"] [data-value="${value}"]`) as HTMLButtonElement
		).click();
		flushSync();
	};
	const field = (form: HTMLElement, name: string) =>
		form.querySelector(`[name="${name}"]`) ?? form.querySelector(`[data-field="${name}"]`);
	async function pickOption(testid: string, label: string) {
		(document.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
		await vi.waitFor(() =>
			expect(
				document.querySelector(`[data-testid="${testid}-sheet"] [role="radio"]`)
			).not.toBeNull()
		);
		const opt = [
			...document.querySelectorAll(`[data-testid="${testid}-sheet"] [role="radio"]`)
		].find((o) => text(o).includes(label)) as HTMLButtonElement;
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

	it('매수는 종목·가격·수량·통화 필수, 오류는 aria-describedby로 연결(규칙 번호는 화면에 없음)', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		render(Page, { data: makeData() });
		const form = await openForm();
		chip(form, 'kind', 'buy');
		const title = form.querySelector('input[name="title"]') as HTMLInputElement;
		title.value = '테스트 매수';
		title.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		form.requestSubmit();
		flushSync();
		for (const name of ['instrument_id', 'price', 'qty', 'currency']) {
			const el = field(form, name)!;
			expect(el.getAttribute('aria-invalid') ?? el.getAttribute('data-invalid'), name).toBe('true');
			const id = el.getAttribute('aria-describedby')!;
			const msg = document.getElementById(id.split(' ')[0])!;
			expect(text(msg).length, name).toBeGreaterThan(0);
			expect(msg.getAttribute('data-rule'), name).toBe('R-VAL-J02');
			expect(text(msg)).not.toMatch(/R-VAL/);
		}
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});

	it('생각·판단은 종목 없이도 통과하고 함께 본 종목은 instruments 코드만 고를 수 있다', async () => {
		render(Page, { data: makeData() });
		const form = await openForm();
		(form.querySelector('.sub-toggle') as HTMLButtonElement).click();
		flushSync();
		(document.querySelector('[data-testid="journal-tickers"]') as HTMLButtonElement).click();
		await vi.waitFor(() =>
			expect(
				document.querySelector('[data-testid="journal-tickers-sheet"] [role="radio"]')
			).not.toBeNull()
		);
		const labels = [
			...document.querySelectorAll('[data-testid="journal-tickers-sheet"] [role="radio"]')
		].map((o) => text(o).trim());
		expect(labels).toEqual(['종목 추가', '가나종목 (000111)', '라마종목 (QQQX)']);
		expect(field(form, 'instrument_id')?.getAttribute('aria-required')).toBeNull();
	});

	it('리포트 연결은 전체 목록이 아니라 종목을 고른 뒤 그 종목 리포트 추천만(기본 연결 안 함)', async () => {
		render(Page, { data: makeData() });
		const form = await openForm();
		(form.querySelector('.sub-toggle') as HTMLButtonElement).click();
		flushSync();
		const reps = [...form.querySelectorAll('[data-field="report_id"] [role="radio"]')];
		expect(reps.map((r) => text(r).trim())).toEqual(['연결 안 함']);
		expect(reps[0].getAttribute('aria-checked')).toBe('true');
		expect(text(form.querySelector('[data-field="report_id"]'))).toContain('종목을 고르면');
	});

	it('저장 성공(매수)은 포지션 반영 안내 토스트 + invalidateAll', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
			String(input).startsWith('/journal/ref')
				? new Response('{}', { status: 503 })
				: new Response(
						JSON.stringify({
							type: 'success',
							status: 200,
							data: { ok: true, id: I1, trade: true }
						})
					)
		);
		const { toast } = await import('$lib/components/ui/toast.svelte');
		render(Page, { data: makeData() });
		const form = await openForm();
		const set = (name: string, value: string, ev = 'input') => {
			const el = form.querySelector(`[name="${name}"]`) as HTMLInputElement;
			el.value = value;
			el.dispatchEvent(new Event(ev, { bubbles: true }));
		};
		chip(form, 'kind', 'buy');
		set('title', '가나 매수');
		await pickOption('journal-instrument', '가나종목');
		set('price', '70100');
		set('qty', '2');
		flushSync();
		expect(
			form
				.querySelector('[data-field="currency"] [aria-checked="true"]')
				?.getAttribute('data-value')
		).toBe('KRW');
		// 종목을 고르면 참고 자료를 따로 받는다(실패해도 저장은 된다)
		expect(String(fetchSpy.mock.calls[0][0])).toMatch(/^\/journal\/ref\?i=i-a$/);
		form.requestSubmit();
		await vi.waitFor(() => expect(nav.invalidateAll).toHaveBeenCalled());
		const save = fetchSpy.mock.calls.find((c) => c[0] === '/journal?/create')!;
		const body = save[1]!.body as FormData;
		expect(body.get('kind')).toBe('buy');
		expect(body.get('instrument_id')).toBe('i-a');
		expect(body.get('currency')).toBe('KRW');
		expect(body.get('report_id')).toBe('');
		expect(body.get('client_ref')).toBeTruthy();
		expect(body.get('owner_id')).toBeNull();
		expect(toast.items.some((t) => t.message.includes('포지션 반영은 변경 요청에서'))).toBe(true);
		fetchSpy.mockRestore();
	});

	it('봇이 쓴 행도 수정 폼이 열리고 ?/update로 보낸다', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				new Response(
					JSON.stringify({ type: 'success', status: 200, data: { ok: true, id: I2, trade: false } })
				)
			);
		pageMock.state = { journalId: I2 };
		render(Page, { data: makeData() });
		const edit = [...document.querySelectorAll('.sheet.full.open .sheet-foot button')].find(
			(b) => text(b) === '수정'
		) as HTMLButtonElement;
		edit.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="journal-form"]')).not.toBeNull()
		);
		const form = document.querySelector('[data-testid="journal-form"]') as HTMLFormElement;
		expect((form.querySelector('[name="title"]') as HTMLInputElement).value).toBe('라마 관찰 메모');
		form.requestSubmit();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
		expect(fetchSpy.mock.calls[0][0]).toBe('/journal?/update');
		expect((fetchSpy.mock.calls[0][1]!.body as FormData).get('id')).toBe(I2);
		fetchSpy.mockRestore();
	});

	it('보관은 확인 시트를 거쳐 ?/archive(journal_entries)', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				new Response(JSON.stringify({ type: 'success', status: 200, data: { ok: true } }))
			);
		pageMock.state = { journalId: I1 };
		render(Page, { data: makeData() });
		const archive = [...document.querySelectorAll('.sheet.full.open .sheet-foot button')].find(
			(b) => text(b) === '보관'
		) as HTMLButtonElement;
		archive.click();
		flushSync();
		expect(fetchSpy).not.toHaveBeenCalled();
		(
			document.querySelector('[data-action="journal-archive-confirm"]') as HTMLButtonElement
		).click();
		await vi.waitFor(() => expect(nav.goto).toHaveBeenCalled());
		expect(fetchSpy.mock.calls[0][0]).toBe('/journal?/archive');
		const body = fetchSpy.mock.calls[0][1]!.body as FormData;
		expect(body.get('id')).toBe(I1);
		expect(body.get('table')).toBe('journal_entries');
		fetchSpy.mockRestore();
	});

	it('모바일 상세: 수정·보관은 본문이 아니라 .sheet-foot 에 있다 (DS v1.7.7)', async () => {
		mq.pc = false;
		pageMock.state = { journalId: I1, journalFromList: true };
		render(Page, { data: makeData() });
		flushSync();
		const foot = document.querySelector('.sheet.full.open .sheet-foot')!;
		// t485: 꼬리 = 이전·다음 줄(위 구분선) + 수정·보관
		expect([...foot.querySelectorAll('button')].map((b) => text(b))).toEqual([
			'‹ 이전',
			'다음 ›',
			'수정',
			'보관'
		]);
		const detail = document.querySelector('.sheet.full.open [data-testid="journal-detail"]')!;
		expect([...detail.querySelectorAll('button')].map((b) => text(b))).not.toContain('수정');
		expect([...detail.querySelectorAll('button')].map((b) => text(b))).not.toContain('보관');
	});

	it('PC 우측 패널: 수정·보관은 상세 안에 그대로, 꼬리 시트는 없다', async () => {
		mq.pc = true;
		pageMock.state = { journalId: I1 };
		render(Page, { data: makeData() });
		flushSync();
		const detail = document.querySelector('[data-testid="journal-detail"]')!;
		expect([...detail.querySelectorAll('button')].map((b) => text(b))).toEqual(
			expect.arrayContaining(['수정', '보관'])
		);
		expect(document.querySelector('.sheet.full.open')).toBeNull();
	});

	it('모바일 상세 위 보관 확인에서 Esc 한 번은 확인만 닫고, 두 번째는 상세를 닫는다 (L-2)', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		mq.pc = false;
		pageMock.state = { journalId: I1, journalFromList: true };
		render(Page, { data: makeData() });
		flushSync();
		const full = () => document.querySelector('.sheet.full.open');
		expect(full()).toBeTruthy();
		const archive = [...document.querySelectorAll('.sheet.full.open .sheet-foot button')].find(
			(b) => text(b) === '보관'
		) as HTMLButtonElement;
		archive.focus();
		archive.click();
		flushSync();
		const confirmOpen = () =>
			document.querySelector('.sheet.open [data-action="journal-archive-confirm"]');
		expect(confirmOpen()).toBeTruthy();
		document.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
		);
		flushSync();
		expect(confirmOpen()).toBeFalsy();
		expect(full()).toBeTruthy();
		expect(back).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(archive);
		document.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
		);
		flushSync();
		// history.back 을 목으로 막아 두었으므로 page.state 는 그대로고 시트는 열린 채로 남는다.
		// 실제 닫힘은 기존 'Esc로 닫으면 history.back()' 테스트와 같이 back 호출로 확인한다.
		expect(full()).toBeTruthy();
		expect(back).toHaveBeenCalledTimes(1);
		back.mockRestore();
	});
});

describe('매매일지 필터·보기 즉시 반응 (사용자 제보 2026-11-29: 칩·표 전환이 안 되거나 늦음)', () => {
	/** 서버 load가 끝나지 않은 goto(느린 네트워크) */
	function holdGoto() {
		const calls: { url: string; resolve: () => void; reject: (e: unknown) => void }[] = [];
		nav.goto.mockImplementation(
			(url: string) =>
				new Promise<void>((resolve, reject) => {
					calls.push({ url, resolve, reject });
				})
		);
		return calls;
	}
	const viewBtn = (c: Element, label: string) =>
		[...c.querySelectorAll('[aria-label="보기 방식"] button')].find(
			(b) => text(b).trim() === label
		) as HTMLButtonElement;

	it('칩을 누르면 load를 기다리지 않고 바로 선택 상태가 바뀌고, 주소는 ?type=', () => {
		const calls = holdGoto();
		const { container } = render(Page, { data: makeData() });
		chip(container, '매수').click();
		flushSync();
		expect(chip(container, '매수').getAttribute('aria-pressed')).toBe('true');
		expect(chip(container, '전체').getAttribute('aria-pressed')).toBe('false');
		expect(calls.map((c) => c.url)).toEqual(['/journal?type=buy']);
	});

	it('[타임라인|표]를 누르면 같은 목록이 바로 표로 바뀌고, 주소는 ?view=tb', () => {
		const calls = holdGoto();
		const { container } = render(Page, { data: makeData() });
		viewBtn(container, '표').click();
		flushSync();
		expect(viewBtn(container, '표').getAttribute('aria-pressed')).toBe('true');
		expect(container.querySelector('[data-testid="journal-table"]')).toBeTruthy();
		expect(container.querySelector('[data-testid="journal-timeline"]')).toBeNull();
		expect(calls.map((c) => c.url)).toEqual(['/journal?view=tb']);
	});

	it('앞 이동이 끝나기 전에 또 눌러도 앞 선택이 사라지지 않는다(칩 → 표)', () => {
		const calls = holdGoto();
		const { container } = render(Page, { data: makeData() });
		chip(container, '매도').click();
		flushSync();
		viewBtn(container, '표').click();
		flushSync();
		expect(calls.map((c) => c.url)).toEqual(['/journal?type=sell', '/journal?type=sell&view=tb']);
		expect(chip(container, '매도').getAttribute('aria-pressed')).toBe('true');
	});

	it('종목(PPMB-48 선택 창): 고르기만 하면 그대로, 취소는 원래 값, 적용하면 바로 바뀐 값을 보이고 ?ticker=로 간다', async () => {
		const calls = holdGoto();
		const { container } = render(Page, { data: makeData() });
		const trig = container.querySelector('[data-testid="journal-ticker"]') as HTMLButtonElement;
		expect(trig.tagName).toBe('BUTTON');
		expect(text(trig).trim()).toBe('모든 종목');
		expect(container.querySelector('select')).toBeNull();
		const sheet = () => document.querySelector('[data-testid="journal-ticker-sheet"]');
		const radio = (label: string) =>
			[...sheet()!.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
				(b) => text(b).trim() === label
			)!;
		trig.click();
		await vi.waitFor(() => expect(sheet()).toBeTruthy());
		const pick = [...sheet()!.querySelectorAll<HTMLButtonElement>('[role="radio"]')][1];
		const pickText = text(pick).trim();
		pick.click();
		flushSync();
		sheet()!
			.closest('[role="dialog"]')!
			.querySelector<HTMLButtonElement>('[aria-label="취소"]')!
			.click();
		flushSync();
		expect(calls).toEqual([]);
		expect(text(trig).trim()).toBe('모든 종목');
		trig.click();
		await vi.waitFor(() => expect(radio('모든 종목').getAttribute('aria-checked')).toBe('true'));
		radio(pickText).click();
		flushSync();
		sheet()!
			.closest('[role="dialog"]')!
			.querySelector<HTMLButtonElement>('[aria-label="적용"]')!
			.click();
		await vi.waitFor(() => expect(calls.length).toBe(1));
		expect(calls[0].url).toMatch(/^\/journal\?ticker=/);
		await vi.waitFor(() => expect(text(trig).trim()).toBe(pickText));
	});

	it('300ms가 넘으면 aria-busy만 켠다 — 눈에 보이는 진행 표시(스피너·목록 자리 로딩)는 없다(t527: NavStage 카드 하나)', async () => {
		const calls = holdGoto();
		const { container } = render(Page, { data: makeData() });
		const count = container.querySelector('[data-testid="journal-count"]')!;
		expect(count.querySelector('.spin')).toBeNull();
		expect(count.getAttribute('aria-busy')).toBeNull();
		chip(container, '점검').click();
		flushSync();
		expect(count.getAttribute('aria-busy')).toBeNull();
		await vi.waitFor(() => expect(count.getAttribute('aria-busy')).toBe('true'), { timeout: 1000 });
		expect(count.querySelector('.spin')).toBeNull();
		expect(container.querySelector('[data-testid="tab-loading"]')).toBeNull(); // 목록 자리 로딩 없음(이전 목록 그대로)
		calls[0].resolve();
		await vi.waitFor(() => expect(count.getAttribute('aria-busy')).toBeNull());
	});

	it('이동이 실패하면 선택 표시는 서버 값으로 돌아간다', async () => {
		const calls = holdGoto();
		const { container } = render(Page, { data: makeData() });
		chip(container, '계획').click();
		flushSync();
		expect(chip(container, '계획').getAttribute('aria-pressed')).toBe('true');
		calls[0].reject(new Error('offline'));
		await vi.waitFor(() =>
			expect(chip(container, '전체').getAttribute('aria-pressed')).toBe('true')
		);
	});

	it('하이드레이션 전에도 동작: 칩·토글은 GET 폼(/journal)의 submit 버튼이고, 나머지 조건은 hidden으로 싣는다', () => {
		const { container } = render(Page, {
			data: makeData({ query: { type: '', ticker: 'QQQX', view: 'tb', q: '라마' } })
		});
		const chipForm = container.querySelector(
			'form[data-testid="journal-chips"]'
		) as HTMLFormElement;
		expect(chipForm.method).toBe('get');
		expect(new URL(chipForm.action).pathname).toBe('/journal');
		const b = chip(container, '매수');
		expect(b.type).toBe('submit');
		expect([b.name, b.value]).toEqual(['type', 'buy']);
		const fd = new FormData(chipForm, b);
		expect([...fd.entries()]).toEqual([
			['type', 'buy'],
			['ticker', 'QQQX'],
			['view', 'tb'],
			['q', '라마']
		]);
		const tb = viewBtn(container, '타임라인');
		expect([tb.type, tb.name, tb.value]).toEqual(['submit', 'view', 'tl']);
		// 하이드레이션 뒤에는 폼 전송 대신 클라이언트 이동(새로고침 없음)
		const submitted = vi.fn((e: Event) => e.preventDefault());
		chipForm.addEventListener('submit', submitted);
		b.click();
		expect(submitted).not.toHaveBeenCalled();
	});
});

describe('일지 쓰기 모달: 공통 셸 꼬리 (사용자 제보 2026-11-29: 본문이 버튼 아래로 비침)', () => {
	it('취소·저장은 본문 폼 안이 아니라 .sheet-foot에 있고, 저장은 form 속성으로 본문 폼을 보낸다', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				new Response(JSON.stringify({ type: 'success', status: 200, data: { ok: true, id: I2 } }))
			);
		render(Page, { data: makeData() });
		[...document.querySelectorAll('button')].find((b) => text(b) === '일지 쓰기')!.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="journal-form"]')).not.toBeNull()
		);
		const form = document.querySelector('[data-testid="journal-form"]') as HTMLFormElement;
		const sheet = form.closest('.sheet')!;
		expect(form.closest('.sheet-body')).toBeTruthy();
		expect(form.querySelectorAll('button[type="submit"]').length).toBe(0);
		expect(text(form)).not.toContain('취소');
		const foot = sheet.querySelector('.sheet-foot')!;
		expect([...foot.querySelectorAll('button')].map((b) => text(b))).toEqual(['취소', '저장']);
		const save = foot.querySelector('button[type="submit"]') as HTMLButtonElement;
		expect(save.getAttribute('form')).toBe(form.id);
		const title = form.querySelector('input[name="title"]') as HTMLInputElement;
		title.value = '꼬리에서 저장';
		title.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		save.click();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
		expect(fetchSpy.mock.calls[0][0]).toBe('/journal?/create');
		fetchSpy.mockRestore();
	});
});

describe('묶음 5: 종목 코드 대신 이름(표시만, 값·주소는 코드)', () => {
	const withUnknown = () =>
		makeData({
			journal: {
				items: [
					...items,
					toJournalItem(
						{
							id: '33333333-3333-4333-8333-333333333333',
							entry_date: '2026-10-04',
							kind: 'thought',
							state: 'hold',
							title: '모르는 코드',
							tickers: ['ZZZ999'],
							source_bot_id: null
						},
						ctx
					)
				],
				page: 1,
				pageSize: 30,
				total: 3,
				totalPages: 1
			}
		});
	it('종목 선택 창: 글자는 이름, 고른 값(주소)은 코드, 이름 없는 코드는 코드 그대로', async () => {
		const { container } = render(Page, { data: withUnknown() });
		(container.querySelector('[data-testid="journal-ticker"]') as HTMLButtonElement).click();
		const sheet = () => document.querySelector('[data-testid="journal-ticker-sheet"]');
		await vi.waitFor(() => expect(sheet()).toBeTruthy());
		const radios = [...sheet()!.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
		expect(radios.map((o) => text(o).trim())).toEqual([
			'모든 종목',
			'가나종목',
			'라마종목',
			'ZZZ999'
		]);
		radios[2].click();
		flushSync();
		sheet()!
			.closest('[role="dialog"]')!
			.querySelector<HTMLButtonElement>('[aria-label="적용"]')!
			.click();
		await vi.waitFor(() =>
			expect(nav.goto.mock.calls.map((c) => c[0])).toEqual(['/journal?ticker=QQQX'])
		);
	});
	it('타임라인 종목 배지·표 종목 칸은 이름, 코드는 title/data로만', () => {
		const tl = render(Page, { data: withUnknown() });
		const tks = [...tl.container.querySelectorAll('.tk')];
		expect(tks.map((t) => text(t))).toEqual(['가나종목', '라마종목', 'ZZZ999']);
		expect(tks.map((t) => t.getAttribute('data-ticker'))).toEqual(['000111', 'QQQX', 'ZZZ999']);
		expect(tks[0].getAttribute('title')).toBe('가나종목 (000111)');
		expect(tks[2].getAttribute('title')).toBe('ZZZ999');
		// 긴 이름은 한 줄 말줄임(묶음 5 r1 L-2)
		const cs = getComputedStyle(tks[0]);
		expect(cs.whiteSpace).toBe('nowrap');
		expect(cs.textOverflow).toBe('ellipsis');
		expect(cs.overflow).toBe('hidden');
		const tb = render(Page, {
			data: makeData({ query: { type: '', ticker: '', view: 'tb', q: '' } })
		});
		const cells = text(tb.container.querySelector('table'));
		expect(cells).toContain('가나종목');
		expect(cells).not.toContain('000111');
	});
	it('수정 폼 연결 종목 칩: 이름 + 작은 코드, 전송 값은 코드', async () => {
		pageMock.state = { journalId: I2, journalFromList: true };
		const view = render(Page, { data: makeData({ selected: items[1] }) });
		const edit = [...document.querySelectorAll('button')].find((b) => text(b).trim() === '수정');
		edit?.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('ul.tchips .mw-chip[data-ticker="QQQX"]')).not.toBeNull()
		);
		const chipEl = document.querySelector('ul.tchips .mw-chip[data-ticker="QQQX"]');
		expect(chipEl).not.toBeNull();
		expect(text(chipEl)).toBe('라마종목QQQX');
		expect(chipEl?.querySelector('.chip-code')?.textContent).toBe('QQQX');
		view.unmount();
	});
});

describe('B16(t571) 쪽 링크 → 목록 시작', () => {
	it('쪽 링크는 SvelteKit 맨 위 이동 대신(noscroll) 이동이 끝나면 목록 시작으로, 다른 이동은 그대로', async () => {
		const { page: vp, cdp } = await import('vitest/browser');
		await vp.viewport(390, 844);
		await cdp().send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		document.documentElement.style.scrollPaddingTop = '68px';
		const many = Array.from({ length: 30 }, (_, i) => ({
			...items[i % 2],
			id: `${I1.slice(0, -2)}${String(i).padStart(2, '0')}`,
			entry_date: `2026-09-${String(i + 1).padStart(2, '0')}`
		}));
		const { container } = render(Page, {
			data: makeData({ journal: { items: many, page: 2, pageSize: 30, total: 90, totalPages: 3 } })
		});
		const stop = (e: Event) => e.preventDefault();
		document.addEventListener('click', stop);
		try {
			const pager = container.querySelector('[data-testid="journal-pager"]')!;
			const links = [...pager.querySelectorAll('a')];
			expect(links.map((a) => a.hasAttribute('data-sveltekit-noscroll'))).toEqual([true, true]);
			const list = container.querySelector<HTMLElement>('.main')!;
			window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
			const y0 = window.scrollY;
			links[1].click();
			nav.afterNav.forEach((cb) => cb({ to: { url: new URL('http://x/journal?type=buy') } }));
			expect(window.scrollY).toBe(y0);
			links[1].click();
			nav.afterNav.forEach((cb) =>
				cb({ to: { url: new URL(`http://x${links[1].getAttribute('href')}`) } })
			);
			expect(Math.round(list.getBoundingClientRect().top)).toBe(68);
			expect(document.activeElement).toBe(list);
		} finally {
			await cdp().send('Emulation.setEmulatedMedia', {
				features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
			});
			document.removeEventListener('click', stop);
			document.documentElement.style.scrollPaddingTop = '';
			window.scrollTo({ top: 0, behavior: 'instant' });
		}
	});
});
