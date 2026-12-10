/** B16(t571): 쪽 버튼(이전·다음)으로 간 이동만 끝난 뒤 목록 시작으로 — 필터 변경·다른 이동은 그대로. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { cdp, page } from 'vitest/browser';

type AfterNav = (n: { to: { url: URL } | null }) => void;
const nav = vi.hoisted(() => ({
	after: [] as AfterNav[],
	goto: vi.fn<(u: string, o?: unknown) => Promise<void>>(async () => {}),
	beforeNavigate: () => {}
}));
vi.mock('$app/navigation', () => ({
	goto: nav.goto,
	beforeNavigate: nav.beforeNavigate,
	afterNavigate: (cb: AfterNav) => nav.after.push(cb)
}));
vi.mock('$app/state', () => ({ page: { url: new URL('http://x/briefings?page=2') } }));

import BriefingList from './+page.svelte';

const items = Array.from({ length: 30 }, (_, i) => ({
	id: `b${i}`,
	kind: 'daily_brief',
	slug: 'daily',
	title: 't',
	headline: `헤드라인 ${i}`,
	summary: null,
	period_start: null,
	period_end: null,
	tags: i % 2 ? ['반도체'] : [],
	kospi_change_pct: null,
	report_date: `2026-11-${String(30 - (i % 28)).padStart(2, '0')}`
}));
const finish = (search: string) =>
	nav.after.forEach((cb) => cb({ to: { url: new URL(`http://x/briefings${search}`) } }));

beforeEach(async () => {
	nav.after.length = 0;
	nav.goto.mockClear();
	await page.viewport(390, 844);
	await cdp().send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
	});
	document.documentElement.style.scrollPaddingTop = '68px';
});
afterEach(async () => {
	await cdp().send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
	});
	document.documentElement.style.scrollPaddingTop = '';
	window.scrollTo({ top: 0, behavior: 'instant' });
});

function mount() {
	return render(BriefingList, {
		data: {
			title: '브리핑',
			query: { q: '', tag: '', month: '', date: '', to: '', page: 2 },
			error: null,
			briefings: { items, total: 90, page: 2, totalPages: 3 }
		} as never
	});
}

describe('브리핑 쪽 이동 스크롤(B16)', () => {
	it('다음 → 이동이 끝나면 목록 시작이 상단바 아래, 포커스는 목록', async () => {
		const { container } = mount();
		const list = container.querySelector<HTMLElement>('[data-testid="briefing-list"]')!;
		const next = [...container.querySelectorAll('.pager button')].at(-1) as HTMLButtonElement;
		window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
		expect(list.getBoundingClientRect().top).toBeLessThan(0);
		next.click();
		expect(nav.goto).toHaveBeenCalledWith(
			'/briefings?page=3',
			expect.objectContaining({ noScroll: true })
		);
		finish('?page=3');
		expect(Math.round(list.getBoundingClientRect().top)).toBe(68);
		expect(document.activeElement).toBe(list);
	});

	it('필터(태그) 변경으로 쪽이 1로 돌아가는 이동은 스크롤을 건드리지 않는다', async () => {
		const { container } = mount();
		window.scrollTo({ top: 400, behavior: 'instant' });
		const tag = [...container.querySelectorAll('button')].find(
			(b) => b.textContent?.trim() === '반도체'
		)!;
		tag.click();
		finish(new URL(nav.goto.mock.calls.at(-1)![0], 'http://x').search);
		expect(window.scrollY).toBe(400);
	});

	it('쪽 버튼을 눌렀어도 다른 주소로 끝난 이동(뒤로 가기 등)은 그대로', async () => {
		const { container } = mount();
		window.scrollTo({ top: 400, behavior: 'instant' });
		([...container.querySelectorAll('.pager button')].at(-1) as HTMLButtonElement).click();
		finish('?page=1');
		expect(window.scrollY).toBe(400);
	});
});
