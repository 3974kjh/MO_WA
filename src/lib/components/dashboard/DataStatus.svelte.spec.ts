/** B2 현황판 한 줄(client): 요약 문구·펼침·실패/재시도·접근성·대체값 표시. fetch는 가짜. */
import '../../../app.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';
import type { HomeStatusBlock } from '$lib/status/model';
import DataStatus from './DataStatus.svelte';
import { PULL_REFRESH_EVENT } from '$lib/actions/refreshEvent';

const line = (o: Record<string, unknown>) => ({
	at: null,
	last: null,
	counts: null,
	marks: [],
	notes: [],
	issues: [],
	inProgress: false,
	...o
});

const BLOCK: HomeStatusBlock = {
	today: '2026-12-09',
	lines: [
		line({ key: 'briefing', state: 'arrived', at: '2026-12-09T09:10:00Z' }),
		line({
			key: 'feed',
			state: 'arrived',
			at: '2026-12-09T08:50:00Z',
			counts: { done: 8, total: 8 },
			marks: [{ k: 'GOOGL', q: 'fallback', s: 'yahoo_chart' }],
			notes: ['Yahoo 4일째 실패']
		}),
		line({
			key: 'realestate',
			state: 'late',
			counts: { done: 1, total: 2 },
			last: '2026-12-08T00:30:00Z'
		})
	] as never,
	summary: { arrived: 2, total: 3, tone: 'late', marked: 1 },
	statusError: null
};

function stubFetch(handler: () => Response | Promise<Response>) {
	const f = vi.fn(async () => handler());
	vi.stubGlobal('fetch', f);
	return f;
}
const json = (b: unknown, status = 200) =>
	new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

const root = () => document.querySelector<HTMLElement>('[data-testid="home-status"]')!;
const toggle = () =>
	document.querySelector<HTMLButtonElement>('[data-testid="home-status-toggle"]')!;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('DataStatus', () => {
	it('받는 동안은 자리(aria-busy)만, 도착하면 한 줄 요약(색+굵기+글자)', async () => {
		let release!: (r: Response) => void;
		stubFetch(() => new Promise<Response>((r) => (release = r)));
		render(DataStatus);
		expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
		release(json(BLOCK));
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		expect(toggle().textContent).toContain('오늘 데이터 2/3 도착 · 부동산 동기화 늦음 · 대체값 1');
		expect(root().dataset.tone).toBe('late');
		expect(getComputedStyle(toggle().querySelector('.ds-text')!).fontWeight).toBe('600');
	});

	it('/home-block/status를 읽기(GET)로 한 번 부른다', async () => {
		const f = stubFetch(() => json(BLOCK));
		render(DataStatus);
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		expect(f).toHaveBeenCalledTimes(1);
		expect(String((f.mock.calls[0] as unknown[])[0])).toContain('/home-block/status');
	});

	it('눌러서 펼치면 줄별 상태·시각·건수·대체값·메모가 보이고, 접으면 숨는다(inert)', async () => {
		stubFetch(() => json(BLOCK));
		render(DataStatus);
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		expect(toggle().getAttribute('aria-expanded')).toBe('false');
		const inner = document.querySelector<HTMLElement>('.ds-inner')!;
		expect(inner.hasAttribute('inert')).toBe(true);
		toggle().click();
		flushSync();
		expect(toggle().getAttribute('aria-expanded')).toBe('true');
		expect(inner.hasAttribute('inert')).toBe(false);
		const rows = [...document.querySelectorAll('[data-testid="home-status-lines"] li')];
		expect(rows.map((r) => r.getAttribute('data-key'))).toEqual(['briefing', 'feed', 'realestate']);
		const feed = rows[1]!.textContent!;
		expect(feed).toContain('시세 피드');
		expect(feed).toContain('도착');
		expect(feed).toContain('17:50'); // 08:50Z = 17:50 KST
		expect(feed).toContain('가격 8/8종목');
		expect(feed).toContain('대체값 GOOGL (출처 yahoo_chart)');
		expect(feed).toContain('메모: Yahoo 4일째 실패');
		const re = rows[2]!;
		expect(re.getAttribute('data-state')).toBe('late');
		expect(re.textContent).toContain('늦음');
		expect(re.textContent).toContain('1/2 완료');
		expect(re.textContent).toContain('마지막 도착 12/8 09:30');
		toggle().click();
		flushSync();
		expect(toggle().getAttribute('aria-expanded')).toBe('false');
	});

	it('늦음·실패 줄만 강조색, 도착 줄은 회색(굵기도 다름)', async () => {
		const b = { ...BLOCK, lines: [...BLOCK.lines] };
		b.lines[0] = {
			...(b.lines[0] as object),
			state: 'failed',
			issues: [{ kind: 'rejected', n: 1, rules: ['R-FEED-07'] }]
		} as never;
		stubFetch(() => json(b));
		render(DataStatus);
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		toggle().click();
		flushSync();
		const w = (key: string) =>
			getComputedStyle(document.querySelector(`[data-key="${key}"] .ds-state`)!).fontWeight;
		expect(w('briefing')).toBe('700'); // 실패
		expect(w('realestate')).toBe('600'); // 늦음
		expect(w('feed')).toBe('500'); // 도착
		const color = (key: string) =>
			getComputedStyle(document.querySelector(`[data-key="${key}"] .ds-state`)!).color;
		expect(color('briefing')).toBe(color('realestate'));
		expect(color('feed')).not.toBe(color('briefing'));
		// 실패 이유가 있으면 활동 기록으로 가는 링크
		expect(
			document.querySelector('[data-testid="home-status-audit"]')?.getAttribute('href')
		).toContain('/settings/audit');
	});

	it('이슈가 없으면 활동 기록 링크를 만들지 않는다', async () => {
		stubFetch(() => json(BLOCK));
		render(DataStatus);
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		expect(document.querySelector('[data-testid="home-status-audit"]')).toBeNull();
	});

	it('받기 실패하면 한 줄 안내 + 다시 시도, 다시 시도가 성공하면 요약으로 바뀐다', async () => {
		let ok = false;
		const f = stubFetch(() => (ok ? json(BLOCK) : json({}, 500)));
		render(DataStatus);
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="home-status-failed"]')).not.toBeNull()
		);
		expect(root().dataset.tone).toBe('unknown');
		ok = true;
		document.querySelector<HTMLButtonElement>('.ds-retry')!.click();
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('서버가 오류 블록(statusError)을 주면 요약 대신 실패 안내(거짓 늦음 없음)', async () => {
		stubFetch(() =>
			json({
				today: '',
				lines: [],
				summary: { arrived: 0, total: 0, tone: 'ok', marked: 0 },
				statusError: '잠시 후'
			})
		);
		render(DataStatus);
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="home-status-failed"]')).not.toBeNull()
		);
		expect(toggle()).toBeNull();
	});

	it('모양이 다른 응답(다른 블록 등)이 와도 터지지 않고 실패 안내', async () => {
		stubFetch(() => json({ queue: { items: [] } }));
		render(DataStatus);
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="home-status-failed"]')).not.toBeNull()
		);
	});

	it('이미 받은 값이 있으면 다시 읽기가 실패해도 그대로 둔다(깜빡임 없음)', async () => {
		let n = 0;
		stubFetch(() => (n++ === 0 ? json(BLOCK) : json({}, 500)));
		render(DataStatus);
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		try {
			document.dispatchEvent(new Event('visibilitychange'));
			await Promise.resolve();
			await new Promise((r) => setTimeout(r, 30));
		} finally {
			vi.useRealTimers();
		}
		expect(toggle()).not.toBeNull();
		expect(document.querySelector('[data-testid="home-status-failed"]')).toBeNull();
	});

	it('B2 리뷰 L-3: 당겨서 새로고침 이벤트가 오면 다시 받아 문구를 바꾼다', async () => {
		let n = 0;
		const later = {
			...BLOCK,
			summary: { ...BLOCK.summary, arrived: 3, tone: 'ok' as const },
			lines: BLOCK.lines.map((l) => ({ ...l, state: 'arrived' as const }))
		};
		const f = stubFetch(() => json(n++ === 0 ? BLOCK : later));
		render(DataStatus);
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		expect(toggle().textContent).toContain('2/3');
		window.dispatchEvent(new Event(PULL_REFRESH_EVENT));
		await vi.waitFor(() => expect(toggle().textContent).toContain('3/3'));
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('겹쳐 부르면 나중 요청의 답만 쓴다(먼저 보낸 늦은 답이 덮지 않음)', async () => {
		const gates: Array<(r: Response) => void> = [];
		stubFetch(() => new Promise<Response>((r) => gates.push(r)));
		render(DataStatus);
		await vi.waitFor(() => expect(gates).toHaveLength(1));
		window.dispatchEvent(new Event(PULL_REFRESH_EVENT));
		await vi.waitFor(() => expect(gates).toHaveLength(2));
		const fresh = { ...BLOCK, summary: { ...BLOCK.summary, arrived: 3 } };
		gates[1]!(json(fresh));
		await vi.waitFor(() => expect(toggle()?.textContent).toContain('3/3'));
		gates[0]!(json(BLOCK));
		await new Promise((r) => setTimeout(r, 30));
		expect(toggle().textContent).toContain('3/3');
	});

	it('Nit-2: 다시 시도 버튼은 터치 대상 44px 이상', async () => {
		stubFetch(() => json({}, 500));
		render(DataStatus);
		await vi.waitFor(() => expect(document.querySelector('.ds-retry')).not.toBeNull());
		expect(
			document.querySelector('.ds-retry')!.getBoundingClientRect().height
		).toBeGreaterThanOrEqual(44);
	});
});
