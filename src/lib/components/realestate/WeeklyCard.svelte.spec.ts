/**
 * B3-8 이번 주 변화 카드: 묶음별 표시 · 없는 묶음은 숨김 · 오름 빨강/내림 파랑(부호·글자 함께) ·
 * 단지 줄은 시트 열기 · 청약 줄은 청약 탭 링크 · 관심 단지 탭에서의 위치.
 */
import '../../../app.css';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComplexItem } from '$lib/maps/points';
import type { WeeklyModel } from '$lib/realestate/weekly';
import WatchTab from './WatchTab.svelte';
import WeeklyCard from './WeeklyCard.svelte';

const W: WeeklyModel = {
	today: '2026-12-09',
	since: '2026-12-03',
	added: [{ id: 'n1', name: '새단지', region: '경기도 파주시' }],
	addedMore: 2,
	gone: [{ id: 'g1', name: '없어진단지', region: '', note: '12월 5일까지 확인' }],
	goneMore: 0,
	moves: [
		{
			id: 'u1',
			name: '오른단지',
			region: '',
			kind: 'ask',
			from: 60000,
			to: 63000,
			delta: 3000,
			pct: 5,
			days: 7
		},
		{
			id: 'd1',
			name: '내린단지',
			region: '',
			kind: 'med',
			from: 50000,
			to: 49000,
			delta: -1000,
			pct: -2,
			days: 3
		}
	],
	movesMore: 1,
	subs: [{ id: 's1', name: '청약공고', region: '서울', startText: '12월 12일', whenText: 'D-3' }],
	subsMore: 0
};

describe('WeeklyCard', () => {
	it('전역 CSS와 함께: 보조 줄이 실제로 보이고(.sub 전역 규칙과 안 겹침) 오름·내림 색이 다르다', async () => {
		const { container } = render(WeeklyCard, { weekly: W, onopen: () => {}, subsHref: '#' });
		for (const el of container.querySelectorAll<HTMLElement>('.l > span')) {
			expect(el.getBoundingClientRect().height).toBeGreaterThan(8);
		}
		const up = getComputedStyle(container.querySelector('.r.up')!).color;
		const down = getComputedStyle(container.querySelector('.r.down')!).color;
		expect(up).not.toBe(down);
	});

	it('네 묶음·기간·더보기 수 · 오름 빨강 / 내림 파랑(부호+글자) · 색 배지 없음', async () => {
		const { container } = render(WeeklyCard, {
			weekly: W,
			onopen: () => {},
			subsHref: '/r?tab=subs'
		});
		const t = container.textContent!;
		expect(t).toContain('이번 주 변화');
		expect(t).toContain('지난 7일 · 12월 3일 ~ 12월 9일');
		expect(t).toContain('외 1곳'); // 변화
		expect(t).toContain('외 2곳'); // 새 단지
		const up = container.querySelector('.r.up')!;
		const down = container.querySelector('.r.down')!;
		expect(up.textContent).toContain('+3,000만');
		expect(up.textContent).toContain('+5.0%');
		expect(down.textContent).toContain('\u22121,000만');
		expect(down.textContent).toContain('\u22122.0%');
		expect(down.querySelector('.sr-only')!.textContent).toContain('하락');
		expect(container.querySelector('[data-testid="weekly-moves"]')!.textContent).toContain(
			'최저 호가 6억 → 6억 3,000만 · 7일간'
		);
		expect(container.querySelector('[data-testid="weekly-moves"]')!.textContent).toContain(
			'실거래 중앙값 5억 → 4억 9,000만 · 3일간'
		);
		expect(container.querySelector('[data-testid="weekly-gone"]')!.textContent).toContain(
			'12월 5일까지 확인'
		);
		const a = container.querySelector('[data-testid="weekly-subs"] a') as HTMLAnchorElement;
		expect(a.getAttribute('href')).toBe('/r?tab=subs');
		expect(a.textContent).toContain('D-3');
		expect(a.textContent).toContain('12월 12일 접수 시작');
		expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
	});

	it('자료가 없는 묶음은 통째로 숨긴다', async () => {
		const { container } = render(WeeklyCard, {
			weekly: { ...W, added: [], addedMore: 0, gone: [], subs: [], movesMore: 0 },
			onopen: () => {},
			subsHref: '#'
		});
		expect(container.querySelector('[data-testid="weekly-moves"]')).not.toBeNull();
		for (const k of ['added', 'gone', 'subs'])
			expect(container.querySelector(`[data-testid="weekly-${k}"]`)).toBeNull();
		expect(container.textContent).not.toContain('외 ');
	});

	it('단지 줄을 누르면 그 id로 열기 호출', async () => {
		const onopen = vi.fn();
		const { container } = render(WeeklyCard, { weekly: W, onopen, subsHref: '#' });
		(container.querySelector('[data-testid="weekly-moves"] button') as HTMLButtonElement).click();
		(container.querySelector('[data-testid="weekly-gone"] button') as HTMLButtonElement).click();
		expect(onopen.mock.calls.map((c) => c[0])).toEqual(['u1', 'g1']);
	});
});

const mk = (id: string, name: string): ComplexItem => ({
	id,
	rank: 1,
	name,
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
	medPrice: 59600,
	priceAsOf: '2026-11-04',
	naverUrl: 'https://map.naver.com/p/search/x'
});

describe('WatchTab 안의 이번 주 변화', () => {
	it('weekly가 있으면 단지 묶음 앞에 · 없으면 카드 없음', async () => {
		const items = [mk('u1', '오른단지')];
		const a = render(WatchTab, { items, weekly: W, subsHref: '#', mapHref: () => '#' });
		const card = a.container.querySelector('[data-testid="weekly-card"]')!;
		const firstGroup = a.container.querySelector('section.grp')!;
		expect(
			card.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		a.unmount();
		const b = render(WatchTab, { items, mapHref: () => '#' });
		expect(b.container.querySelector('[data-testid="weekly-card"]')).toBeNull();
	});

	it('카드의 단지 줄을 누르면 그 단지 점수 시트가 열린다(없는 단지는 열지 않음)', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }));
		const { container } = render(WatchTab, {
			items: [mk('u1', '오른단지')],
			weekly: W,
			subsHref: '#',
			mapHref: () => '#'
		});
		(container.querySelector('[data-testid="weekly-moves"] button') as HTMLButtonElement).click();
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="score-sheet"]')).not.toBeNull()
		);
		expect(document.querySelector('[data-testid="score-sheet"]')!.textContent).toContain(
			'오른단지'
		);
		vi.restoreAllMocks();
	});
});

describe('B3 리뷰 L-1·Nit-3', () => {
	it('아주 작은 상승: +50만 +<0.1%, 상승 색 · 마이너스 없음', async () => {
		const tiny: WeeklyModel = {
			...W,
			moves: [
				{
					id: 't',
					name: '작은단지',
					region: '',
					kind: 'ask',
					from: 150000,
					to: 150050,
					delta: 50,
					pct: 0.0333,
					days: 4
				}
			]
		};
		const { container } = render(WeeklyCard, { weekly: tiny, onopen: () => {}, subsHref: '#' });
		const r = container.querySelector('.r.up')!;
		expect(r.textContent).toContain('+50만');
		expect(r.textContent).toContain('+<0.1%');
		expect(r.textContent).not.toContain('\u2212');
	});

	it('다시 그려도 나타남 순서(--i)는 0부터(누적되지 않음)', async () => {
		const { container, rerender } = render(WeeklyCard, {
			weekly: W,
			onopen: () => {},
			subsHref: '#'
		});
		const idx = () =>
			[...container.querySelectorAll('li')].map((l) =>
				(l as HTMLElement).style.getPropertyValue('--i')
			);
		const first = idx();
		expect(first).toEqual(['0', '1', '2', '3', '4']);
		await rerender({ weekly: { ...W, moves: [...W.moves].reverse() } });
		expect(idx()).toEqual(first);
		await rerender({ weekly: { ...W, moves: W.moves.slice(0, 1) } });
		expect(idx()).toEqual(['0', '1', '2', '3']);
	});
});
