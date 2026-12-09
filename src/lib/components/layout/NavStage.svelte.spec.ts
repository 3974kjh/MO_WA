import '../../../app.css';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';
import { createRawSnippet } from 'svelte';

const hoisted = vi.hoisted(() => ({
	onData: null as null | (() => void),
	onCode: null as null | (() => void),
	stops: 0
}));

vi.mock('$app/state', async () => ({
	navigating: (await import('./navStage.fixture.svelte')).navigating
}));
vi.mock('$app/navigation', async () => ({
	afterNavigate: (await import('./navStage.fixture.svelte')).afterNavigate
}));
vi.mock('$lib/nav/dataSignal', () => ({
	observeDataResponse: (_p: string, cb: () => void) => {
		hoisted.onData = cb;
		return () => {
			hoisted.stops++;
		};
	},
	observeCodeLoad: (cb: () => void) => {
		hoisted.onCode = cb;
		return () => {};
	}
}));

import NavStage from './NavStage.svelte';
import { fakeNav } from './navStage.fixture.svelte';
import {
	FINISH_HOLD_MS,
	OVERLAY_FADE_MS,
	OVERLAY_MIN_BEFORE_POP_MS,
	OVERLAY_POP_MS,
	SHOW_DELAY_MS
} from '$lib/nav/navProgress';

const content = createRawSnippet(() => ({
	render: () => '<p data-testid="page-body">현재 화면</p>'
}));
const tall = createRawSnippet(() => ({
	render: () =>
		'<div data-testid="page-body" style="height:3000px"><input data-testid="field" value="삼성" /></div>'
}));
const panel = () => document.querySelector<HTMLElement>('[data-testid="nav-loading"]');
const body = () => document.querySelector<HTMLElement>('[data-testid="page-body"]')!;
const bodyShown = () => getComputedStyle(body()).visibility === 'visible';
const scrimEl = () => document.querySelector<HTMLElement>('.scrim');
/** 지금 보이는 로딩 표시 종류(둘이 함께 있으면 'both') */
const shown = () =>
	panel() && overlay() ? 'both' : panel() ? 'card' : overlay() ? 'overlay' : 'none';
const overlay = () => document.querySelector<HTMLElement>('[data-testid="nav-overlay"]');
const barsOn = () => document.querySelectorAll('.ov .bar.on').length;
const bar = () => document.querySelector<HTMLElement>('[role="progressbar"]');
const now = () => parseInt(document.querySelector('.pct')?.textContent ?? 'NaN');
const step = () => document.querySelector('.step')?.textContent;
const advance = async (ms: number) => {
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
};

beforeAll(async () => {
	await import('./NavPanel.svelte'); // 운영에서는 idle 때 받는다. 테스트는 미리 받아 둔다
});

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
	hoisted.onData = null;
	hoisted.onCode = null;
	hoisted.stops = 0;
	fakeNav.reset();
});
afterEach(() => {
	vi.useRealTimers();
});

const mount = () => render(NavStage, { children: content });
const mountTall = () => render(NavStage, { children: tall });
afterEach(() => scrollTo(0, 0));

describe('NavStage', () => {
	it('이동이 없으면 본문만 보인다', () => {
		mount();
		expect(shown()).toBe('none');
		expect(bodyShown()).toBe(true);
	});

	it('180ms 안에 끝나는 이동은 어느 종류든 아무것도 뜨지 않는다', async () => {
		for (const [from, to] of [
			['/', '/stocks'],
			['/stocks', '/stocks?f=hold']
		]) {
			const { unmount } = mount();
			fakeNav.start(from, to, '/(app)/stocks');
			await advance(SHOW_DELAY_MS - 40);
			expect(shown()).toBe('none');
			fakeNav.complete();
			await advance(10);
			await advance(1000);
			expect(shown()).toBe('none');
			expect(bodyShown()).toBe(true);
			unmount();
		}
	});

	it('모르는 라우트는 일반 문구', async () => {
		mount();
		fakeNav.start('/', '/mystery', '/(app)/mystery');
		await advance(SHOW_DELAY_MS + 60);
		expect(step()).toBe('화면 데이터 준비 중');
		fakeNav.cancel();
		await advance(10);
	});

	describe('다른 메뉴로 이동 — 오버레이만(t527)', () => {
		it('0.18초 전엔 아무것도 없고, 지나면 카드를 거치지 않고 곧바로 오버레이 하나만 뜬다', async () => {
			mountTall();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			const seen = new Set<string>();
			for (let t = 0; t < SHOW_DELAY_MS + 400; t += 10) {
				await advance(10);
				seen.add(shown());
				if (t < SHOW_DELAY_MS - 30) expect(shown()).toBe('none');
			}
			expect(seen).toEqual(new Set(['none', 'overlay'])); // 카드·둘 다 한 번도 없다
			expect(scrimEl()).not.toBeNull();
			fakeNav.cancel();
			await advance(10);
		});

		it('이전 본문은 가리지 않고 흐리게 남으며 막힌다(aria-busy, inert, scrim). 취소하면 모두 풀린다', async () => {
			mountTall();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(overlay()).not.toBeNull();
			expect(bodyShown()).toBe(true);
			const content = document.querySelector<HTMLElement>('.content')!;
			expect(content.inert).toBe(true);
			expect(scrimEl()!.closest('.stage')).not.toBeNull(); // 사이드바·상단바는 이 영역 밖
			expect(document.querySelector('.stage')!.getAttribute('aria-busy')).toBe('true');
			expect(body().getBoundingClientRect().height).toBeGreaterThan(0);
			fakeNav.cancel();
			await advance(10);
			expect(shown()).toBe('none');
			expect(scrimEl()).toBeNull();
			expect(content.inert).toBe(false);
		});

		it('오래 걸려도(5초) 카드로 바뀌지 않고 오버레이 그대로', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(5000);
			expect(shown()).toBe('overlay');
			fakeNav.cancel();
			await advance(10);
		});

		it('단계: 시작(1) → 화면 코드(2) → 데이터 응답(3) → 완료(4). 막대는 줄지 않고 퍼센트 숫자는 없다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(barsOn()).toBe(1);
			expect(step()).toBe('보유 종목 불러오는 중');
			expect(document.querySelector('.pct')).toBeNull();
			hoisted.onCode!();
			await advance(20);
			expect(barsOn()).toBe(2);
			expect(step()).toBe('시세 기준 시각 확인 중');
			hoisted.onData!();
			await advance(20);
			expect(barsOn()).toBe(3);
			expect(step()).toBe('화면 구성 중');
			expect(bar()!.getAttribute('aria-valuenow')).toBe('3');
			expect(bar()!.getAttribute('aria-valuemax')).toBe('4');
			fakeNav.complete();
			await advance(OVERLAY_MIN_BEFORE_POP_MS + 20);
			expect(barsOn()).toBe(4);
			expect(step()).toBe('준비됐어요');
			expect(document.querySelector('.ov.done')).not.toBeNull();
			await advance(OVERLAY_POP_MS + OVERLAY_FADE_MS + 40);
			expect(shown()).toBe('none');
			expect(scrimEl()).toBeNull();
			expect(document.querySelector<HTMLElement>('.content')!.inert).toBe(false);
			expect(bodyShown()).toBe(true);
		});

		it('코드 신호가 없어도 데이터 응답이 오면 2·3단계가 함께 채워진다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			hoisted.onData!();
			await advance(20);
			expect(barsOn()).toBe(3);
			fakeNav.cancel();
			await advance(10);
		});

		it('깜빡임 방지: 뜬 직후 이동이 끝나도 최소 시간 뒤에야 완료 연출이 시작된다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 70);
			expect(overlay()).not.toBeNull();
			fakeNav.complete();
			await advance(OVERLAY_MIN_BEFORE_POP_MS - 120);
			expect(overlay()).not.toBeNull();
			expect(document.querySelector('.ov.done')).toBeNull();
			await advance(OVERLAY_POP_MS + OVERLAY_FADE_MS + OVERLAY_MIN_BEFORE_POP_MS);
			expect(shown()).toBe('none');
		});

		it('연속 클릭: 오버레이는 유지된 채 새 목적지 문구·1단계부터 다시 센다(옛 타이머가 지우지 않는다)', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			hoisted.onData!();
			await advance(20);
			expect(barsOn()).toBe(3);
			fakeNav.start('/', '/portfolio', '/(app)/portfolio');
			await advance(20);
			expect(overlay()).not.toBeNull();
			expect(barsOn()).toBe(1);
			expect(document.querySelector('.ov .name')!.textContent).toBe('포트폴리오');
			await advance(2000);
			expect(overlay()).not.toBeNull(); // 응답이 없으면 계속 기다린다
			fakeNav.complete();
			await advance(OVERLAY_POP_MS + OVERLAY_FADE_MS + 100);
			expect(shown()).toBe('none');
		});

		it('완료 중(pop) 새 이동이 시작돼도 이전 사라짐 타이머가 새 오버레이를 지우지 않는다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			fakeNav.complete();
			await advance(OVERLAY_MIN_BEFORE_POP_MS + 30);
			expect(document.querySelector('.ov.done')).not.toBeNull();
			fakeNav.start('/', '/portfolio', '/(app)/portfolio');
			await advance(OVERLAY_POP_MS + OVERLAY_FADE_MS + 100);
			expect(overlay()).not.toBeNull();
			expect(document.querySelector('.ov.done')).toBeNull();
			fakeNav.cancel();
			await advance(10);
		});

		it('현재 메뉴 클릭(같은 주소)이면 오버레이가 정리되고 스크롤이 돌아온다', async () => {
			mountTall();
			scrollTo(0, 400);
			fakeNav.start('/stocks', '/briefings', '/(app)/briefings');
			await advance(SHOW_DELAY_MS + 100);
			expect(overlay()).not.toBeNull();
			fakeNav.start('/stocks', '/stocks', '/(app)/stocks');
			await advance(20);
			expect(overlay()).toBeNull();
			scrollTo(0, 0);
			fakeNav.complete();
			await advance(20);
			await vi.advanceTimersByTimeAsync(0);
			expect(scrollY).toBe(400);
		});

		it('스크롤한 화면에서도 오버레이가 상단바 아래 가운데에 보인다', async () => {
			mountTall();
			scrollTo(0, 500);
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 100);
			const r = document.querySelector('.ov')!.getBoundingClientRect();
			expect(r.top).toBeGreaterThanOrEqual(0);
			expect(r.bottom).toBeLessThan(innerHeight);
			const y = (r.top + r.bottom) / 2;
			expect(y).toBeGreaterThan(innerHeight * 0.3);
			expect(y).toBeLessThan(innerHeight * 0.7);
			fakeNav.cancel();
			await advance(10);
		});

		it('취소되면 스크롤과 입력값이 그대로이고 포커스는 원래 요소로 돌아온다', async () => {
			mountTall();
			const field = () => document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
			field().focus();
			scrollTo(0, 400);
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 100);
			for (let i = 0; i < 2; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
			expect(document.activeElement).not.toBe(field()); // inert 본문은 포커스를 못 갖는다
			expect(scrollY).toBe(400);
			fakeNav.cancel();
			await advance(10);
			await vi.advanceTimersByTimeAsync(0);
			expect(shown()).toBe('none');
			expect(scrollY).toBe(400);
			expect(field().value).toBe('삼성');
			expect(document.activeElement).toBe(field());
		});

		it('성공 완료 때는 포커스를 되돌리지 않는다', async () => {
			mountTall();
			const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
			field.focus();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 100);
			for (let k = 0; k < 2; k++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
			fakeNav.complete();
			await advance(OVERLAY_MIN_BEFORE_POP_MS + OVERLAY_POP_MS + OVERLAY_FADE_MS + 40);
			expect(document.activeElement).not.toBe(field);
		});

		it('돌아오는 이동 뒤 스크롤·포커스가 원래 자리로 돌아온다(입력창 / 방금 누른 링크)', async () => {
			mountTall();
			const field = () => document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
			field().focus();
			scrollTo(0, 400);
			fakeNav.start('/stocks', '/briefings', '/(app)/briefings');
			await advance(SHOW_DELAY_MS + 100);
			fakeNav.start('/stocks', '/stocks', '/(app)/stocks');
			await advance(20);
			scrollTo(0, 0);
			(document.activeElement as HTMLElement | null)?.blur();
			fakeNav.complete();
			await advance(20);
			await vi.advanceTimersByTimeAsync(0);
			expect(scrollY).toBe(400);
			expect(field().value).toBe('삼성');
			expect(document.activeElement).toBe(field());

			const link = document.createElement('a');
			link.href = '#current';
			link.textContent = '현재 메뉴';
			document.body.append(link);
			try {
				fakeNav.start('/stocks', '/briefings', '/(app)/briefings');
				await advance(SHOW_DELAY_MS + 100);
				link.focus({ preventScroll: true });
				fakeNav.start('/stocks', '/stocks', '/(app)/stocks');
				await advance(20);
				scrollTo(0, 0);
				link.blur();
				fakeNav.complete();
				await advance(20);
				await vi.advanceTimersByTimeAsync(0);
				expect(scrollY).toBe(400);
				expect(document.activeElement).toBe(link);
			} finally {
				link.remove();
			}
		});

		it('뒤로/앞으로: 오버레이가 떠 있어도 문서 높이가 유지돼 복원 스크롤이 잘리지 않는다', async () => {
			mountTall();
			const h = document.documentElement.scrollHeight;
			scrollTo(0, 500);
			fakeNav.start('/', '/stocks', '/(app)/stocks', 'popstate');
			await advance(SHOW_DELAY_MS + 100);
			expect(overlay()).not.toBeNull();
			expect(document.documentElement.scrollHeight).toBe(h);
			scrollTo(0, 500);
			fakeNav.complete();
			await advance(OVERLAY_MIN_BEFORE_POP_MS + OVERLAY_POP_MS + OVERLAY_FADE_MS + 40);
			expect(shown()).toBe('none');
			expect(scrollY).toBe(500);
		});

		it('일반 링크 이동(패널 없던 같은 주소 이동)은 SvelteKit 기본대로 맨 위로 간다', async () => {
			mountTall();
			scrollTo(0, 400);
			fakeNav.start('/stocks', '/stocks', '/(app)/stocks');
			await advance(20);
			scrollTo(0, 0);
			fakeNav.complete();
			await advance(20);
			expect(scrollY).toBe(0);
		});
	});

	describe('같은 메뉴 안 이동 — 카드만(t527)', () => {
		const inMenu: Array<[string, string]> = [
			['/stocks', '/stocks?f=hold'], // 쿼리
			['/realestate?tab=map', '/realestate?tab=trend'], // 탭
			['/stocks', '/stocks/005930'], // 상세
			['/briefings/2026-12-08', '/briefings/2026-12-07'] // 항목
		];

		it('종류별: 0.18초 전엔 없고, 지나면 카드 하나만(오버레이·둘 다 한 번도 없음)', async () => {
			for (const [from, to] of inMenu) {
				const { unmount } = mount();
				fakeNav.start(from, to, '/(app)/stocks');
				const seen = new Set<string>();
				for (let t = 0; t < SHOW_DELAY_MS + 300; t += 10) {
					await advance(10);
					seen.add(shown());
					if (t < SHOW_DELAY_MS - 30) expect(shown()).toBe('none');
				}
				expect(seen, `${from} → ${to}`).toEqual(new Set(['none', 'card']));
				expect(document.querySelector('.sweep, [data-testid="tab-loading"]')).toBeNull();
				fakeNav.cancel();
				await advance(10);
				unmount();
			}
		});

		it('오래 걸려도(30초) 오버레이로 바뀌지 않는다', async () => {
			mount();
			fakeNav.start('/stocks', '/stocks?f=hold', '/(app)/stocks');
			await advance(30_000);
			expect(shown()).toBe('card');
			expect(overlay()).toBeNull();
			fakeNav.cancel();
			await advance(10);
		});

		it('카드 진행: 라우트 문구·퍼센트가 보이고, 완료하면 100%를 채운 뒤 FINISH_HOLD 안에 카드·scrim이 사라진다', async () => {
			mount();
			fakeNav.start('/stocks', '/stocks?f=hold', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(step()).toBe('보유 종목 불러오는 중');
			expect(Number(bar()!.getAttribute('aria-valuenow')) % 10).toBe(0);
			expect(now()).toBeGreaterThan(4);
			expect(now()).toBeLessThan(100);
			expect(document.querySelector('.stage')!.getAttribute('aria-busy')).toBe('true');
			hoisted.onData!();
			await advance(20);
			fakeNav.complete();
			await advance(10);
			expect(now()).toBe(100);
			expect(step()).toBe('준비됐어요');
			await advance(FINISH_HOLD_MS + 20);
			expect(shown()).toBe('none');
			expect(scrimEl()).toBeNull();
			expect(document.querySelector('.stage')!.getAttribute('aria-busy')).toBe('false');
		});

		it('카드는 이전 본문을 가리지 않고 inert도 걸지 않는다 — 입력창 포커스·입력값이 유지된다', async () => {
			mountTall();
			const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
			field.focus();
			fakeNav.start('/stocks', '/stocks?q=a', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(panel()).not.toBeNull();
			expect(bodyShown()).toBe(true);
			expect(document.querySelector<HTMLElement>('.content')!.inert).toBe(false);
			for (let k = 0; k < 2; k++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
			expect(document.activeElement).toBe(field);
			fakeNav.complete();
			await advance(FINISH_HOLD_MS + 20);
			expect(document.activeElement).toBe(field);
			expect(field.value).toBe('삼성');
		});

		it('스크롤한 화면에서도 카드가 보이는 본문 영역 가운데에 고정된다', async () => {
			mountTall();
			scrollTo(0, 500);
			fakeNav.start('/stocks', '/stocks?f=hold', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			const r = document.querySelector('.panel')!.getBoundingClientRect();
			expect(r.top).toBeGreaterThanOrEqual(0);
			expect(r.bottom).toBeLessThan(innerHeight);
			const y = (r.top + r.bottom) / 2;
			expect(y).toBeGreaterThan(innerHeight * 0.3);
			expect(y).toBeLessThan(innerHeight * 0.7);
			scrollTo(0, 100);
			const r2 = document.querySelector('.panel')!.getBoundingClientRect();
			expect(Math.abs(r2.top - r.top)).toBeLessThan(1.5);
			fakeNav.cancel();
			await advance(10);
		});

		it('취소되면 카드·scrim이 바로 정리되고 스크롤이 유지된다', async () => {
			mountTall();
			scrollTo(0, 400);
			fakeNav.start('/stocks', '/stocks?f=hold', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(panel()).not.toBeNull();
			fakeNav.cancel();
			await advance(10);
			expect(shown()).toBe('none');
			expect(scrimEl()).toBeNull();
			expect(scrollY).toBe(400);
			expect(hoisted.stops).toBeGreaterThan(0);
		});

		it('카드가 떠 있는 중 메뉴 간 이동이 시작되면 카드 대신 오버레이 하나로 바뀐다(겹치지 않음)', async () => {
			mount();
			fakeNav.start('/stocks', '/stocks?f=hold', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(shown()).toBe('card');
			fakeNav.start('/stocks', '/portfolio', '/(app)/portfolio');
			await advance(20);
			expect(shown()).toBe('overlay');
			expect(document.querySelectorAll('.scrim')).toHaveLength(1);
			fakeNav.cancel();
			await advance(10);
		});

		it('오버레이가 떠 있는 중 같은 메뉴 안 이동이 시작돼도 오버레이를 이어 쓴다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 80);
			expect(shown()).toBe('overlay');
			fakeNav.start('/', '/stocks/005930', '/(app)/stocks/[ticker]');
			await advance(500);
			expect(shown()).toBe('overlay');
			fakeNav.cancel();
			await advance(10);
		});
	});
});
