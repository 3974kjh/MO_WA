/**
 * B10 지도 카드의 작은 시세 선: 상태(불러오는 중·없음·쌓이는 중·실패·정상) · 빨강/파랑 · 고정 높이 · 열었을 때만 요청 · 카드 안에 온전히.
 */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { HistoryPoint } from '$lib/realestate/history';
import type { LocatedItem } from '$lib/maps/points';
import ComplexSpark from './ComplexSpark.svelte';
import ComplexInfo from './ComplexInfo.svelte';

const pt = (d: string, med: number | null, askMin: number | null = null): HistoryPoint => ({
	d,
	med,
	askMin,
	askMax: null
});
const ok = (points: HistoryPoint[]) =>
	new Response(JSON.stringify({ id: 'x', points, capped: false }), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});
let n = 0;
const nextId = () => `spark-${++n}`;
const settled = (c: HTMLElement) =>
	vi.waitFor(() => expect(c.querySelector('[aria-busy="false"]')).not.toBeNull(), {
		timeout: 5000
	});
const slotH = (c: HTMLElement) =>
	Math.round(c.querySelector('[data-testid="complex-spark"]')!.getBoundingClientRect().height);

afterEach(() => vi.restoreAllMocks());

/** CSS 변수를 실제 색(rgb)으로 푼다 — 클래스 이름이 아니라 화면에 보이는 색을 비교하려고(B10 변이 F15: .c.up을 down 색으로 바꿔도 통과하던 구멍) */
const resolved = (cssVar: string) => {
	const probe = document.createElement('span');
	probe.style.color = `var(${cssVar})`;
	document.body.append(probe);
	const c = getComputedStyle(probe).color;
	probe.remove();
	return c;
};

describe('ComplexSpark', () => {
	it('오른 시세: 강조색 선 한 줄 + 회색 바탕선, 변화는 빨강(상승)·굵게, 스크린리더용 방향 글자', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				ok([pt('2026-12-01', 58000), pt('2026-12-05', 59000), pt('2026-12-09', 59600)])
			);
		const id = nextId();
		const { container } = render(ComplexSpark, { id });
		await settled(container);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(String(spy.mock.calls[0]![0])).toBe(`/realestate/complex/${id}/history`);
		const ln = container.querySelector('path.ln')!;
		expect(ln.getAttribute('d')!.startsWith('M')).toBe(true);
		expect(getComputedStyle(ln).stroke).not.toBe('none');
		const c = container.querySelector('[data-testid="spark-change"]')!;
		expect(c.classList.contains('up')).toBe(true);
		// 상승 = 빨강, 하락 = 파랑(실제 색으로 확인): 두 색은 서로 달라야 한다
		expect(resolved('--color-up')).not.toBe(resolved('--color-down'));
		expect(getComputedStyle(c).color).toBe(resolved('--color-up'));
		expect(c.textContent).toContain('+1,600만');
		expect(c.textContent).toContain('+2.8%');
		expect(c.querySelector('.sr-only')!.textContent).toContain('상승');
		expect(getComputedStyle(c).fontWeight).toBe('700');
		expect(container.querySelector('svg')!.getAttribute('aria-label')).toContain('상승');
		// 선은 한 줄뿐(호가 선·점 없음) — 회색 바탕선 + 강조색 한 가지
		expect(container.querySelectorAll('path.ln')).toHaveLength(1);
		expect(container.querySelectorAll('circle')).toHaveLength(0);
	});

	it('내린 시세는 파랑(하락), 같으면 회색 보합', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			ok([pt('2026-12-01', 60000), pt('2026-12-09', 58000)])
		);
		const a = render(ComplexSpark, { id: nextId() });
		await settled(a.container);
		const down = a.container.querySelector('[data-testid="spark-change"]')!;
		expect(down.classList.contains('down')).toBe(true);
		expect(getComputedStyle(down).color).toBe(resolved('--color-down'));
		expect(down.textContent).toContain('−2,000만');
		expect(down.querySelector('.sr-only')!.textContent).toContain('하락');
		a.unmount();

		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			ok([pt('2026-12-01', 59000), pt('2026-12-09', 59000)])
		);
		const b = render(ComplexSpark, { id: nextId() });
		await settled(b.container);
		const flat = b.container.querySelector('[data-testid="spark-change"]')!;
		expect(flat.classList.contains('flat')).toBe(true);
		expect(getComputedStyle(flat).color).toBe(resolved('--color-flat'));
		// 보이는 글자와 같은 말을 스크린리더용으로 한 번 더 붙이지 않는다(B13 리뷰 Nit-4: "변동 없음변동 없음")
		expect(flat.textContent).toBe('변동 없음');
		expect(flat.querySelector('.sr-only')).toBeNull();
		// 값이 모두 같으면 가운데 가로선
		const d = b.container.querySelector('path.ln')!.getAttribute('d')!;
		const ys = [...d.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => m[1]);
		expect(new Set(ys).size).toBe(1);
		b.unmount();
	});

	it('기록 없음·쌓이는 중은 차분한 한 줄(선·붉은 글자 없음), 높이는 그대로', async () => {
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(ok([]))
			.mockResolvedValueOnce(ok([pt('2026-12-09', 59600)]));
		const a = render(ComplexSpark, { id: nextId() });
		await settled(a.container);
		expect(a.container.querySelector('[data-testid="spark-empty"]')!.textContent).toContain(
			'아직 쌓인 시세 기록이 없어요'
		);
		expect(a.container.querySelector('path.ln')).toBeNull();
		expect(a.container.querySelector('[role="alert"]')).toBeNull();
		const h = slotH(a.container);
		a.unmount();
		const b = render(ComplexSpark, { id: nextId() });
		await settled(b.container);
		expect(b.container.querySelector('[data-testid="spark-empty"]')!.textContent).toContain(
			'쌓이는 중'
		);
		expect(slotH(b.container)).toBe(h);
		b.unmount();
	});

	it('실패하면 같은 칸에 안내와 [다시 시도], 누르면 다시 불러온다', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response('x', { status: 500 }))
			.mockResolvedValueOnce(ok([pt('2026-12-01', 58000), pt('2026-12-09', 59000)]));
		const { container } = render(ComplexSpark, { id: nextId() });
		await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull(), {
			timeout: 5000
		});
		await page.getByRole('button', { name: '다시 시도' }).click();
		await vi.waitFor(() => expect(container.querySelector('path.ln')).not.toBeNull(), {
			timeout: 5000
		});
		expect(spy).toHaveBeenCalledTimes(2);
	});

	it('불러오는 중·없음·선이 있을 때 칸 높이가 같다(레이아웃 점프 없음)', async () => {
		let release!: () => void;
		vi.spyOn(globalThis, 'fetch').mockImplementation(
			() =>
				new Promise<Response>((res) => {
					release = () => res(ok([pt('2026-12-01', 58000), pt('2026-12-09', 59000)]));
				})
		);
		const { container } = render(ComplexSpark, { id: nextId() });
		const loading = slotH(container);
		release();
		await settled(container);
		expect(container.querySelector('path.ln')).not.toBeNull();
		expect(slotH(container)).toBe(loading);
		expect(loading).toBe(88);
	});

	it('3개월보다 오래된 기록은 선에 넣지 않는다', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			ok([pt('2026-01-01', 40000), pt('2026-10-01', 58000), pt('2026-12-09', 59000)])
		);
		const { container } = render(ComplexSpark, { id: nextId() });
		await settled(container);
		const c = container.querySelector('[data-testid="spark-change"]')!;
		// 10/1 → 12/9 (최근 3개월 안): +1,000만 — 1월 값(40,000)은 변화 계산에 들어가지 않는다
		expect(c.textContent).toContain('+1,000만');
	});
});

const info: LocatedItem = {
	id: '22222222-2222-4222-8222-222222222222',
	rank: 1,
	name: '시험단지',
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
};

describe('ComplexInfo spark 켜기', () => {
	it('기본은 자리도 요청도 없다 · spark를 켠 본문(all·body)만 그 단지 1건을 불러온다', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => ok([pt('2026-12-01', 58000), pt('2026-12-09', 59000)]));
		for (const part of ['all', 'body', 'sub', 'score'] as const) {
			const { container, unmount } = render(ComplexInfo, { item: info, part });
			await new Promise((r) => setTimeout(r, 30));
			expect(container.querySelector('[data-testid="spark-slot"]')).toBeNull();
			unmount();
		}
		expect(spy).not.toHaveBeenCalled();

		for (const part of ['sub', 'score'] as const) {
			const { container, unmount } = render(ComplexInfo, { item: info, part, spark: true });
			await new Promise((r) => setTimeout(r, 30));
			expect(container.querySelector('[data-testid="spark-slot"]')).toBeNull();
			unmount();
		}
		expect(spy).not.toHaveBeenCalled();

		const body = render(ComplexInfo, { item: info, part: 'body', spark: true });
		await vi.waitFor(() => expect(body.container.querySelector('path.ln')).not.toBeNull(), {
			timeout: 5000
		});
		body.unmount();
		const all = render(ComplexInfo, { item: info, spark: true });
		await vi.waitFor(() => expect(all.container.querySelector('path.ln')).not.toBeNull(), {
			timeout: 5000
		});
		all.unmount();
		// 같은 단지는 60초 안에 한 번만 받는다(보관 공유)
		expect(spy).toHaveBeenCalledTimes(1);
		expect(String(spy.mock.calls[0]![0])).toBe(`/realestate/complex/${info.id}/history`);
	});

	it('B13 리뷰 Nit-1: 불러오는 동안의 자리 높이가 다 그린 칸과 같다(접힌 칸 28 · 보통 88)', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
			await gate;
			return ok([pt('2026-12-01', 58000), pt('2026-12-09', 59000)]);
		});
		for (const [compact, h] of [
			[true, 28],
			[false, 88]
		] as const) {
			const id = nextId();
			const { container, unmount } = render(ComplexInfo, {
				item: { ...info, id },
				part: 'body',
				spark: true,
				sparkCompact: compact
			});
			const slot = container.querySelector('[data-testid="spark-slot"]') as HTMLElement;
			// 칸 조각을 받기 전(LazyBlock 자리) — 그 뒤(조각의 불러오는 중 상태)까지 높이가 같다
			const ph = slot.querySelector('.slot') as HTMLElement | null;
			expect(ph).not.toBeNull();
			expect(Math.round(ph!.getBoundingClientRect().height)).toBe(h);
			await vi.waitFor(() =>
				expect(slot.querySelector('[data-testid="complex-spark"]')).not.toBeNull()
			);
			expect(Math.round(slot.getBoundingClientRect().height)).toBe(h);
			unmount();
		}
		release();
	});

	it('B14 리뷰 L-2: 칸 조각이 붙어도(자리 → 불러오는 중 → 다 그림) 시세 칸과 그 아래 줄의 위치가 그대로다(위 간격 10px 포함)', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
			await gate;
			return ok([pt('2026-12-01', 58000), pt('2026-12-09', 59000)]);
		});
		for (const compact of [true, false]) {
			const { container, unmount } = render(ComplexInfo, {
				item: { ...info, id: nextId() },
				spark: true,
				sparkCompact: compact
			});
			const slot = container.querySelector('[data-testid="spark-slot"]') as HTMLElement;
			const below = () => (slot.nextElementSibling as HTMLElement).getBoundingClientRect().top;
			const prev = () =>
				(slot.previousElementSibling as HTMLElement).getBoundingClientRect().bottom;
			expect(slot.querySelector('.slot')).not.toBeNull();
			const at = {
				top: slot.getBoundingClientRect().top,
				below: below(),
				gap: slot.getBoundingClientRect().top - prev()
			};
			expect(Math.round(at.gap)).toBe(10);
			await vi.waitFor(() =>
				expect(slot.querySelector('[data-testid="complex-spark"]')).not.toBeNull()
			);
			expect(slot.getBoundingClientRect().top).toBe(at.top);
			expect(below()).toBe(at.below);
			if (!compact) {
				release();
				await vi.waitFor(() => expect(slot.querySelector('path.ln')).not.toBeNull());
				expect(slot.getBoundingClientRect().top).toBe(at.top);
				expect(below()).toBe(at.below);
			}
			unmount();
		}
	});

	it('큰 차트(history)와 같은 단지를 나란히 열어도 요청은 한 번', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => ok([pt('2026-12-01', 58000), pt('2026-12-09', 59000)]));
		const id = '33333333-3333-4333-8333-333333333333';
		const a = render(ComplexInfo, { item: { ...info, id }, history: true });
		await vi.waitFor(
			() =>
				expect(a.container.querySelector('[data-testid="complex-history"] path.ln')).not.toBeNull(),
			{ timeout: 5000 }
		);
		const b = render(ComplexInfo, { item: { ...info, id }, part: 'body', spark: true });
		await vi.waitFor(() => expect(b.container.querySelector('path.ln')).not.toBeNull(), {
			timeout: 5000
		});
		expect(spy).toHaveBeenCalledTimes(1);
		a.unmount();
		b.unmount();
	});
});
