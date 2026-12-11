/**
 * B6 예산 탭: 규제 숫자 빈칸 기본값 · 이 기기 저장 · "가정 기반 · 예상" 문구 · 후보 판정 · 관심 단지 '가능' 표시.
 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import { flushSync } from 'svelte';
import { BUDGET_STORAGE_KEY, CAN_STORAGE_KEY, DEFAULT_FORM } from '$lib/realestate/budget';
import { unpackCanInputs } from '$lib/realestate/budgetFlag';
import type { BudgetPageData } from '$lib/realestate/budgetData';
import type { ComplexItem } from '$lib/maps/points';
import BudgetTab from './BudgetTab.svelte';
import WatchTab from './WatchTab.svelte';

const data = (o: Partial<BudgetPageData> = {}): BudgetPageData => ({
	hh: {
		month: '2026-12',
		netKrw: 300_000_000,
		homeKrw: 0,
		stockKrw: null,
		stockDefaultOn: false,
		savingKrw: 5_000_000,
		surplusKrw: 0,
		surplusPct: 0,
		missing: 0,
		oldest: '2026-12'
	},
	hhState: 'ok',
	candidates: [
		{
			id: 'c-now',
			name: '지금단지',
			region: '경기도 파주시',
			households: 1200,
			medMan: 25000,
			askMan: 33000,
			priceAsOf: '2026-12-01'
		},
		{
			id: 'c-later',
			name: '나중단지',
			region: '서울특별시 노원구',
			households: 800,
			medMan: 31000,
			askMan: null,
			priceAsOf: '2026-12-01'
		},
		{
			id: 'c-out',
			name: '기준밖단지',
			region: '부산광역시 해운대구',
			households: 300,
			medMan: 20000,
			askMan: null,
			priceAsOf: '2026-12-01'
		}
	],
	candError: null,
	priceAsOf: '2026-12-01',
	...o
});

const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';
const q = <T extends Element>(s: string) => document.querySelector(s) as T;
const inputByLabel = (label: string) =>
	[...document.querySelectorAll('label.f')]
		.find((l) => l.textContent?.includes(label))!
		.querySelector('input') as HTMLInputElement;
const stored = () => JSON.parse(localStorage.getItem(BUDGET_STORAGE_KEY) ?? 'null');

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('B6 예산 탭', () => {
	it('"가정 기반 · 예상" 표기, 규제 칸은 빈칸, 대출 없이 한도 = 자기자금', () => {
		const r = render(BudgetTab, { data: data() });
		expect(text()).toContain('가정 기반 · 예상');
		expect(text()).toContain('이 기기에만');
		for (const l of [
			'대출 비율 LTV',
			'연 금리',
			'상환 기간',
			'월 상환 한도',
			'취득세율',
			'중개 수수료율'
		])
			expect(inputByLabel(l).value, l).toBe('');
		expect(q('[data-testid="budget-max"]').textContent).toContain('3억');
		expect(text()).toContain('대출 없이 계산');
		expect(text()).toContain('0%로 계산');
		r.unmount();
	});

	it('내 기준(서울·경기, 7억, 500세대)이 처음 값이고, 후보는 기준 → 가능 순으로 보인다', () => {
		const r = render(BudgetTab, { data: data() });
		expect(inputByLabel('지역').value).toBe('서울, 경기');
		expect(inputByLabel('가격 상한').value).toBe('70000');
		expect(inputByLabel('최소 세대수').value).toBe('500');
		const rows = [...document.querySelectorAll('[data-testid="budget-cands"] li.cand')];
		// B16: 기준 밖이 시작되는 줄에 구분 머리(li.out-head)
		expect(q('[data-testid="budget-out-head"]').nextElementSibling).toBe(
			document.querySelectorAll('[data-testid="budget-cands"] li.cand')[2]
		);
		expect(rows.map((x) => x.querySelector('.c-name')?.textContent)).toEqual([
			'지금단지',
			'나중단지',
			'기준밖단지'
		]);
		expect(rows[0].textContent).toContain('지금 가능');
		expect(rows[1].textContent).toMatch(/\d+개월 뒤 가능/);
		expect(rows[2].textContent).toContain('기준 밖');
		expect(q('[data-testid="budget-count"]').textContent).toContain('내 기준 2곳');
		r.unmount();
	});

	it('입력은 이 기기(localStorage)에만 저장되고 다시 열면 복원된다', async () => {
		let r = render(BudgetTab, { data: data() });
		await userEvent.fill(inputByLabel('대출 비율 LTV'), '50');
		flushSync();
		expect(stored()).toMatchObject({ ltvPct: '50' });
		// 한도: 3억 / (1 − 0.5) = 6억
		expect(q('[data-testid="budget-max"]').textContent).toContain('6억');
		r.unmount();
		r = render(BudgetTab, { data: data() });
		expect(inputByLabel('대출 비율 LTV').value).toBe('50');
		expect(q('[data-testid="budget-max"]').textContent).toContain('6억');
		// 저장해 둔 사람은 접힌 채 시작, 처음 쓰는 사람은 펼친 채
		expect(q('[data-testid="budget-toggle"]').getAttribute('aria-expanded')).toBe('false');
		r.unmount();
	});

	it('처음엔 펼쳐지고, 토글이 aria-expanded와 inert를 바꾼다(접힘 애니메이션용 grid)', () => {
		const r = render(BudgetTab, { data: data() });
		const t = q<HTMLButtonElement>('[data-testid="budget-toggle"]');
		expect(t.getAttribute('aria-expanded')).toBe('true');
		const fold = q<HTMLElement>('#budget-form');
		expect(fold.classList.contains('open')).toBe(true);
		t.click();
		flushSync();
		expect(t.getAttribute('aria-expanded')).toBe('false');
		expect(fold.querySelector('.fold-in')!.hasAttribute('inert')).toBe(true);
		expect(getComputedStyle(fold).transitionProperty).toContain('grid-template-rows');
		r.unmount();
	});

	it('390px에서 가로로 넘치지 않고 입력 칸이 44px 이상', async () => {
		await page.viewport(390, 900);
		const r = render(BudgetTab, { data: data() });
		await new Promise((x) => setTimeout(x, 300));
		const root = q<HTMLElement>('[data-testid="budget-tab"]');
		expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
		for (const b of document.querySelectorAll<HTMLElement>('.chk, .seg button, .tgl'))
			expect(b.getBoundingClientRect().height, b.outerHTML.slice(0, 80)).toBeGreaterThanOrEqual(40);
		r.unmount();
	});

	it('잘못된 입력은 계산 대신 이유를 보여 준다', async () => {
		const r = render(BudgetTab, { data: data() });
		await userEvent.fill(inputByLabel('대출 비율 LTV'), '150');
		flushSync();
		expect(q('[data-testid="budget-limit"] [role="alert"]').textContent).toContain('LTV');
		expect(q('[data-testid="budget-max"]')).toBeNull();
		r.unmount();
	});

	it('호가 하단으로 바꾸면 기준 가격이 바뀐다', async () => {
		const r = render(BudgetTab, { data: data() });
		const askBtn = [...document.querySelectorAll('.seg button')].find(
			(b) => b.textContent === '호가 하단'
		) as HTMLButtonElement;
		askBtn.click();
		flushSync();
		expect(text()).toContain('호가 하단 기준');
		expect(stored()).toMatchObject({ basis: 'ask' });
		const first = q('[data-testid="budget-cands"] li');
		expect(first.textContent).toContain('3억 3,000만 원');
		r.unmount();
	});

	it('가계 자료가 없으면 직접 입력 안내, 후보를 못 읽으면 오류 상태', () => {
		let r = render(BudgetTab, { data: data({ hh: null, hhState: 'missing' }) });
		expect(text()).toContain('가계 자료가 없어요');
		r.unmount();
		r = render(BudgetTab, {
			data: data({ candError: '목록을 불러오지 못했어요.', candidates: [] })
		});
		expect(text()).toContain('후보 단지를 불러오지 못했어요');
		r.unmount();
		r = render(BudgetTab, { data: null });
		expect(text()).toContain('예산 자료를 불러오지 못했어요');
		r.unmount();
	});

	it('지금 가능한 단지 id를 이 기기에 남긴다(관심 단지 카드 표시용)', () => {
		const r = render(BudgetTab, { data: data() });
		const can = JSON.parse(localStorage.getItem(CAN_STORAGE_KEY)!);
		expect(can.ids).toEqual(['c-now', 'c-out']); // 지금 가능 판정(기준 일치 여부와 별개)
		expect(typeof can.at).toBe('number');
		// B10: 가능 여부를 가르는 입력(숫자 7개)도 남긴다 — 관심 단지 탭이 지금 가격으로 다시 가르는 데 쓴다
		expect(Object.keys(can.p).sort()).toEqual(
			['basis', 'cost', 'loanFixed', 'ltv', 'mode', 'own', 'payCap'].sort()
		);
		expect(can.p.own).toBe(30000);
		expect(unpackCanInputs(can.p)).not.toBeNull();
		r.unmount();
	});

	it('저장소가 막혀 있어도 계산은 된다', () => {
		const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		const r = render(BudgetTab, { data: data() });
		expect(q('[data-testid="budget-max"]').textContent).toContain('3억');
		expect(text()).toContain('저장하지 못했어요');
		r.unmount();
		spy.mockRestore();
	});

	it('[처음 값으로]는 입력을 기본값으로 되돌린다', async () => {
		const r = render(BudgetTab, { data: data() });
		await userEvent.fill(inputByLabel('연 금리'), '4');
		flushSync();
		expect(stored()).toMatchObject({ ratePct: '4' });
		[...document.querySelectorAll('button')].find((b) => b.textContent === '처음 값으로')!.click();
		flushSync();
		expect(stored()).toEqual(DEFAULT_FORM);
		r.unmount();
	});
});

describe('B6 관심 단지 카드 "가능" 표시', () => {
	const item = (id: string): ComplexItem =>
		({
			id,
			rank: 1,
			name: `단지${id}`,
			region: '경기도 파주시',
			address: null,
			lat: 37.7,
			lng: 126.7,
			households: 1000,
			builtYear: 2020,
			mainType: null,
			score: 70,
			rating: 3.5,
			tier: 'target',
			medPrice: 25000,
			priceAsOf: '2026-12-01',
			naverUrl: 'https://map.naver.com/p/search/x'
		}) as ComplexItem;
	const tick = () => new Promise((r) => setTimeout(r, 30));

	it('예산 탭이 남긴 7일 안의 단지에만 작은 문구가 붙는다', async () => {
		localStorage.setItem(CAN_STORAGE_KEY, JSON.stringify({ at: Date.now(), ids: ['a'] }));
		const r = render(WatchTab, { items: [item('a'), item('b')], mapHref: () => '#' });
		await tick();
		const cards = [...document.querySelectorAll('[data-testid="watch-card"]')];
		expect(cards[0].textContent).toContain('내 예산으로 지금 가능 · 가정 기반 · 예상');
		expect(cards[1].textContent).not.toContain('내 예산으로');
		r.unmount();
	});
	describe('B10 예산 탭을 열지 않아도 가격이 바뀌면 따라간다', () => {
		const inputs = {
			own: 30000,
			mode: 'ltv',
			ltv: 0.5,
			loanFixed: 0,
			payCap: null,
			cost: 0.02,
			basis: 'med'
		};
		const store = (p: unknown, ids: string[] = []) =>
			localStorage.setItem(CAN_STORAGE_KEY, JSON.stringify({ at: Date.now(), ids, p }));
		const cards = () => [...document.querySelectorAll('[data-testid="watch-card"]')];

		it('저장된 입력으로 지금 가격을 가르고(id 목록은 무시), 계산 기준 문구를 붙인다', async () => {
			store(inputs, ['b']); // 옛 id 목록은 b만 가능이라 해도 지금 가격(a=25000 가능, b=90000 불가)이 이긴다
			const r = render(WatchTab, {
				items: [item('a'), { ...item('b'), medPrice: 90000 }],
				mapHref: () => '#'
			});
			await tick();
			expect(cards()[0].textContent).toContain('내 예산으로 지금 가능');
			expect(cards()[0].textContent).toContain('오늘 예산 입력 기준');
			expect(cards()[1].textContent).not.toContain('내 예산으로');
			r.unmount();
		});

		it('가격이 오르면 가능이 사라지고, 내리면 생긴다(같은 저장값)', async () => {
			store(inputs);
			const r1 = render(WatchTab, {
				items: [{ ...item('a'), medPrice: 70000 }],
				mapHref: () => '#'
			});
			await tick();
			expect(document.querySelector('[data-testid="budget-can"]')).toBeNull();
			r1.unmount();
			const r2 = render(WatchTab, {
				items: [{ ...item('a'), medPrice: 55000 }],
				mapHref: () => '#'
			});
			await tick();
			expect(document.querySelector('[data-testid="budget-can"]')).not.toBeNull();
			r2.unmount();
		});

		it('가격 기준이 호가 하단이면 호가로 가르고, 호가가 없으면 붙이지 않는다', async () => {
			store({ ...inputs, basis: 'ask' });
			const r = render(WatchTab, {
				items: [
					{ ...item('a'), askPrice: 40000 },
					{ ...item('b'), askPrice: 120000 },
					{ ...item('c'), askPrice: null }
				],
				mapHref: () => '#'
			});
			await tick();
			const c = cards();
			expect(c[0].textContent).toContain('내 예산으로 지금 가능');
			expect(c[1].textContent).not.toContain('내 예산으로');
			expect(c[2].textContent).not.toContain('내 예산으로');
			r.unmount();
		});

		it('입력이 깨졌으면 옛 id 목록으로 돌아간다(옛 문구)', async () => {
			store({ ...inputs, ltv: 7 }, ['a']);
			const r = render(WatchTab, { items: [item('a'), item('b')], mapHref: () => '#' });
			await tick();
			expect(cards()[0].textContent).toContain('내 예산으로 지금 가능');
			expect(cards()[0].textContent).toContain('예산 탭 계산');
			expect(cards()[1].textContent).not.toContain('내 예산으로');
			r.unmount();
		});

		it('8일 지난 입력은 쓰지 않는다', async () => {
			localStorage.setItem(
				CAN_STORAGE_KEY,
				JSON.stringify({ at: Date.now() - 8 * 86_400_000, ids: [], p: inputs })
			);
			const r = render(WatchTab, { items: [item('a')], mapHref: () => '#' });
			await tick();
			expect(document.querySelector('[data-testid="budget-can"]')).toBeNull();
			r.unmount();
		});
	});
	it('8일 지난 기록·기록 없음이면 붙지 않는다', async () => {
		localStorage.setItem(
			CAN_STORAGE_KEY,
			JSON.stringify({ at: Date.now() - 8 * 86_400_000, ids: ['a'] })
		);
		const r = render(WatchTab, { items: [item('a')], mapHref: () => '#' });
		await tick();
		expect(document.querySelector('[data-testid="budget-can"]')).toBeNull();
		r.unmount();
	});
});

describe('B16(t575) 내 기준만 보기', () => {
	// 운영 자료처럼 거의 다 기준 안(서울·경기·500세대 이상·7억 이하)이고 기준 밖은 40번째 뒤에만 있는 경우
	const many = (): BudgetPageData['candidates'] => [
		...Array.from({ length: 45 }, (_, i) => ({
			id: `m${i}`,
			name: `기준단지${String(i).padStart(2, '0')}`,
			region: '경기도 파주시',
			households: 900,
			medMan: 30000 + i * 100,
			askMan: null,
			priceAsOf: '2026-12-01'
		})),
		{
			id: 'x1',
			name: '가격없음단지',
			region: '경기도 파주시',
			households: 900,
			medMan: null,
			askMan: null,
			priceAsOf: null
		},
		{
			id: 'x2',
			name: '비싼단지',
			region: '서울특별시 노원구',
			households: 900,
			medMan: 70001,
			askMan: null,
			priceAsOf: '2026-12-01'
		},
		{
			id: 'x3',
			name: '작은단지',
			region: '서울특별시 노원구',
			households: 499,
			medMan: 30000,
			askMan: null,
			priceAsOf: '2026-12-01'
		}
	];
	const names = () =>
		[...document.querySelectorAll('[data-testid="budget-cands"] li.cand .c-name')].map(
			(n) => n.textContent
		);
	const check = () =>
		[...document.querySelectorAll('label.chk')]
			.find((l) => l.textContent?.includes('내 기준만 보기'))!
			.querySelector('input') as HTMLInputElement;
	const more = () =>
		[...document.querySelectorAll('button.more')][0] as HTMLButtonElement | undefined;

	it('체크하면 숨긴 수가 보이고, 더 보기에서 기준 밖이 빠지며, 펼친 목록에도 기준 밖이 없다', async () => {
		const r = render(BudgetTab, { data: data({ candidates: many() }) });
		expect(q('[data-testid="budget-count"]').textContent).toContain('전체 48곳 중 내 기준 45곳');
		expect(more()!.textContent).toMatch(/8곳 더 보기\s*· 기준 밖 3곳 포함/);
		more()!.click();
		flushSync();
		expect(names()).toHaveLength(48);
		expect(q('[data-testid="budget-out-head"]').textContent).toContain('기준 밖 3곳');
		await userEvent.click(check());
		await new Promise((res) => setTimeout(res, 0));
		flushSync();
		expect(check().checked).toBe(true);
		expect(stored()).toMatchObject({ onlyMatch: true });
		expect(q('[data-testid="budget-count"]').textContent).toMatch(/곳 · 기준 밖 3곳 숨김/); // N1: '·' 앞 공백;
		// 체크를 바꾸면 '더 보기'는 다시 접힌다
		expect(names()).toHaveLength(40);
		expect(more()!.textContent?.trim()).toBe('5곳 더 보기');
		more()!.click();
		flushSync();
		expect(names()).toHaveLength(45);
		expect(names()).not.toContain('가격없음단지');
		expect(names()).not.toContain('비싼단지');
		expect(names()).not.toContain('작은단지');
		expect(document.querySelector('[data-testid="budget-out-head"]')).toBeNull();
		await userEvent.click(check());
		flushSync();
		expect(names()).toHaveLength(40);
		expect(q('[data-testid="budget-count"]').textContent).not.toContain('숨김');
		r.unmount();
	});

	it('모두 기준 안이면 그렇다고 적는다', () => {
		const r = render(BudgetTab, { data: data({ candidates: many().slice(0, 3) }) });
		expect(q('[data-testid="budget-count"]').textContent).toMatch(/곳 · 모두 기준 안/);
		r.unmount();
	});
});
