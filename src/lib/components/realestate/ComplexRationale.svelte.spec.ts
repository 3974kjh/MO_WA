/**
 * re-rationale 점수 근거 블록: 9개 막대 · 가중치 · '분석가 판단' · 근거 링크 · 상승 빨강/하락 파랑 · 리포트 링크 ·
 * 상태(불러오는 중·실패·없음·항목 점수만) · 열고 닫기 모션 · 왼쪽 색 막대 없음 · 시트를 열 때만 요청.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { buildRationaleView, type RationaleView } from '$lib/realestate/rationale';
import { rationaleJson, SCORES } from '$lib/realestate/rationale.fixture';
import ComplexRationale from './ComplexRationale.svelte';

let n = 0;
const nextId = () => 'rid-' + ++n;
const view = (
	over: Partial<Parameters<typeof buildRationaleView>[0]> = {},
	id = 'x'
): RationaleView =>
	buildRationaleView({
		id,
		pending: false,
		totalScore: 70.4,
		scores: SCORES,
		rationale: rationaleJson(),
		snaps: [
			{ as_of: '2026-12-18', score: 70.4 },
			{ as_of: '2026-12-17', score: 72 }
		],
		reportExists: true,
		...over
	});
const ok = (v: unknown) =>
	new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
const ready = (c: HTMLElement) =>
	vi.waitFor(() => expect(c.querySelector('[aria-busy="false"]')).not.toBeNull());

afterEach(() => vi.restoreAllMocks());

describe('ComplexRationale', () => {
	it("9개 항목 막대 · 가중치 · 판단 항목만 '분석가 판단' · 요청은 열 때 한 번, 경로는 /rationale", async () => {
		const id = nextId();
		const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(String(spy.mock.calls[0]![0])).toBe('/realestate/complex/' + id + '/rationale');
		const items = [...container.querySelectorAll('[data-testid="rationale-item"]')];
		expect(items).toHaveLength(9);
		expect(items.map((i) => i.getAttribute('data-key'))).toEqual([
			'transit',
			'job',
			'infra',
			'school',
			'dev',
			'complex',
			'price',
			'opinion',
			'liq'
		]);
		expect(items[0]!.textContent).toContain('교통·역세권');
		expect(items[0]!.textContent).toContain('가중치 20');
		expect(items[5]!.textContent).toContain('가중치 15');
		// transit job infra school dev = 판단 5개, 나머지 4개는 자료
		expect(container.querySelectorAll('[data-testid="rationale-judged"]')).toHaveLength(5);
		expect(items[5]!.querySelector('[data-testid="rationale-judged"]')).toBeNull();
		const w = [...container.querySelectorAll<HTMLElement>('.bar i')].map((e) => e.style.width);
		expect(w[0]).toBe('75%');
		expect(w[5]).toBe('91%');
		expect(container.querySelector('[data-testid="complex-rationale"] h4')!.textContent).toBe(
			'점수 근거'
		);
	});

	it('총점과 전일 대비: 하락은 파랑 · 항목 상승은 빨강/하락은 파랑(부호·화살표 + 읽기 전용 글자)', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		const tot = container.querySelector('[data-testid="rationale-total"]')!;
		expect(tot.textContent).toContain('70.4');
		const td = container.querySelector('[data-testid="rationale-total-delta"]')!;
		expect(td.classList.contains('down')).toBe(true);
		expect(td.textContent).toContain('▼ 1.6');
		expect(td.querySelector('.sr-only')!.textContent).toContain('하락');
		const up = container.querySelector('[data-key="transit"] .dl')!;
		const down = container.querySelector('[data-key="price"] .dl')!;
		expect(up.classList.contains('up')).toBe(true);
		expect(down.classList.contains('down')).toBe(true);
		expect(up.textContent).toContain('▲ 2');
		expect(down.textContent).toContain('▼ 1.5');
		expect(getComputedStyle(up).fontWeight).toBe('700');
	});

	it('항목을 누르면 값·산식·근거·링크가 열리고(aria-expanded) 다시 누르면 닫힌다 · 닫힌 칸은 inert', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		const row = container.querySelector<HTMLButtonElement>('[data-key="dev"] button')!;
		const panel = container.querySelector<HTMLElement>('#rat-dev')!;
		expect(row.getAttribute('aria-expanded')).toBe('false');
		expect(panel.hasAttribute('inert')).toBe(true);
		row.click();
		await vi.waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'));
		expect(panel.hasAttribute('inert')).toBe(false);
		expect(panel.textContent).toContain('dev 실제 값');
		expect(panel.textContent).toContain('dev 산식');
		expect(panel.textContent).toContain('dev 근거 문장');
		const a = panel.querySelector<HTMLAnchorElement>('a')!;
		expect(a.getAttribute('href')).toBe('https://news.example.com/a?b=1');
		expect(a.getAttribute('target')).toBe('_blank');
		expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow external');
		row.click();
		await vi.waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('false'));
	});

	it('R1 리뷰 M-1: 응답에 같은 URL 링크가 두 번 와도 오류 없이 둘 다 그린다(each key 중복 없음)', async () => {
		const id = nextId();
		const v = view({}, id);
		const dev = v.items.find((i) => i.key === 'dev')!;
		dev.links = [
			{ label: '기사 1', url: 'https://news.example.com/same' },
			{ label: '기사 2', url: 'https://news.example.com/same' }
		];
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(v));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		expect(container.querySelectorAll('[data-testid="rationale-item"]')).toHaveLength(9);
		const row = container.querySelector<HTMLButtonElement>('[data-key="dev"] button')!;
		row.click();
		await vi.waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'));
		const links = [...container.querySelectorAll<HTMLAnchorElement>('#rat-dev a')];
		expect(links).toHaveLength(2);
		expect(links[0]!.textContent).toContain('기사 1');
		expect(links[1]!.textContent).toContain('기사 2');
	});

	it('열고 닫는 높이 전환이 걸려 있다(동작 줄이기가 아니면)', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		const panel = container.querySelector<HTMLElement>('#rat-dev')!;
		const dur = getComputedStyle(panel).transitionDuration;
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!reduce) expect(dur).toContain('0.25s');
		expect(getComputedStyle(panel).transitionProperty).toContain('grid-template-rows');
	});

	it('글은 평문으로만: HTML·마크다운 문자는 해석하지 않고 그대로 보인다', async () => {
		const id = nextId();
		const r = rationaleJson();
		r.items[0] = { ...r.items[0]!, text: '<img src=x onerror=alert(1)> **굵게**' };
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({ rationale: r }, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		const panel = container.querySelector('#rat-transit')!;
		expect(panel.querySelector('img')).toBeNull();
		expect(panel.querySelector('strong')).toBeNull();
		expect(panel.textContent).toContain('<img src=x onerror=alert(1)> **굵게**');
	});

	it('리포트가 있으면 링크(앵커 포함), 없으면 링크 없음', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		const a = container.querySelector<HTMLAnchorElement>('[data-testid="rationale-report"]')!;
		expect(a.getAttribute('href')).toBe(
			'/realestate/briefs/2026-12-18/score-rationale#' + encodeURIComponent('한울마을')
		);
		const id2 = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({ reportExists: false }, id2)));
		const r2 = render(ComplexRationale, { id: id2 });
		await ready(r2.container);
		expect(r2.container.querySelector('[data-testid="rationale-report"]')).toBeNull();
	});

	it('근거는 없고 항목 점수만 있으면 막대만 + 안내(가중치·판단 표시 없음)', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({ rationale: null }, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		expect(container.querySelector('[data-testid="rationale-scores-only"]')).not.toBeNull();
		expect(container.querySelectorAll('[data-testid="rationale-item"]')).toHaveLength(9);
		expect(container.querySelector('.wt')).toBeNull();
		expect(container.querySelector('[data-testid="rationale-judged"]')).toBeNull();
		expect(container.querySelector('button[aria-expanded]')).toBeNull();
	});

	it('아무것도 없으면(또는 칸 없음 pending) 아직 점수 근거가 없어요', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			ok(view({ pending: true, scores: {}, rationale: null, snaps: [], totalScore: null }, id))
		);
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		expect(container.querySelector('[data-testid="rationale-empty"]')!.textContent).toContain(
			'아직 점수 근거가 없어요'
		);
	});

	it('불러오는 중에는 같은 높이 뼈대 · 실패하면 다시 시도로 복구', async () => {
		const id = nextId();
		let call = 0;
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
			call++;
			if (call === 1) return new Response('{}', { status: 500 });
			return ok(view({}, id));
		});
		const { container } = render(ComplexRationale, { id });
		expect(container.querySelector('.skel')).not.toBeNull();
		await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
		expect(container.textContent).toContain('점수 근거를 불러오지 못했어요');
		container.querySelector<HTMLButtonElement>('.retry')!.click();
		await vi.waitFor(() =>
			expect(container.querySelectorAll('[data-testid="rationale-item"]')).toHaveLength(9)
		);
	});

	it('같은 단지를 다시 열면 60초 안에는 요청하지 않는다', async () => {
		const id = nextId();
		const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const a = render(ComplexRationale, { id });
		await ready(a.container);
		a.unmount();
		const b = render(ComplexRationale, { id });
		await ready(b.container);
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it('왼쪽 색 막대(border-left)·이모지 없음', async () => {
		const id = nextId();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(view({}, id)));
		const { container } = render(ComplexRationale, { id });
		await ready(container);
		for (const el of container.querySelectorAll('*')) {
			const s = getComputedStyle(el);
			expect(parseFloat(s.borderLeftWidth) > 0 && s.borderLeftStyle !== 'none').toBe(false);
		}
		expect(/\p{Extended_Pictographic}/u.test(container.textContent ?? '')).toBe(false);
	});
});
