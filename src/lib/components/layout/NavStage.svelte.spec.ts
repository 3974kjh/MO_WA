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
	OVERLAY_DELAY_MS,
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
	await import('./NavOverlay.svelte'); // 운영에서는 idle 때 받는다. 테스트는 미리 받아 둔다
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
		expect(panel()).toBeNull();
		expect(bodyShown()).toBe(true);
	});

	it('180ms 안에 끝나는 이동은 패널이 뜨지 않는다', async () => {
		mount();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(SHOW_DELAY_MS - 40);
		expect(panel()).toBeNull();
		fakeNav.complete();
		await advance(10);
		expect(panel()).toBeNull();
		await advance(1000);
		expect(panel()).toBeNull();
		expect(bodyShown()).toBe(true);
	});

	it('느린 이동: 패널이 본문을 대신하고 라우트 문구·진행바가 보인다', async () => {
		mount();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(SHOW_DELAY_MS + 80);
		expect(panel()).not.toBeNull();
		expect(bodyShown()).toBe(false); // 이전 화면은 가려진다(지우지 않음)
		expect(body().getBoundingClientRect().height).toBeGreaterThan(0); // 자리는 그대로(높이가 튀지 않음)
		expect(step()).toBe('보유 종목 불러오는 중');
		expect(Number(bar()!.getAttribute('aria-valuenow')) % 10).toBe(0); // 보조기술 값은 10% 단위
		expect(now()).toBeGreaterThan(4);
		expect(now()).toBeLessThan(100);
		expect(document.querySelector('.stage')!.getAttribute('aria-busy')).toBe('true');
		fakeNav.cancel();
		await advance(10);
	});

	it('완료하면 100%를 채우고 FINISH_HOLD 뒤 사라지며 본문이 다시 보인다', async () => {
		mount();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		hoisted.onData!();
		await advance(20);
		fakeNav.complete();
		await advance(10);
		expect(now()).toBe(100);
		expect(step()).toBe('준비됐어요');
		expect(bodyShown()).toBe(false); // 패널이 사라질 때까지 본문은 가려 둔다
		await advance(FINISH_HOLD_MS + 20);
		expect(panel()).toBeNull();
		expect(document.querySelector('.stage')!.getAttribute('aria-busy')).toBe('false');
	});

	it('완료 연출 동안 카드와 본문이 한 프레임도 같이 보이지 않는다(카드가 첫 화면을 가리지 않음)', async () => {
		mount();
		fakeNav.start('/', '/portfolio', '/(app)/portfolio');
		await advance(300);
		hoisted.onData!();
		await advance(50);
		fakeNav.complete();
		let overlap = 0;
		let sawPanel = false;
		let sawBodyAfter = false;
		for (let t = 0; t <= FINISH_HOLD_MS + 40; t += 10) {
			flushSync();
			const p = panel();
			const panelOpaque = p !== null && parseFloat(getComputedStyle(p).opacity) > 0.01;
			if (p) sawPanel = true;
			if (panelOpaque && bodyShown()) overlap++;
			if (!p && bodyShown()) sawBodyAfter = true;
			await vi.advanceTimersByTimeAsync(10);
		}
		expect(sawPanel).toBe(true);
		expect(overlap).toBe(0);
		expect(sawBodyAfter).toBe(true);
		expect(panel()).toBeNull();
	});

	it('이동이 취소되면 100% 없이 바로 정리되고 이전 화면이 돌아온다', async () => {
		mount();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		expect(panel()).not.toBeNull();
		fakeNav.cancel();
		await advance(10);
		expect(panel()).toBeNull();
		expect(bodyShown()).toBe(true);
		expect(hoisted.stops).toBeGreaterThan(0); // 응답 관측도 끊김
	});

	it('쿼리만 바뀌는 이동(필터·쪽)은 패널이 없다', async () => {
		mount();
		fakeNav.start('/stocks', '/stocks?f=hold', '/(app)/stocks');
		await advance(1500);
		expect(panel()).toBeNull();
		expect(hoisted.onData).toBeNull();
		fakeNav.complete();
	});

	it('연속 클릭: 목적지가 바뀌면 문구가 새 라우트로 바뀌고 패널은 그대로 유지된다', async () => {
		mount();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		fakeNav.start('/', '/portfolio', '/(app)/portfolio');
		await advance(20);
		expect(panel()).not.toBeNull();
		expect(step()).toBe('보유 종목 불러오는 중'); // 포트폴리오 0단계 문구(다시 처음 단계)
		expect(document.querySelector('.name')!.textContent).toBe('포트폴리오');
		expect(now()).toBeLessThan(20); // 처음부터 다시
		fakeNav.complete();
		await advance(FINISH_HOLD_MS + 20);
		expect(panel()).toBeNull();
	});

	it('모르는 라우트는 일반 문구', async () => {
		mount();
		fakeNav.start('/', '/mystery', '/(app)/mystery');
		await advance(300);
		expect(step()).toBe('화면 데이터 준비 중');
		fakeNav.cancel();
		await advance(10);
	});

	it('M1: 패널이 떠 있어도 문서 높이가 유지돼 복원 스크롤(뒤로/앞으로)이 잘리지 않는다', async () => {
		mountTall();
		const h = document.documentElement.scrollHeight;
		scrollTo(0, 500);
		fakeNav.start('/', '/stocks', '/(app)/stocks', 'popstate');
		await advance(300);
		expect(panel()).not.toBeNull();
		expect(document.documentElement.scrollHeight).toBe(h);
		scrollTo(0, 500); // SvelteKit이 복원할 때처럼 패널이 떠 있는 동안 스크롤
		expect(scrollY).toBe(500);
		fakeNav.complete();
		await advance(FINISH_HOLD_MS + 20);
		expect(panel()).toBeNull();
		expect(scrollY).toBe(500);
	});

	it('스크롤한 화면에서도 패널이 보인다(가운데 고정)', async () => {
		mountTall();
		scrollTo(0, 500);
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		const r = document.querySelector('.panel')!.getBoundingClientRect();
		expect(r.top).toBeGreaterThanOrEqual(0);
		expect(r.bottom).toBeLessThan(innerHeight);
		fakeNav.cancel();
		await advance(10);
	});

	it('L1: 취소하면 스크롤과 본문 입력값이 그대로이고 포커스는 원래 요소로 돌아온다', async () => {
		mountTall();
		const field = () => document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
		field().focus();
		scrollTo(0, 400);
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		expect(panel()).not.toBeNull();
		// 포커스 정리(focus fixup)는 렌더링 단계에서 일어난다: 실제 프레임 두 번을 기다린다(가짜 타이머는 rAF를 건드리지 않음)
		for (let i = 0; i < 2; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
		expect(document.activeElement).not.toBe(field()); // 가려진 본문은 포커스를 못 갖는다
		expect(scrollY).toBe(400);
		fakeNav.cancel();
		await advance(10);
		await vi.advanceTimersByTimeAsync(0);
		expect(panel()).toBeNull();
		expect(scrollY).toBe(400);
		expect(field().value).toBe('삼성');
		expect(document.activeElement).toBe(field());
	});

	it('성공 완료 때는 포커스를 되돌리지 않는다', async () => {
		mountTall();
		const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
		field.focus();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		for (let k = 0; k < 2; k++) await new Promise<void>((r) => requestAnimationFrame(() => r())); // 포커스 정리는 렌더링 단계
		fakeNav.complete();
		await advance(FINISH_HOLD_MS + 20);
		expect(document.activeElement).not.toBe(field);
	});

	it('가려진 이전 본문은 포커스·보조기술에서 빠진다(inert + visibility)', async () => {
		mountTall();
		fakeNav.start('/', '/stocks', '/(app)/stocks');
		await advance(300);
		const content = document.querySelector<HTMLElement>('.content')!;
		expect(content.inert).toBe(true);
		const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
		field.focus();
		expect(document.activeElement).not.toBe(field);
		fakeNav.cancel();
		await advance(10);
		expect(content.inert).toBe(false);
	});

	it('L1: 패널이 뜬 뒤 현재 화면으로 돌아오는 이동(현재 메뉴 클릭)이 끝나면 스크롤·포커스가 원래 자리로 돌아온다', async () => {
		mountTall();
		const field = () => document.querySelector<HTMLInputElement>('[data-testid="field"]')!;
		field().focus();
		scrollTo(0, 400);
		fakeNav.start('/stocks', '/briefings', '/(app)/briefings');
		await advance(300);
		expect(panel()).not.toBeNull();
		// 현재 메뉴(/stocks)를 눌러 되돌아옴 — SvelteKit은 이 이동을 끝내며 맨 위로 올리고 포커스를 body로 보낸다
		fakeNav.start('/stocks', '/stocks', '/(app)/stocks');
		await advance(20);
		expect(panel()).toBeNull();
		scrollTo(0, 0);
		(document.activeElement as HTMLElement | null)?.blur();
		fakeNav.complete();
		await advance(20);
		await vi.advanceTimersByTimeAsync(0);
		expect(scrollY).toBe(400);
		expect(field().value).toBe('삼성');
		expect(document.activeElement).toBe(field());
	});

	it('L1: 방금 누른 메뉴 링크에 포커스가 있었다면 그 링크로 돌려놓는다', async () => {
		mountTall();
		const link = document.createElement('a');
		link.href = '#current';
		link.textContent = '현재 메뉴';
		document.body.append(link);
		try {
			scrollTo(0, 400);
			fakeNav.start('/stocks', '/briefings', '/(app)/briefings');
			await advance(300);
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

	it('일반 링크 이동(패널 없던 이동)은 SvelteKit 기본대로 맨 위로 간다', async () => {
		mountTall();
		scrollTo(0, 400);
		fakeNav.start('/stocks', '/stocks', '/(app)/stocks');
		await advance(20);
		scrollTo(0, 0); // SvelteKit이 한 일
		fakeNav.complete();
		await advance(20);
		expect(scrollY).toBe(0);
	});

	describe('오버레이(0.4초 넘는 이동)', () => {
		it('0.4초 안에 끝나면 오버레이는 한 번도 뜨지 않는다(카드만 뜰 수 있다)', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			let seen = false;
			for (let t = 0; t < OVERLAY_DELAY_MS - 30; t += 10) {
				await advance(10);
				if (overlay()) seen = true;
			}
			fakeNav.complete();
			await advance(FINISH_HOLD_MS + 50);
			expect(seen).toBe(false);
			expect(overlay()).toBeNull();
			expect(panel()).toBeNull();
			expect(bodyShown()).toBe(true);
		});

		it('0.4초를 넘기면 카드가 오버레이로 바뀌고, 이전 본문은 흐린 채 남고 막힌다(aria-busy, inert, scrim)', async () => {
			mountTall();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 40);
			expect(panel()).not.toBeNull();
			expect(overlay()).toBeNull();
			await advance(OVERLAY_DELAY_MS);
			expect(overlay()).not.toBeNull();
			expect(panel()).toBeNull();
			expect(bodyShown()).toBe(true); // 가리지 않고 흐리게
			const content = document.querySelector<HTMLElement>('.content')!;
			expect(content.inert).toBe(true);
			const scrim = document.querySelector<HTMLElement>('.scrim')!;
			expect(scrim).not.toBeNull();
			expect(document.querySelector('.stage')!.getAttribute('aria-busy')).toBe('true');
			// scrim은 본문(stage) 안에만 있다: 사이드바·상단바는 이 영역 밖
			expect(scrim.closest('.stage')).not.toBeNull();
			fakeNav.cancel();
			await advance(10);
			expect(overlay()).toBeNull();
			expect(document.querySelector('.scrim')).toBeNull();
			expect(content.inert).toBe(false);
		});

		it('단계: 시작(1) → 화면 코드(2) → 데이터 응답(3) → 완료(4). 막대는 줄지 않고 퍼센트 숫자는 없다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(OVERLAY_DELAY_MS + 80);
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
			expect(overlay()).toBeNull();
			expect(document.querySelector('.scrim')).toBeNull();
			expect(document.querySelector<HTMLElement>('.content')!.inert).toBe(false);
			expect(bodyShown()).toBe(true);
		});

		it('코드 신호가 없어도 데이터 응답이 오면 2·3단계가 함께 채워진다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(OVERLAY_DELAY_MS + 80);
			hoisted.onData!();
			await advance(20);
			expect(barsOn()).toBe(3);
			fakeNav.cancel();
			await advance(10);
		});

		it('깜빡임 방지: 뜬 직후 이동이 끝나도 최소 시간 뒤에야 완료 연출이 시작된다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(OVERLAY_DELAY_MS + 70); // 오버레이가 막 떴다
			expect(overlay()).not.toBeNull();
			fakeNav.complete();
			await advance(OVERLAY_MIN_BEFORE_POP_MS - 120);
			expect(overlay()).not.toBeNull();
			expect(document.querySelector('.ov.done')).toBeNull();
			await advance(OVERLAY_POP_MS + OVERLAY_FADE_MS + OVERLAY_MIN_BEFORE_POP_MS);
			expect(overlay()).toBeNull();
		});

		it('새 이동이 시작되면 오버레이는 유지된 채 새 목적지 문구·1단계부터 다시 센다(옛 타이머가 지우지 않는다)', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(OVERLAY_DELAY_MS + 80);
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
			expect(overlay()).toBeNull();
		});

		it('완료 중(pop) 새 이동이 시작돼도 이전 사라짐 타이머가 새 오버레이를 지우지 않는다', async () => {
			mount();
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(OVERLAY_DELAY_MS + 80);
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

		it('오버레이도 같은 쿼리 이동(현재 메뉴 클릭)이면 정리되고 스크롤이 돌아온다', async () => {
			mountTall();
			scrollTo(0, 400);
			fakeNav.start('/stocks', '/briefings', '/(app)/briefings');
			await advance(OVERLAY_DELAY_MS + 100);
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

		it('오버레이는 스크롤한 화면에서도 상단바 아래에 보인다', async () => {
			mountTall();
			scrollTo(0, 500);
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(OVERLAY_DELAY_MS + 100);
			const r = document.querySelector('.ov')!.getBoundingClientRect();
			expect(r.top).toBeGreaterThanOrEqual(0);
			expect(r.bottom).toBeLessThan(innerHeight);
			fakeNav.cancel();
			await advance(10);
		});
	});

	describe('가운데 표시(t507)', () => {
		const center = (el: Element) => {
			// 나타남(살짝 올라옴) 연출이 끝난 자리로 잰다(무한 반복 광택은 건너뜀)
			for (const a of document.getAnimations()) {
				try {
					a.finish();
				} catch {
					/* 무한 반복 */
				}
			}
			const r = el.getBoundingClientRect();
			return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
		};
		it('카드와 오버레이는 스크롤과 무관하게 같은 가운데 자리(카드 → 오버레이에서 튀지 않음)', async () => {
			mountTall();
			scrollTo(0, 700);
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 60);
			const c1 = center(document.querySelector('.panel')!);
			await advance(OVERLAY_DELAY_MS);
			const c2 = center(document.querySelector('.ov')!);
			expect(Math.abs(c1.x - c2.x)).toBeLessThan(1.5);
			expect(Math.abs(c1.y - c2.y)).toBeLessThan(1.5);
			scrollTo(0, 100);
			const c3 = center(document.querySelector('.ov')!);
			expect(Math.abs(c3.y - c2.y)).toBeLessThan(1.5);
			expect(c2.y).toBeGreaterThan(innerHeight * 0.3);
			expect(c2.y).toBeLessThan(innerHeight * 0.7);
			fakeNav.cancel();
			await advance(10);
		});

		it('가려진 이전 화면은 자손이 visibility:visible이어도 비치지 않는다', async () => {
			const leaky = createRawSnippet(() => ({
				render: () =>
					'<div data-testid="page-body"><a href="#q" data-testid="leak" style="visibility: visible">확인하러 가기</a></div>'
			}));
			render(NavStage, { children: leaky });
			fakeNav.start('/', '/stocks', '/(app)/stocks');
			await advance(SHOW_DELAY_MS + 60);
			const leak = document.querySelector<HTMLElement>('[data-testid="leak"]')!;
			expect(getComputedStyle(leak).visibility).toBe('hidden');
			fakeNav.cancel();
			await advance(10);
			expect(getComputedStyle(leak).visibility).toBe('visible');
		});
	});
});
