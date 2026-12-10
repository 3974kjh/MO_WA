/**
 * L-2: 일지 폼 청크가 오는 동안 시트가 빈 채로 보이지 않고 뼈대를 보인다(저장은 막힘).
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
	afterNavigate: () => {}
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

// 폼 청크를 우리가 열어 줄 때까지 붙잡아 '받는 중' 상태를 만든다
const gate = vi.hoisted(() => {
	let open!: () => void;
	const promise = new Promise<void>((r) => (open = r));
	return { promise, open };
});
vi.mock('$lib/components/journal/JournalForm.svelte', async (orig) => {
	await gate.promise;
	return orig();
});

import Page from './+page.svelte';
import { countKinds } from '$lib/journal/view';
import { resetOpenSheets } from '$lib/components/ui/sheetStack';

const data = {
	title: '매매일지',
	user: null,
	query: { type: '', ticker: '', view: 'tl', q: '' },
	journal: { items: [], page: 1, pageSize: 30, total: 0, totalPages: 0 },
	kindCounts: countKinds([]),
	kindCountsOk: true,
	instruments: [],
	reports: [],
	selected: null,
	error: null,
	auxError: null
} as never;

beforeEach(() => {
	pageMock.url = new URL('http://x/journal');
	pageMock.state = {};
	mq.pc = false;
	document.body.style.overflow = '';
	resetOpenSheets();
	document.querySelectorAll('.sheet-root').forEach((n) => n.remove());
});

describe('일지 쓰기 시트: 폼 청크 받는 중 (L-2)', () => {
	it('받는 동안은 뼈대를 보이고 저장은 막혀 있다. 도착하면 폼으로 바뀌고 저장이 풀린다', async () => {
		render(Page, { data });
		const btn = [...document.querySelectorAll('button')].find(
			(b) => b.textContent === '일지 쓰기'
		)!;
		btn.click();
		flushSync();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="journal-form-skeleton"]')).not.toBeNull()
		);
		expect(document.querySelector('[data-testid="journal-form"]')).toBeNull();
		const save = document.querySelector<HTMLButtonElement>('.sheet-foot button[form]')!;
		expect(save.disabled).toBe(true);

		gate.open();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="journal-form"]')).not.toBeNull()
		);
		expect(document.querySelector('[data-testid="journal-form-skeleton"]')).toBeNull();
		expect(save.disabled).toBe(false);
	});
});
