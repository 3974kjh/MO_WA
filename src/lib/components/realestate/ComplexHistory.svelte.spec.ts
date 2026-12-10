/**
 * B3-7 단지별 시세 추이 그래프: 적은 기록(3일)도 자연스럽게 · 많은 기록의 기간 선택 · 상태(불러오는 중·실패·없음) ·
 * 단지를 열 때만 요청 · 빨강/파랑 변화 표기.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { HistoryPoint } from '$lib/realestate/history';
import ComplexHistory from './ComplexHistory.svelte';
import ExactPopover from '../ui/ExactPopover.svelte';
import { exactPopover } from '../ui/exactValue.svelte';

const pt = (d: string, med: number | null, askMin: number | null = null): HistoryPoint => ({
	d,
	med,
	askMin,
	askMax: null
});
const ok = (points: HistoryPoint[], capped = false) =>
	new Response(JSON.stringify({ id: 'x', points, capped }), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});
let n = 0;
const nextId = () => `cid-${++n}`;
const ready = (c: HTMLElement) =>
	vi.waitFor(() => expect(c.querySelector('[aria-busy="false"]')).not.toBeNull());

afterEach(() => vi.restoreAllMocks());

describe('ComplexHistory', () => {
	it('3일치: 점 3개씩 · 기록 3일 쌓이는 중 · 기간 선택 없음 · 변화는 부호와 색(오름 빨강)', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				ok([
					pt('2026-12-07', 59000, 60000),
					pt('2026-12-08', 59500, 61000),
					pt('2026-12-09', 59600, 63000)
				])
			);
		const id = nextId();
		const { container } = render(ComplexHistory, { id });
		await ready(container);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(String(spy.mock.calls[0]![0])).toBe(`/realestate/complex/${id}/history`);
		expect(container.querySelectorAll('circle.dot.med')).toHaveLength(3);
		expect(container.querySelectorAll('circle.dot.ask')).toHaveLength(3);
		expect(container.querySelector('path.ln.med')).not.toBeNull();
		expect(container.querySelector('path.ln.ask')).not.toBeNull();
		expect(container.querySelector('[data-testid="history-record"]')!.textContent).toContain(
			'기록 3일 · 쌓이는 중'
		);
		expect(container.querySelector('.seg')).toBeNull();
		const ups = [...container.querySelectorAll('.c.up')];
		expect(ups).toHaveLength(2);
		expect(ups[1]!.textContent).toContain('+3,000만');
		expect(ups[1]!.textContent).toContain('+5.0%');
		expect(ups[1]!.textContent).toContain('2일간');
		expect(getComputedStyle(ups[1]!).fontWeight).toBe('700');
		expect(ups[1]!.querySelector('.sr-only')!.textContent).toContain('상승');
		// 선은 점선(호가)과 실선(중앙값)이 구분된다
		expect(getComputedStyle(container.querySelector('path.ln.ask')!).strokeDasharray).not.toBe(
			'none'
		);
		expect(getComputedStyle(container.querySelector('path.ln.med')!).strokeDasharray).toBe('none');
	});

	it('내린 값은 파랑 클래스 · 같으면 변동 없음(보합)', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			ok([pt('2026-12-07', 60000, 50000), pt('2026-12-09', 59000, 50000)])
		);
		const { container } = render(ComplexHistory, { id: nextId() });
		await ready(container);
		expect(container.querySelector('.c.down')!.textContent).toContain('\u22121,000만');
		const flat = container.querySelector('.c.flat')!;
		expect(flat.textContent).toContain('변동 없음');
		// 보합은 보이는 글자가 이미 "변동 없음"이라 스크린리더용 말을 덧붙이지 않는다(한 번만 읽힘, B14 리뷰 N4b)
		expect(flat.querySelector('.sr-only')).toBeNull();
		expect(flat.textContent!.match(/변동 없음/g)).toHaveLength(1);
		// 오르내림은 색만으로 전하지 않도록 스크린리더용 말이 붙는다
		expect(container.querySelector('.c.down .sr-only')).not.toBeNull();
	});

	it('기록 1일: 점 하나 · 선 없음 · 변화 줄 없음', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([pt('2026-12-09', 59600)]));
		const { container } = render(ComplexHistory, { id: nextId() });
		await ready(container);
		expect(container.querySelectorAll('circle.dot')).toHaveLength(1);
		expect(container.querySelector('path.ln')).toBeNull();
		expect(container.querySelector('.c')).toBeNull();
		expect(container.querySelector('[data-testid="history-record"]')!.textContent).toContain(
			'기록 1일'
		);
	});

	it('기록 없음: 안내 문구', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([]));
		const { container } = render(ComplexHistory, { id: nextId() });
		await ready(container);
		expect(container.querySelector('[data-testid="history-empty"]')!.textContent).toContain(
			'아직 쌓인 시세 기록이 없어요'
		);
	});

	it('실패하면 안내 + 다시 시도로 한 번 더 요청(성공하면 그래프)', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response('{}', { status: 500 }))
			.mockResolvedValueOnce(ok([pt('2026-12-09', 59600)]));
		const { container } = render(ComplexHistory, { id: nextId() });
		await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
		expect(container.querySelector('[role="alert"]')!.textContent).toContain('불러오지 못했어요');
		(container.querySelector('.retry') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(container.querySelector('circle.dot')).not.toBeNull());
		expect(spy).toHaveBeenCalledTimes(2);
		expect(container.querySelector('[role="alert"]')).toBeNull();
	});

	it('불러오는 동안은 같은 높이 뼈대(aria-busy)', async () => {
		let resolve!: (r: Response) => void;
		vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise((r) => (resolve = r)));
		const { container } = render(ComplexHistory, { id: nextId() });
		const root = container.querySelector('[data-testid="complex-history"]') as HTMLElement;
		expect(root.getAttribute('aria-busy')).toBe('true');
		expect(container.querySelector('.skel')).not.toBeNull();
		expect(root.getBoundingClientRect().height).toBeGreaterThanOrEqual(160);
		resolve(ok([pt('2026-12-09', 1)]));
		await ready(container);
	});

	it('기록이 31일 이상이면 기간 선택(1개월·3개월·전체) — 고르면 점 수와 기록 표기가 바뀐다', async () => {
		const start = Date.UTC(2026, 9, 1);
		const pts = Array.from({ length: 70 }, (_, i) =>
			pt(new Date(start + i * 86_400_000).toISOString().slice(0, 10), 50000 + i * 10)
		);
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(pts));
		const { container } = render(ComplexHistory, { id: nextId() });
		await ready(container);
		const btns = [...container.querySelectorAll('.seg button')] as HTMLButtonElement[];
		expect(btns.map((b) => b.textContent)).toEqual(['1개월', '3개월', '전체']);
		expect(btns[2]!.getAttribute('aria-pressed')).toBe('true');
		// 전체(70일) = 점은 31개 넘어 찍지 않고 선만
		expect(container.querySelectorAll('circle.dot')).toHaveLength(0);
		btns[0]!.click();
		await vi.waitFor(() => expect(container.querySelectorAll('circle.dot.med')).toHaveLength(31));
		expect(btns[0]!.getAttribute('aria-pressed')).toBe('true');
		// 기록 일수 라벨은 전체 기준 그대로
		expect(container.querySelector('[data-testid="history-record"]')!.textContent).toContain(
			'기록 70일'
		);
	});

	it('같은 단지를 다시 열면(60초 안) 다시 요청하지 않는다 · 다른 단지는 요청', async () => {
		const spy = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => ok([pt('2026-12-09', 1)]));
		const id = nextId();
		const a = render(ComplexHistory, { id });
		await ready(a.container);
		a.unmount();
		const b = render(ComplexHistory, { id });
		await ready(b.container);
		expect(spy).toHaveBeenCalledTimes(1);
		b.unmount();
		const c = render(ComplexHistory, { id: nextId() });
		await ready(c.container);
		expect(spy).toHaveBeenCalledTimes(2);
	});
});

describe('B3 리뷰 M-1·L-2·L-1: Y축 라벨·눈금·작은 변화', () => {
	const big = [
		pt('2026-12-07', 104888, 161500),
		pt('2026-12-08', 120000, 158000),
		pt('2026-12-09', 110000, 160000)
	];
	for (const width of [390, 768, 1280]) {
		it(`${width}px: 10억 이상 라벨이 짧은 표기로, svg 안에 전부 들어간다(앞자리 잘림 없음)`, async () => {
			await page.viewport(width, 900);
			expect(document.documentElement.clientWidth).toBe(width);
			vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(big));
			const { container } = render(ComplexHistory, { id: nextId() });
			await ready(container);
			const svg = container.querySelector('svg.plot') as SVGSVGElement;
			const labels = [...container.querySelectorAll<SVGTextElement>('text.yl')];
			expect(labels.map((t) => t.textContent)).toEqual(['16.2억', '10.5억']);
			await vi.waitFor(() => {
				const box = svg.getBoundingClientRect();
				for (const t of labels) {
					const r = t.getBoundingClientRect();
					expect(r.left).toBeGreaterThanOrEqual(box.left - 0.5);
				}
				// 라벨 오른쪽 끝이 첫 점보다 왼쪽(겹치지 않음)
				const firstDot = Math.min(
					...[...container.querySelectorAll('circle.dot')].map(
						(c) => c.getBoundingClientRect().left
					)
				);
				for (const t of labels) expect(t.getBoundingClientRect().right).toBeLessThan(firstDot);
			});
			// 그래프 폭은 설계상 최대 380px(넓은 화면에서도 같은 비율) — 390px 화면에선 그보다 좁게 그려진다
			const sw = svg.getBoundingClientRect().width;
			expect(sw).toBeGreaterThan(300);
			expect(sw).toBeLessThanOrEqual(380);
		});
	}

	it('라벨 글자가 커져도(글꼴·확대) 실제 잰 폭으로 여백을 잡아 잘리지 않는다', async () => {
		const st = document.createElement('style');
		st.textContent = 'svg.plot text.yl{font-size:22px !important}';
		document.head.appendChild(st);
		try {
			vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(big));
			const { container } = render(ComplexHistory, { id: nextId() });
			await ready(container);
			const svg = container.querySelector('svg.plot') as SVGSVGElement;
			await vi.waitFor(() => {
				const box = svg.getBoundingClientRect();
				for (const t of container.querySelectorAll<SVGTextElement>('text.yl'))
					expect(t.getBoundingClientRect().left).toBeGreaterThanOrEqual(box.left - 0.5);
			});
		} finally {
			st.remove();
		}
	});

	it('격자선 위치 = 라벨 값의 위치(같은 스케일): 라벨 값과 같은 값의 점은 그 선 위에 찍힌다', async () => {
		// 7억/6.9억 = 눈금 값 그대로인 자료(반올림 차이 없음)
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([pt('2026-12-09', 69000, 70000)]));
		const { container } = render(ComplexHistory, { id: nextId() });
		await ready(container);
		const lines = [...container.querySelectorAll<SVGLineElement>('line.grid')];
		const labels = [...container.querySelectorAll<SVGTextElement>('text.yl')];
		expect(labels.map((t) => t.textContent)).toEqual(['7억', '6.9억']);
		expect(lines.map((l) => l.dataset.tick)).toEqual(['70000', '69000']);
		const ask = container.querySelector('circle.dot.ask') as SVGCircleElement;
		const med = container.querySelector('circle.dot.med') as SVGCircleElement;
		expect(Number(ask.getAttribute('cy'))).toBeCloseTo(Number(lines[0]!.getAttribute('y1')), 5);
		expect(Number(med.getAttribute('cy'))).toBeCloseTo(Number(lines[1]!.getAttribute('y1')), 5);
		// 라벨도 같은 높이(+3 글자 기준선)
		expect(Number(labels[0]!.getAttribute('y')) - 3).toBeCloseTo(
			Number(lines[0]!.getAttribute('y1')),
			5
		);
	});

	it('왼쪽 여백은 라벨 폭을 따른다(긴 라벨이면 첫 점이 더 오른쪽)', async () => {
		const firstCx = async (points: HistoryPoint[]) => {
			vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(points));
			const r = render(ComplexHistory, { id: nextId() });
			await ready(r.container);
			await new Promise((f) => setTimeout(f, 30));
			const cx = Math.min(
				...[...r.container.querySelectorAll('circle.dot')].map((c) => Number(c.getAttribute('cx')))
			);
			r.unmount();
			vi.restoreAllMocks();
			return cx;
		};
		const short = await firstCx([pt('2026-12-08', 70000), pt('2026-12-09', 71000)]); // 7억·7.1억
		const long = await firstCx([pt('2026-12-08', 1234500), pt('2026-12-09', 1250000)]); // 123.5억·125억
		expect(long).toBeGreaterThan(short + 3);
	});

	it('아주 작은 상승은 +<0.1%(빨강) — 부호가 어긋나지 않는다', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			ok([pt('2026-12-07', 150000), pt('2026-12-09', 150050)])
		);
		const { container } = render(ComplexHistory, { id: nextId() });
		await ready(container);
		const c = container.querySelector('.c.up')!;
		expect(c.textContent).toContain('+50만');
		expect(c.textContent).toContain('(+<0.1%)');
		expect(c.textContent).not.toContain('\u2212');
	});
});

describe('B3 리뷰 L-R1-1: 기록이 늦게 와도 팝오버가 기간 버튼을 덮지 않는다', () => {
	it('팝오버가 먼저 열리고 기간 버튼이 나중에 생기면 다시 자리를 잡는다', async () => {
		await page.viewport(768, 900);
		render(ExactPopover);
		const a = document.createElement('span');
		a.textContent = '호가 최저 16억 1,500만';
		a.style.cssText = 'display:inline-block;margin:220px 0 4px 560px';
		document.body.prepend(a);
		try {
			const pts = Array.from({ length: 40 }, (_, i) =>
				pt(new Date(Date.UTC(2026, 9, 31 + i)).toISOString().slice(0, 10), 100000 + i, 160000 + i)
			);
			let release!: () => void;
			const gate = new Promise<void>((r) => (release = r));
			vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
				await gate;
				return ok(pts);
			});
			const { container } = render(ComplexHistory, { id: nextId() });
			exactPopover.show(a, '호가 최저', '1,615,000,000원');
			const pop = () => document.getElementById('exact-popover')!.getBoundingClientRect();
			await vi.waitFor(() => expect(pop().top).toBeGreaterThan(a.getBoundingClientRect().bottom));
			release();
			await ready(container);
			const seg = () => container.querySelector('[data-popover-avoid]')!.getBoundingClientRect();
			await vi.waitFor(() => {
				const p = pop();
				const b = seg();
				expect(
					p.bottom <= b.top || p.top >= b.bottom || p.right <= b.left || p.left >= b.right
				).toBe(true);
			});
			expect(exactPopover.anchor).toBe(a);
			expect(a.getAttribute('aria-describedby')).toBe('exact-popover');
		} finally {
			exactPopover.hide();
			a.remove();
		}
	});
});
