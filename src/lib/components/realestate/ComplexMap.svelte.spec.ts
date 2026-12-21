/**
 * ComplexMap(client): 가짜 SDK·가짜 로더로 상태기계·마커·클러스터·접근성을 본다(실제 네이버 요청 없음).
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { cdp, page } from 'vitest/browser';
import { flushSync } from 'svelte';
import { MapLoadError, type NaverLoader } from '$lib/maps/naverLoader';
import type { LocatedItem } from '$lib/maps/points';
import ComplexMap, { WHEEL_HINT_MS } from './ComplexMap.svelte';
import { attachPullRefresh, shouldIgnoreStart } from '$lib/actions/pullRefreshImpl';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}) }));

const KEY = 'placeholderKey01';

const item = (o: Partial<LocatedItem>): LocatedItem => ({
	id: 'x',
	rank: 1,
	name: '단지',
	region: '경기도 파주시',
	address: null,
	lat: 37.7,
	lng: 126.73,
	households: 1000,
	builtYear: 2020,
	mainType: null,
	score: 70,
	rating: 3.5,
	tier: 'target',
	medPrice: null,
	priceAsOf: null,
	naverUrl: 'https://map.naver.com/p/search/x',
	...o
});

const ITEMS: LocatedItem[] = [
	item({
		id: 'a',
		rank: 1,
		name: '가단지',
		score: 78.6,
		rating: 4,
		tier: 'top',
		lat: 37.7,
		lng: 126.73
	}),
	item({ id: 'b', rank: 2, name: '나단지', score: 70, lat: 37.701, lng: 126.731 }),
	item({
		id: 'c',
		rank: 3,
		name: '다단지',
		score: null,
		rating: null,
		tier: 'ref',
		lat: 37.0,
		lng: 127.1
	})
];

type L = { t: unknown; n: string; f: () => void };

function fakeSdk(
	flags: {
		naverContainerStyle?: boolean;
		noAutoResize?: boolean;
		setSizeMutates?: boolean;
		/**
		 * panBy가 실제 SDK처럼 마커를 화면에서 반대로 옮긴다(지도 중심 +x → 핀 −x). 값은 다시 그리기까지의 지연(ms) —
		 * 실제 SDK는 다음 그리기에서 마커를 옮기므로 그 사이에 잰 핀 자리는 옛 자리다(후속 3 리뷰 L-1)
		 */
		movePins?: number;
	} = {}
) {
	const ls: L[] = [];
	const fire = (t: unknown, n: string) =>
		ls.filter((l) => l.t === t && l.n === n).forEach((l) => l.f());
	const calls = {
		fitBounds: 0,
		panTo: 0,
		panBy: 0,
		destroy: 0,
		maps: 0,
		autoResize: 0,
		setSize: 0,
		/** panBy에 넘긴 화면 이동량(도킹 auto-pan 목표 시험) */
		panArgs: [] as Array<{ x: number; y: number }>
	};
	const holder: { current: FakeMap | null } = { current: null };
	const roCbs: ResizeObserverCallback[] = [];
	const NativeRO = globalThis.ResizeObserver;
	let restoreRO = () => {};
	if (flags.setSizeMutates) {
		globalThis.ResizeObserver = class extends NativeRO {
			constructor(cb: ResizeObserverCallback) {
				super(cb);
				roCbs.push(cb);
			}
		} as typeof ResizeObserver;
		restoreRO = () => {
			globalThis.ResizeObserver = NativeRO;
		};
	}
	class LatLng {
		constructor(
			public lat: number,
			public lng: number
		) {}
	}
	class Point {
		constructor(
			public x: number,
			public y: number
		) {}
	}
	class LatLngBounds {
		constructor(
			public sw: LatLng,
			public ne: LatLng
		) {}
	}
	class Size {
		constructor(
			public width: number,
			public height: number
		) {}
	}
	class FakeMap {
		zoom: number;
		lastSize: Size | null = null;
		constructor(
			public el: HTMLElement,
			opts: { zoom: number } & Record<string, unknown>
		) {
			// 네이버 SDK는 지도 컨테이너에 인라인 position:relative를 덮어쓴다
			if (flags.naverContainerStyle) el.style.position = 'relative';
			this.zoom = opts.zoom;
			this.options = opts;
			calls.maps++;
			holder.current = this;
			if (!flags.noAutoResize) {
				this.autoResize = () => {
					calls.autoResize++;
				};
			}
		}
		autoResize?: () => void;
		setSize(s: Size) {
			this.lastSize = s;
			calls.setSize++;
			if (flags.setSizeMutates) {
				// 다른 크기를 써서 네이버 SDK처럼 박스를 바꾸고, 이후에는 같은 픽셀을 다시 쓴다.
				// Chromium은 같은 콘텐츠 박스면 RO를 안 띄우므로, 가드가 없을 때의 루프는
				// 아래에서 관찰자 콜백을 한 번 더 불러 재현한다.
				const bump = this._mutatedOnce ? 0 : 3;
				this._mutatedOnce = true;
				this.el.style.width = `${s.width + bump}px`;
				this.el.style.height = `${s.height + bump}px`;
				queueMicrotask(() => {
					for (const cb of roCbs) cb([], this as unknown as ResizeObserver);
				});
			}
		}
		_mutatedOnce = false;
		getZoom() {
			return this.zoom;
		}
		setZoom(z: number) {
			this.zoom = z;
			fire(this, 'zoom_changed');
		}
		setCenter() {}
		options: Record<string, unknown>;
		getBounds() {
			return { hasLatLng: () => true };
		}
		getProjection() {
			// 줌 z에서 경도 1도 = 2^z 픽셀 정도의 단순 투영(거리 기반 묶음 시험용)
			const k = 2 ** this.zoom;
			return { fromCoordToOffset: (c: LatLng) => ({ x: c.lng * k, y: -c.lat * k }) };
		}
		panBy(p: { x: number; y: number }) {
			calls.panBy++;
			calls.panArgs.push({ x: p.x, y: p.y });
			if (flags.movePins != null)
				setTimeout(() => {
					for (const el of this.el.querySelectorAll<HTMLElement>('.rm-pin, .rm-cl')) {
						el.style.left = `${parseFloat(el.style.left) - p.x}px`;
						el.style.top = `${parseFloat(el.style.top) - p.y}px`;
					}
				}, flags.movePins);
		}
		fitBounds() {
			calls.fitBounds++;
		}
		panTo() {
			calls.panTo++;
		}
		destroy() {
			calls.destroy++;
		}
	}
	class Marker {
		el: HTMLElement;
		constructor(o: {
			map: FakeMap;
			position: LatLng;
			icon: { content: HTMLElement };
			zIndex?: number;
		}) {
			this.el = o.icon.content;
			this.el.style.position = 'absolute';
			this.el.style.left = `${(o.position.lng - 126.5) * 3000}px`;
			this.el.style.top = `${(38 - o.position.lat) * 3000}px`;
			if (o.zIndex != null) this.el.style.zIndex = String(o.zIndex);
			o.map.el.append(this.el);
		}
		setMap(m: unknown) {
			if (!m) this.el.remove();
		}
	}
	const Event = {
		once: (t: unknown, n: string, f: () => void) => {
			const l = { t, n, f };
			ls.push(l);
			return l;
		},
		addListener: (t: unknown, n: string, f: () => void) => {
			const l = { t, n, f };
			ls.push(l);
			return l;
		},
		removeListener: (arr: L[]) => arr.forEach((l) => ls.splice(ls.indexOf(l), 1)),
		trigger: () => {}
	};
	const ns = {
		LatLng,
		Point,
		Size,
		LatLngBounds,
		Marker,
		Map: FakeMap,
		Event,
		Position: { TOP_RIGHT: 3, BOTTOM_RIGHT: 5, BOTTOM_LEFT: 4 }
	};
	return { ns, fire, calls, map: () => holder.current!, restore: restoreRO };
}

function fakeLoader(result: () => Promise<unknown>) {
	let authCb: (() => void) | null = null;
	const loader: NaverLoader & { auth(): void; loads: number } = {
		loads: 0,
		load: vi.fn(() => {
			loader.loads++;
			return result();
		}),
		onAuthFailure(cb) {
			authCb = cb;
			return () => (authCb = null);
		},
		get authFailed() {
			return false;
		},
		auth() {
			authCb?.();
		}
	};
	return loader;
}

const root = () => document.querySelector('[data-testid="complex-map"]') as HTMLElement;
const tick = () => new Promise((r) => setTimeout(r, 0));
const box = () => root().querySelector('[role="group"]') as HTMLElement;
const pins = () => [...root().querySelectorAll('.rm-pin')] as HTMLButtonElement[];
const key = (el: Element, k: string, o: KeyboardEventInit = {}) =>
	el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));

/** 가까운 둘(a,b)·먼 하나(c)를 쓰는 기본 화면 */
async function mount(props: Record<string, unknown> = {}, sdk = fakeSdk()) {
	const onselect = vi.fn();
	const ondeselect = vi.fn();
	const onsay = vi.fn();
	const loader = fakeLoader(() => Promise.resolve(sdk.ns));
	const r = render(ComplexMap, {
		items: ITEMS,
		keyId: KEY,
		selectedId: null,
		onselect,
		ondeselect,
		onsay,
		loader,
		observe: false,
		...props
	});
	await tick();
	sdk.fire(sdk.map(), 'tilesloaded');
	flushSync();
	return { r, sdk, onselect, ondeselect, onsay, loader };
}

/** 십자 배치(가운데·동·서·북) — 방향키 이동 시험용. 3000px/도 → 60px 간격 */
const CROSS: LocatedItem[] = [
	item({ id: 'mid', name: '가운데', lat: 37.5, lng: 127.0, tier: 'top', score: 80 }),
	item({ id: 'east', name: '동쪽', lat: 37.5, lng: 127.02, tier: 'target' }),
	item({ id: 'west', name: '서쪽', lat: 37.5, lng: 126.98, tier: 'cand', score: null }),
	item({ id: 'north', name: '북쪽', lat: 37.52, lng: 127.0, tier: 'ref', score: null })
];

describe('ComplexMap 상태·마커', () => {
	it('첫 타일이 오면 ready · SDK 옵션은 휠·키보드 단축키 끔 · 가까운 단지는 묶음, 먼 단지는 핀', async () => {
		const { r, sdk, loader } = await mount();
		expect(root().dataset.state).toBe('ready');
		expect(loader.load).toHaveBeenCalledWith(KEY);
		expect(sdk.map().options.scrollWheel).toBe(false);
		expect(sdk.map().options.keyboardShortcuts).toBe(false);
		expect(sdk.map().options.zoomControl).toBe(false);
		const cl = root().querySelector('.rm-cl') as HTMLButtonElement;
		expect(cl.getAttribute('aria-label')).toBe('단지 2곳 묶음, 최우선 1곳 포함. 누르면 확대해요');
		expect(cl.querySelector('.star')).not.toBeNull();
		expect(cl.textContent).toBe('2');
		expect(pins()).toHaveLength(1);
		expect(pins()[0].getAttribute('aria-label')).toBe('다단지, 참고, 경기도 파주시');
		expect(root().dataset.markers).toBe('2');
		cl.click();
		expect(sdk.calls.fitBounds).toBeGreaterThanOrEqual(2);
		r.unmount();
		expect(sdk.calls.destroy).toBeGreaterThan(0);
	});

	it('모든 핀·묶음의 누름 영역이 44×44 이상이고 등급별 모양·글자가 다르다', async () => {
		const sdk = fakeSdk();
		const { r } = await mount({ items: CROSS }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		expect(pins()).toHaveLength(4);
		for (const p of pins()) {
			const b = p.getBoundingClientRect();
			expect(b.width).toBeGreaterThanOrEqual(44);
			expect(b.height).toBeGreaterThanOrEqual(44);
		}
		const by = (c: string) => root().querySelector(`.rm-pin.g-${c}`)!;
		expect(by('top').querySelector('path.fl')).not.toBeNull(); // 물방울
		expect(by('top').querySelector('.sp')).not.toBeNull(); // 별 배지
		expect(by('top').querySelector('text')?.textContent).toBe('80');
		expect(by('target').querySelector('.sp')).toBeNull();
		expect(by('cand').querySelector('rect.fl')).not.toBeNull(); // 마름모
		expect(by('cand').querySelector('text')?.textContent).toBe('후');
		expect(by('ref').querySelector('circle.fl')).not.toBeNull(); // 원
		expect(by('ref').querySelector('text')?.textContent).toBe('참');
		expect(by('top').getAttribute('aria-label')).toBe('가운데, 최우선, 총점 80점, 경기도 파주시');
		const cl = [...root().querySelectorAll('.rm-cl')];
		expect(cl).toHaveLength(0);
		r.unmount();
	});

	it('고른 단지는 묶음에서 빠져 aria-pressed=true와 이름 라벨로 따로 그려진다', async () => {
		const { r } = await mount({ selectedId: 'b' });
		const sel = root().querySelector('.rm-pin.sel') as HTMLElement;
		expect(sel.dataset.id).toBe('b');
		expect(sel.getAttribute('aria-pressed')).toBe('true');
		expect(sel.querySelector('.rm-lab')?.textContent).toBe('나단지');
		expect(root().querySelector('.rm-cl')).toBeNull();
		r.unmount();
	});

	it('끈 등급은 지도에서 빠지고, 전부 끄면 안내와 [모든 등급 켜기]', async () => {
		const onallon = vi.fn();
		const { r } = await mount({ hidden: ['top', 'target', 'ref'], onallon });
		expect(pins()).toHaveLength(0);
		expect(root().textContent).toContain('보이는 단지가 없어요');
		expect(root().textContent).toContain('표시할 단지 없음');
		const btn = [...root().querySelectorAll('button')].find((b) =>
			b.textContent?.includes('모든 등급 켜기')
		)!;
		btn.click();
		expect(onallon).toHaveBeenCalledOnce();
		r.unmount();
	});

	it('로딩 중에는 안내와 [목록 먼저 보기]', async () => {
		const onlist = vi.fn();
		const sdk = fakeSdk();
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			onlist,
			loader: fakeLoader(() => new Promise(() => {})),
			observe: false
		});
		await tick();
		void sdk;
		expect(root().dataset.state).toBe('loading');
		expect(root().textContent).toContain('지도를 불러오는 중이에요');
		expect(root().textContent).toContain('단지 목록은 지금도 볼 수 있어요.');
		[...root().querySelectorAll('button')]
			.find((b) => b.textContent?.includes('목록 먼저 보기'))!
			.click();
		expect(onlist).toHaveBeenCalledOnce();
		r.unmount();
	});
});

describe('ComplexMap 키보드', () => {
	it('핀 영역은 탭 정지 하나(roving) · 방향키는 그 방향의 가까운 이웃으로', async () => {
		const sdk = fakeSdk();
		const { r } = await mount({ items: CROSS }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		const tabStops = () => pins().filter((p) => p.tabIndex === 0);
		expect(tabStops()).toHaveLength(1);
		const mid = root().querySelector('[data-id="mid"]') as HTMLButtonElement;
		const at = (id: string) => root().querySelector(`[data-id="${id}"]`) as HTMLButtonElement;
		mid.focus();
		key(mid, 'ArrowRight');
		expect(document.activeElement).toBe(at('east'));
		expect(tabStops()).toEqual([at('east')]);
		key(at('east'), 'ArrowLeft');
		expect(document.activeElement).toBe(mid);
		key(mid, 'ArrowLeft');
		expect(document.activeElement).toBe(at('west'));
		key(at('west'), 'ArrowRight');
		key(mid, 'ArrowUp');
		expect(document.activeElement).toBe(at('north'));
		key(at('north'), 'ArrowUp'); // 가장자리: 그대로
		expect(document.activeElement).toBe(at('north'));
		key(at('north'), 'ArrowDown');
		expect(document.activeElement).toBe(mid);
		r.unmount();
	});

	it('Home/End는 목록 순서의 처음·끝, Enter(클릭)는 열기, 방향키는 페이지를 안 밀어낸다', async () => {
		const sdk = fakeSdk();
		const { r, onselect } = await mount({ items: CROSS }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		const at = (id: string) => root().querySelector(`[data-id="${id}"]`) as HTMLButtonElement;
		at('east').focus();
		key(at('east'), 'Home');
		expect(document.activeElement).toBe(at('mid'));
		key(at('mid'), 'End');
		expect(document.activeElement).toBe(at('north'));
		const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
		at('north').dispatchEvent(ev);
		expect(ev.defaultPrevented).toBe(true);
		at('east').click();
		expect(onselect).toHaveBeenCalledWith('east', { focus: false });
		r.unmount();
	});

	it('+/−는 확대·축소, Shift+방향키는 지도를 민다', async () => {
		const sdk = fakeSdk();
		const { r, onsay } = await mount({ items: CROSS }, sdk);
		sdk.map().setZoom(12);
		flushSync();
		const p = pins()[0] ?? (root().querySelector('.rm-cl') as HTMLElement);
		key(p, '+');
		expect(sdk.map().getZoom()).toBe(13);
		key(p, '-');
		key(p, '_');
		expect(sdk.map().getZoom()).toBe(11);
		expect(onsay).toHaveBeenCalledWith('지도를 확대했어요.');
		key(p, 'ArrowLeft', { shiftKey: true });
		expect(sdk.calls.panBy).toBe(1);
		r.unmount();
	});

	it('Esc는 닫고 같은 핀으로 포커스를 돌려 준다', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk();
		const { r, ondeselect } = await mount({ items: CROSS, selectedId: 'mid' }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		const mid = root().querySelector('[data-id="mid"]') as HTMLButtonElement;
		expect(root().querySelector('[data-testid="complex-card"] h3')?.textContent).toBe('가운데');
		(document.querySelector('[data-testid="complex-card"] .x') as HTMLElement).focus();
		key(box().querySelector('.x')!, 'Escape'); // 카드 안에서 눌러도 상위가 처리(핀이 아니어도 Esc)
		await tick();
		expect(ondeselect).toHaveBeenCalledWith(true);
		expect(document.activeElement).toBe(mid);
		r.unmount();
	});
});

describe('ComplexMap Ctrl/⌘+휠 확대', () => {
	const wheel = (el: Element, o: WheelEventInit) => {
		const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ...o });
		el.dispatchEvent(ev);
		return ev;
	};

	it('Ctrl+휠은 확대(브라우저 확대는 막음), ⌘+휠은 축소, 연속 이벤트는 한 번만', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk();
		const { r } = await mount({}, sdk);
		const z0 = sdk.map().getZoom();
		const a = wheel(box(), { ctrlKey: true });
		expect(a.defaultPrevented).toBe(true);
		expect(sdk.map().getZoom()).toBe(z0 + 1);
		wheel(box(), { ctrlKey: true }); // 120ms 안: 무시
		expect(sdk.map().getZoom()).toBe(z0 + 1);
		await new Promise((res) => setTimeout(res, 140));
		const b = wheel(box(), { metaKey: true, deltaY: 100 });
		expect(b.defaultPrevented).toBe(true);
		expect(sdk.map().getZoom()).toBe(z0);
		r.unmount();
	});

	it('휠만 돌리면 페이지가 스크롤되고(막지 않음) 안내가 1.6초 뜬다', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk();
		const { r } = await mount({}, sdk);
		const z0 = sdk.map().getZoom();
		const ev = wheel(box(), {});
		expect(ev.defaultPrevented).toBe(false);
		expect(sdk.map().getZoom()).toBe(z0);
		flushSync();
		expect(root().querySelector('[data-testid="wheel-hint"]')?.textContent).toContain(
			'지도를 확대·축소하려면 Ctrl 키를 누른 채 스크롤하세요'
		);
		expect(WHEEL_HINT_MS).toBe(1600);
		await new Promise((res) => setTimeout(res, WHEEL_HINT_MS + 100));
		flushSync();
		expect(root().querySelector('[data-testid="wheel-hint"]')).toBeNull();
		r.unmount();
	});

	it('모바일은 안내 없이 페이지 스크롤 그대로(휠 이벤트가 없음)', async () => {
		await page.viewport(414, 896);
		const { r } = await mount();
		wheel(box(), {});
		flushSync();
		expect(root().querySelector('[data-testid="wheel-hint"]')).toBeNull();
		r.unmount();
	});
});

describe('ComplexMap 카드', () => {
	it('PC는 핀에 붙는 카드(제목·닫기·네이버 링크), 모바일은 카드 없음(시트는 페이지)', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk();
		const a = await mount(
			{ items: CROSS, selectedId: 'east', watchHref: (id: string) => `/w?c=${id}` },
			sdk
		);
		const card = root().querySelector('[data-testid="complex-card"]')!;
		expect(card.querySelector('h3')?.textContent).toBe('동쪽');
		expect(card.getAttribute('aria-labelledby')).toBe('rm-iw-t');
		expect(card.querySelector('a[href^="https://map.naver.com/p/search/"]')).not.toBeNull();
		expect(card.querySelector('a[href="/w?c=east"]')?.textContent).toContain('점수 근거 보기');
		a.r.unmount();
		await page.viewport(414, 896);
		const b = await mount({ items: CROSS, selectedId: 'east' });
		expect(root().querySelector('[data-testid="complex-card"]')).toBeNull();
		b.r.unmount();
	});
	it('Info-1: 낮은 PC 지도에서 카드는 카운터 아래~지도 아래 여백 안 높이로 줄고, 가운데 정보만 스크롤(제목·버튼은 보임)', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk();
		const { r } = await mount(
			{ items: CROSS, selectedId: 'east', watchHref: (id: string) => `/w?c=${id}` },
			sdk
		);
		const host = root();
		const box = host.querySelector('.box') as HTMLElement;
		host.style.height = '360px';
		box.style.height = '360px';
		sdk.fire(sdk.map(), 'idle');
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		flushSync();
		const card = host.querySelector('[data-testid="complex-card"]') as HTMLElement;
		const count = host.querySelector('[data-testid="map-count"]') as HTMLElement;
		const bd = card.querySelector('.bd') as HTMLElement;
		const cap = box.clientHeight - (12 + count.offsetHeight + 8) - 36;
		expect(card.style.getPropertyValue('--iw-max')).toBe(`${cap}px`);
		expect(card.offsetHeight).toBeLessThanOrEqual(cap);
		expect(bd.scrollHeight).toBeGreaterThan(bd.clientHeight); // 넘친 정보는 카드 안 스크롤
		const cr = card.getBoundingClientRect();
		const cta = [...card.querySelectorAll('a')].find((a) =>
			a.textContent?.includes('점수 근거 보기')
		)!;
		const ar = cta.getBoundingClientRect();
		expect(ar.height).toBeGreaterThan(0);
		expect(ar.bottom).toBeLessThanOrEqual(cr.bottom);
		expect(card.querySelector('h3')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(cr.top);
		// 키 큰 지도에서는 상한이 카드보다 커서 스크롤 없음(지금 모양 그대로)
		host.style.height = '900px';
		box.style.height = '900px';
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		flushSync();
		expect(bd.scrollHeight).toBeLessThanOrEqual(bd.clientHeight);
		r.unmount();
	});
});

describe('ComplexMap 카드 시세 선(B10)', () => {
	const hist = () =>
		new Response(
			JSON.stringify({
				points: [
					{ d: '2026-12-01', med: 58000, askMin: null, askMax: null },
					{ d: '2026-12-09', med: 59600, askMin: null, askMax: null }
				],
				capped: false
			}),
			{ status: 200, headers: { 'content-type': 'application/json' } }
		);
	it('기본은 시세 선 자리·요청이 없고, spark를 켜면 카드 안 고정 높이 칸에 선이 붙는다 — 낮은 지도에서도 제목·버튼은 카드 안에 온전히', async () => {
		await page.viewport(1280, 800);
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => hist());
		const off = await mount(
			{ items: CROSS, selectedId: 'east', watchHref: (id: string) => `/w?c=${id}` },
			fakeSdk()
		);
		await new Promise((res) => setTimeout(res, 40));
		expect(root().querySelector('[data-testid="spark-slot"]')).toBeNull();
		expect(fetchSpy).not.toHaveBeenCalled();
		off.r.unmount();

		const sdk = fakeSdk();
		const { r } = await mount(
			{ items: CROSS, selectedId: 'east', watchHref: (id: string) => `/w?c=${id}`, spark: true },
			sdk
		);
		const host = root();
		const box = host.querySelector('.box') as HTMLElement;
		host.style.height = '420px';
		box.style.height = '420px';
		sdk.fire(sdk.map(), 'idle');
		await frames();
		flushSync();
		const card = host.querySelector('[data-testid="complex-card"]') as HTMLElement;
		const slot = card.querySelector('[data-testid="spark-slot"]') as HTMLElement;
		expect(slot).not.toBeNull();
		const before = card.offsetHeight;
		await vi.waitFor(() => expect(card.querySelector('path.ln')).not.toBeNull());
		await frames();
		// 칸 높이가 처음부터 같아 선이 붙어도 카드 높이가 변하지 않는다
		expect(card.offsetHeight).toBe(before);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const cr = card.getBoundingClientRect();
		const br = box.getBoundingClientRect();
		expect(cr.top).toBeGreaterThanOrEqual(br.top);
		expect(cr.bottom).toBeLessThanOrEqual(br.bottom);
		const cta = [...card.querySelectorAll('a')].find((a) =>
			a.textContent?.includes('점수 근거 보기')
		)!;
		expect(cta.getBoundingClientRect().bottom).toBeLessThanOrEqual(cr.bottom);
		expect(card.querySelector('h3')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(cr.top);
		r.unmount();
		vi.restoreAllMocks();
	});
});

const frames = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
/** PC 카드 하나를 지정한 지도 크기로 띄운다(가짜 SDK 좌표식에서 핀은 ~(201, 201)) */
async function mountSized(
	w: number,
	h: number,
	sdk = fakeSdk(),
	lng = 126.567,
	o: { lat?: number; extra?: Partial<LocatedItem>; others?: LocatedItem[]; spark?: boolean } = {}
) {
	await page.viewport(1280, 900);
	// 가짜 마커: 왼쪽 = (경도 − 126.5) × 3000px, 위 = (38 − 위도) × 3000px
	const items = [
		item({
			id: 'east',
			name: '동쪽',
			lat: o.lat ?? 37.933,
			lng,
			tier: 'target',
			score: 80.4,
			...o.extra
		}),
		...(o.others ?? [])
	];
	const m = await mount(
		{ items, selectedId: 'east', watchHref: (id: string) => `/w?c=${id}`, spark: o.spark },
		sdk
	);
	const host = root();
	const bx = host.querySelector('.box') as HTMLElement;
	// 테스트 환경엔 tokens.css가 없어 이 시험이 보는 라이트 값만 심는다(tokens.css와 같은 값)
	for (const [k, v] of [
		['--color-surface', '#ffffff'],
		['--text-base', '0.9375rem'],
		['--text-sm', '0.8125rem'],
		['--radius-md', '12px']
	])
		host.style.setProperty(k, v);
	for (const el of [host, bx]) {
		el.style.width = `${w}px`;
		el.style.height = `${h}px`;
	}
	sdk.fire(sdk.map(), 'idle');
	await frames();
	flushSync();
	await frames();
	flushSync();
	const card = host.querySelector('[data-testid="complex-card"]') as HTMLElement;
	return { ...m, host, bx, card, bd: card.querySelector('.bd') as HTMLElement };
}

/**
 * 선택 확대(120ms)가 끝나고 이름표 자리(fitLabel: data-side 또는 hid)가 정해질 때까지 기다린다 — 고정 2프레임 대기는
 * 부하 시 확대 도중에 재서 플래키했다(후속 4 리뷰 L-2). 자리가 두 번 연속 같은 값이면 끝난 것으로 본다
 */
async function labelSettled(host: HTMLElement) {
	let last = '';
	await expect
		.poll(
			() => {
				const pin = host.querySelector('.rm-pin[aria-pressed="true"]');
				const lab = pin?.querySelector<HTMLElement>('.rm-lab');
				const sh = pin?.querySelector('svg.sh');
				if (!pin || !lab || !sh) return false;
				const a = new DOMMatrix(getComputedStyle(sh).transform).a;
				if (a < 1.139 || !(lab.classList.contains('hid') || lab.dataset.side)) return false;
				const q = lab.getBoundingClientRect();
				const now = `${lab.className}|${lab.dataset.side}|${q.left},${q.top}|${pin.getBoundingClientRect().top}`;
				const same = now === last;
				last = now;
				return same;
			},
			{ timeout: 3000, interval: 30 }
		)
		.toBe(true);
}

const LONG_BODY: Partial<LocatedItem> = {
	address:
		'경기도 파주시 와석순환로 101번길 4 (목동동, 아주 긴 도로명 주소 예시) 1동 101호 '.repeat(3),
	priceAsOf: '2026-11-04'
};
const LONG_NAME = '힐스테이트 운정 더 센트럴 스카이 파크뷰 2차 아파트';
/**
 * 이름표 네 자리가 모두 막히는 선택 핀(§25 보충 6 (A)) — 숨김 경우: 지도 맨 위(버튼 윗변 y 20)라 핀 위 자리는 지도 밖,
 * 아래 자리는 아래 카드에 걸리고, 이름이 길어(≈600px) 960 지도에서 왼쪽·오른쪽 어디에도 안 들어간다
 */
const BLOCKED = { y: 20, name: `${LONG_NAME} ${LONG_NAME}` };

describe('ComplexMap 카드 본문·하단·도킹(디자이너 F3)', () => {
	it('F3-1: 넘치면 하단 24px 페이드, 끝까지 내리면 없어진다 · 스크롤 영역 role=region, aria-label="{이름} 단지 상세", tabindex=0 · 스크롤바 숨김', async () => {
		// 이 높이에선 F3-4 머리(F4-2) — 본문(주소·기준일)이 길어 머리 모양에서도 넘친다
		const { r, card, bd } = await mountSized(960, 360, fakeSdk(), 126.567, { extra: LONG_BODY });
		const bdw = card.querySelector('.bdw') as HTMLElement;
		expect(bd.getAttribute('role')).toBe('region');
		expect(bd.getAttribute('aria-label')).toBe('동쪽 단지 상세');
		expect(bd.scrollHeight).toBeGreaterThan(bd.clientHeight);
		expect(bd.getAttribute('tabindex')).toBe('0');
		expect(getComputedStyle(bd).scrollbarWidth).toBe('none');
		expect(bdw.classList.contains('more')).toBe(true);
		const fade = getComputedStyle(bdw, '::after');
		expect(fade.height).toBe('24px');
		expect(fade.backgroundImage).toContain('linear-gradient');
		bd.scrollTop = bd.scrollHeight;
		bd.dispatchEvent(new Event('scroll'));
		flushSync();
		expect(bdw.classList.contains('more')).toBe(false);
		expect(getComputedStyle(bdw, '::after').content).toBe('none');
		bd.scrollTop = 0;
		bd.dispatchEvent(new Event('scroll'));
		flushSync();
		expect(bdw.classList.contains('more')).toBe(true);
		r.unmount();
	});
	it('F3-1: 넘치지 않으면 페이드·탭 정지 없음(라벨은 그대로)', async () => {
		const { r, card, bd } = await mountSized(960, 900);
		expect(bd.scrollHeight).toBeLessThanOrEqual(bd.clientHeight);
		expect(bd.hasAttribute('tabindex')).toBe(false);
		expect(bd.getAttribute('aria-label')).toBe('동쪽 단지 상세');
		expect(card.querySelector('.bdw')!.classList.contains('more')).toBe(false);
		r.unmount();
	});
	it('F3-2: [네이버 지도에서 보기]는 스크롤 영역 밖 고정 하단 40px 한 줄, 그 아래 [점수 근거 보기] — 낮은 지도에서도 둘 다 카드 안에 온전히', async () => {
		const { r, card, bd } = await mountSized(960, 360);
		const ft = card.querySelector('.ft') as HTMLElement;
		const link = ft.querySelector('a.rm-ext') as HTMLElement;
		const cta = ft.querySelector('a.pri') as HTMLElement;
		expect(link?.textContent).toContain('네이버 지도에서 보기');
		expect(bd.querySelector('a.rm-ext')).toBeNull();
		expect(card.querySelectorAll('a.rm-ext')).toHaveLength(1);
		const row = link.parentElement!.getBoundingClientRect();
		expect(row.height).toBe(40);
		const lr = link.getBoundingClientRect();
		const br = cta.getBoundingClientRect();
		const cr = card.getBoundingClientRect();
		expect(lr.bottom).toBeLessThanOrEqual(br.top);
		expect(lr.top).toBeGreaterThanOrEqual(bd.getBoundingClientRect().bottom);
		expect(br.bottom).toBeLessThanOrEqual(cr.bottom);
		expect(getComputedStyle(link.parentElement!).fontSize).toBe('15px');
		r.unmount();
	});
	it('F3-3: 좁은 지도(폭 < 320 + (핀 폭/2 + 16)×2)는 지도 안 하단 도킹 시트 — 좌우 8px, 위 모서리만 12, 화살표 없음, 55% 상한, 카운터·컨트롤 안 가림', async () => {
		const sdk = fakeSdk();
		const { r, card, bx, host } = await mountSized(380, 600, sdk);
		expect(card.classList.contains('dock')).toBe(true);
		expect(card.classList.contains('pending')).toBe(false);
		expect(card.style.left).toBe('');
		const b = bx.getBoundingClientRect();
		const c = card.getBoundingClientRect();
		expect(Math.round(c.left - b.left)).toBe(8);
		expect(Math.round(b.right - c.right)).toBe(8);
		// (d) 시트 아래 여백 34px(태블릿 카드와 같음 — 지도 하단 로고·저작권 표기를 가리지 않음)
		expect(Math.round(b.bottom - c.bottom)).toBe(34);
		expect(c.height).toBeLessThanOrEqual(Math.round(600 * 0.55));
		const cs = getComputedStyle(card);
		expect(cs.borderTopLeftRadius).toBe(cs.borderTopRightRadius);
		expect(cs.borderTopLeftRadius).not.toBe('0px');
		expect(cs.borderBottomLeftRadius).toBe('0px');
		expect(getComputedStyle(card, '::after').display).toBe('none');
		for (const sel of ['[data-testid="map-count"]', '.ctls']) {
			const e = host.querySelector(sel)!.getBoundingClientRect();
			expect(e.bottom, sel).toBeLessThanOrEqual(c.top);
		}
		// 고정 하단 두 동작은 시트에도
		expect(card.querySelector('.ft a.rm-ext')).not.toBeNull();
		expect(card.querySelector('.ft a.pri')).not.toBeNull();
		// auto-pan: 핀 중심이 시트 위 남은 영역(0 … 시트 윗변)의 세로 가운데로
		const pin = host.querySelector('.rm-pin[aria-pressed="true"]') ?? host.querySelector('.rm-pin');
		const pr = pin!.getBoundingClientRect();
		expect(sdk.calls.panArgs.length).toBeGreaterThan(0);
		const moved = -sdk.calls.panArgs.reduce((a, p) => a + p.y, 0);
		const pinCy = pr.top + pr.height / 2 - b.top; // 가짜 SDK는 panBy로 핀을 옮기지 않는다 → 옮길 양으로 확인
		expect(Math.abs(pinCy + moved - (c.top - b.top) / 2)).toBeLessThanOrEqual(24);
		// F3-4: 시트 제목 행 = 1줄 말줄임 제목(title=전체 이름) · 점수 75.5(24px bold) /100(13px) · 닫기(맨 오른쪽)
		const hd = card.querySelector('.hd') as HTMLElement;
		const h3 = hd.querySelector('h3') as HTMLElement;
		expect(h3.getAttribute('title')).toBe('동쪽');
		const hcs = getComputedStyle(h3);
		expect([hcs.whiteSpace, hcs.overflow, hcs.textOverflow]).toEqual([
			'nowrap',
			'hidden',
			'ellipsis'
		]);
		const sc = hd.querySelector('[data-testid="dock-score"]') as HTMLElement;
		expect(sc.textContent?.replace(/\s/g, '')).toBe('80.4/100');
		expect(getComputedStyle(sc.querySelector('b')!).fontSize).toBe('24px');
		expect(getComputedStyle(sc.querySelector('b')!).fontWeight).toBe('700');
		expect(getComputedStyle(sc.querySelector('small')!).fontSize).toBe('13px');
		const kids = [...hd.children];
		expect(kids.indexOf(h3)).toBeLessThan(kids.indexOf(sc));
		expect(kids.at(-1)?.classList.contains('x')).toBe(true);
		expect((kids.at(-1) as HTMLElement).getBoundingClientRect().height).toBe(44);
		// 둘째 줄: 등급 칩 + 실거래 중앙값(정확값 팝오버 버튼 유지)
		const sub = card.querySelector('.dsub') as HTMLElement;
		expect(sub.querySelector('.gb')).not.toBeNull();
		expect(sub.textContent).toContain('실거래 중앙값');
		// 스크롤 본문: 주소·세대·준공·기준일만(점수·칩·중앙값·링크 없음)
		const body = card.querySelector('.bd') as HTMLElement;
		expect(body.querySelector('.sc, .gb, .kv, .lk, [data-testid="dock-score"]')).toBeNull();
		expect(body.querySelectorAll('p.meta').length).toBeGreaterThan(0);
		r.unmount();
	});
	it('L-1(1024×600급 낮은 지도): 시트 본문은 120px 이상 — 모자라면 카운터·컨트롤 한도까지 올리고, 그래도 모자라면 링크 줄을 본문 안으로', async () => {
		// 1024×600 PC 화면의 지도 높이(420) — 컨트롤 아래 끝(+8)까지가 한도라 시트는 한도에 걸리고 링크 줄이 본문으로
		const { r, card, bx, host, bd } = await mountSized(380, 420);
		expect(card.classList.contains('dock')).toBe(true);
		const b = bx.getBoundingClientRect();
		const c = card.getBoundingClientRect();
		expect(Math.round(b.bottom - c.bottom)).toBe(34);
		const reserve = Math.max(
			...['[data-testid="map-count"]', '.ctls'].map(
				(sel) => host.querySelector(sel)!.getBoundingClientRect().bottom - b.top + 8
			)
		);
		expect(c.top - b.top).toBeGreaterThanOrEqual(reserve - 0.5);
		expect(parseFloat(card.style.getPropertyValue('--dock-max'))).toBe(
			Math.round(420 - 34 - reserve)
		);
		// 링크는 한 곳에만 — 이 높이에서는 본문 안(고정 하단엔 [점수 근거 보기]만), 본문 칸 ≥ min(120, 내용)
		expect(card.querySelectorAll('a.rm-ext')).toHaveLength(1);
		expect(bd.querySelector('a.rm-ext')).not.toBeNull();
		expect(card.querySelector('.ft a.rm-ext')).toBeNull();
		expect(card.querySelector('.ft a.pri')).not.toBeNull();
		expect(bd.clientHeight).toBeGreaterThanOrEqual(Math.min(120, bd.scrollHeight) - 0.5);
		r.unmount();
		// 더 높으면 시트 상한만 올려서(55%보다 크게, 본문 120 몫) 해결 — 링크는 고정 하단 그대로
		const t = await mountSized(380, 540);
		expect(t.card.classList.contains('dock')).toBe(true);
		const chrome = t.card.offsetHeight - (t.card.querySelector('.bdw') as HTMLElement).offsetHeight;
		const mx = parseFloat(t.card.style.getPropertyValue('--dock-max'));
		expect(mx).toBeGreaterThan(Math.round(540 * 0.55));
		expect(mx).toBe(chrome + 120);
		expect(t.card.querySelector('.ft a.rm-ext')).not.toBeNull();
		expect(t.bd.querySelector('a.rm-ext')).toBeNull();
		t.r.unmount();
	});
	it('B10 L-2: 도킹 시트에서는 시세 선이 한 줄로 접히고(28px 칸), 본문 최소 높이가 그만큼 올라 그 줄이 스크롤 없이 보인다', async () => {
		const hist = () =>
			new Response(
				JSON.stringify({
					points: [
						{ d: '2026-12-01', med: 58000, askMin: null, askMax: null },
						{ d: '2026-12-09', med: 59600, askMin: null, askMax: null }
					],
					capped: false
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => hist());
		const t = await mountSized(380, 540, fakeSdk(), 126.567, { spark: true });
		expect(t.card.classList.contains('dock')).toBe(true);
		await vi.waitFor(() =>
			expect(t.card.querySelector('[data-testid="spark-change"]')).not.toBeNull()
		);
		await frames();
		flushSync();
		const sp = t.card.querySelector('[data-testid="complex-spark"]') as HTMLElement;
		expect(sp.classList.contains('compact')).toBe(true);
		expect(Math.round(sp.getBoundingClientRect().height)).toBe(28);
		// 선·날짜 줄은 접혔다(스크린리더용 요약은 남는다)
		expect(sp.querySelector('svg')).toBeNull();
		expect(sp.querySelector('.rng')).toBeNull();
		expect(sp.querySelector('.sr-only')).not.toBeNull();
		// 본문 최소 높이: 시트 상한 = 고정 부분 + 158(120 + 접힌 줄 38), 시세 줄이 본문 칸 안에 온전히 보인다
		const chrome = t.card.offsetHeight - (t.card.querySelector('.bdw') as HTMLElement).offsetHeight;
		expect(parseFloat(t.card.style.getPropertyValue('--dock-max'))).toBe(chrome + 158);
		const bdr = t.bd.getBoundingClientRect();
		const row = t.card.querySelector('[data-testid="spark-change"]')!.getBoundingClientRect();
		expect(t.bd.scrollTop).toBe(0);
		expect(row.top).toBeGreaterThanOrEqual(bdr.top);
		expect(row.bottom).toBeLessThanOrEqual(bdr.bottom + 0.5);
		// 접힌 칸 안에서 한 줄이 위 테두리 1px만큼 넘치지 않는다(B13 리뷰 Nit-8). 테스트 환경엔 tokens.css가 없어 테두리 색을 심는다
		sp.style.setProperty('--color-line', '#DCE0E7');
		expect(getComputedStyle(sp).borderTopWidth).toBe('1px');
		const line = sp.querySelector('.row')!.getBoundingClientRect();
		expect(line.bottom).toBeLessThanOrEqual(sp.getBoundingClientRect().bottom + 0.05);
		// (같은 단지의 기록은 앞선 시험이 받아 둔 60초 보관을 쓸 수 있어 요청 횟수는 보지 않는다)
		void spy;
		t.r.unmount();
		vi.restoreAllMocks();
	});
	it('B13 리뷰 L-4: 상한까지 올려도 시세 줄이 본문에 안 들어가는 낮은 지도에서는 그 줄을 빼고(스크롤에 반쯤 걸치지 않게) 본문을 원래 최소로 잰다', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						points: [
							{ d: '2026-12-01', med: 58000, askMin: null, askMax: null },
							{ d: '2026-12-09', med: 59600, askMin: null, askMax: null }
						],
						capped: false
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
		);
		const at = async (h: number) => {
			const t = await mountSized(380, h, fakeSdk(), 126.567, { spark: true });
			await new Promise((r) => setTimeout(r, 300));
			await frames();
			flushSync();
			const res = {
				dock: t.card.classList.contains('dock'),
				spark: t.card.querySelector('[data-testid="spark-slot"]') != null,
				over: t.bd.scrollHeight - t.bd.clientHeight
			};
			t.r.unmount();
			return res;
		};
		// 넉넉한 지도: 줄이 있고 스크롤 없이 다 보인다(B10 L-2 그대로)
		expect(await at(450)).toEqual({ dock: true, spark: true, over: 0 });
		// 줄만 몇 px 밀려나는 높이(1280×800에 해당)·본문이 눌린 높이(720에 해당): 줄을 빼고 나머지는 스크롤 없이
		expect(await at(430)).toEqual({ dock: true, spark: false, over: 0 });
		const low = await at(360);
		expect(low.dock).toBe(true);
		expect(low.spark).toBe(false);
		vi.restoreAllMocks();
	});
	it('B14 리뷰 L-1·L-3(W3·W4)·I-4: 동작 줄이기에서도 접고, 접은 뒤에도 상한은 줄 기준(스크롤이 남지 않게), 지도가 커지면 줄을 돌려놓고, 닫았다 열면 새로 정한다', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						points: [
							{ d: '2026-12-01', med: 58000, askMin: null, askMax: null },
							{ d: '2026-12-09', med: 59600, askMin: null, askMax: null }
						],
						capped: false
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
		);
		const settle = async () => {
			await new Promise((r) => setTimeout(r, 400));
			await frames();
			flushSync();
		};
		const state = (t: Awaited<ReturnType<typeof mountSized>>) => {
			const card = t.host.querySelector('[data-testid="complex-card"]') as HTMLElement;
			const bd = card.querySelector('.bd') as HTMLElement;
			return {
				dock: card.classList.contains('dock'),
				spark: card.querySelector('[data-testid="spark-slot"]') != null,
				over: bd.scrollHeight - bd.clientHeight
			};
		};
		const resize = async (t: Awaited<ReturnType<typeof mountSized>>, h: number) => {
			for (const el of [t.host, t.bx]) el.style.height = `${h}px`;
			await settle();
			await settle();
		};
		const session = cdp();
		try {
			for (const reduce of [true, false]) {
				await session.send('Emulation.setEmulatedMedia', {
					features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }]
				});
				expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(reduce);
				const t = await mountSized(380, 430, fakeSdk(), 126.567, { spark: true });
				await settle();
				expect(state(t), `reduce=${reduce} 430`).toEqual({ dock: true, spark: false, over: 0 });
				// I-4: 지도가 커지면 줄을 다시 넣는다 · 다시 낮아지면 뺀다
				await resize(t, 540);
				expect(state(t), `reduce=${reduce} grow 540`).toEqual({ dock: true, spark: true, over: 0 });
				await resize(t, 430);
				expect(state(t), `reduce=${reduce} shrink 430`).toEqual({
					dock: true,
					spark: false,
					over: 0
				});
				// W3: 닫는 동안 지도가 커져도, 다시 열면 앞 시트의 '뺌'이 남지 않는다
				await t.r.rerender({ selectedId: null });
				await settle();
				for (const el of [t.host, t.bx]) el.style.height = '540px';
				await settle();
				await t.r.rerender({ selectedId: 'east' });
				await settle();
				await settle();
				expect(state(t), `reduce=${reduce} reopen 540`).toEqual({
					dock: true,
					spark: true,
					over: 0
				});
				t.r.unmount();
			}
			// W4: 긴 본문 — 줄을 뺀 뒤 상한을 120 기준으로 다시 재면 38px 내려가 스크롤이 남는다(뺀 보람이 없다). 상한은 줄 기준 그대로
			for (const h of [560, 600, 640]) {
				const t = await mountSized(380, h, fakeSdk(), 126.567, { spark: true, extra: LONG_BODY });
				await settle();
				const st = state(t);
				expect(st.dock, `long ${h}`).toBe(true);
				if (!st.spark) expect(st.over, `long ${h}: 줄을 뺐으면 스크롤 없이`).toBe(0);
				t.r.unmount();
			}
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
			vi.restoreAllMocks();
		}
	});
	it('Nit-1·Info-1: 지도 크기가 바뀌면 넘침(탭 정지·페이드)을 다시 재고 카드를 다시 놓는다(한 번 — 되풀이 없음)', async () => {
		const sdk = fakeSdk();
		const { r, card, bd, host, bx } = await mountSized(960, 900, sdk);
		expect(bd.hasAttribute('tabindex')).toBe(false);
		for (const el of [host, bx]) el.style.height = '360px';
		await frames();
		flushSync();
		await frames();
		flushSync();
		// 낮아진 지도: 보통 모양에선 점수·가격이 페이드 아래라 F3-4 머리로(F4-2) — 넘침·탭 정지·페이드는 그 모양에서 다시 잰다
		expect(card.classList.contains('cmp')).toBe(true);
		const over = bd.scrollHeight - bd.clientHeight > 1;
		expect(bd.hasAttribute('tabindex')).toBe(over);
		expect(card.querySelector('.bdw')!.classList.contains('more')).toBe(over);
		const n = sdk.calls.panArgs.length;
		await new Promise((res) => setTimeout(res, 600));
		expect(sdk.calls.panArgs.length).toBe(n);
		for (const el of [host, bx]) el.style.height = '900px';
		await frames();
		flushSync();
		await frames();
		flushSync();
		expect(bd.hasAttribute('tabindex')).toBe(false);
		// 다시 높아지면 보통 모양으로(앞서 잰 보통 모양 값으로 판정 — 되풀이 없음)
		expect(card.classList.contains('cmp')).toBe(false);
		r.unmount();
	});
	it('B18(B15-L1): 접힌 채 지도가 조금씩 커질 때(아직 모자람) 시세 줄이 한 프레임도 그려지지 않는다 · 충분히 커지면 돌아온다(최종 배치 동일)', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						points: [
							{ d: '2026-12-01', med: 58000, askMin: null, askMax: null },
							{ d: '2026-12-09', med: 59600, askMin: null, askMax: null }
						],
						capped: false
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
		);
		const settle = async () => {
			await new Promise((r) => setTimeout(r, 400));
			await frames();
			flushSync();
		};
		const session = cdp();
		try {
			for (const reduce of [true, false]) {
				await session.send('Emulation.setEmulatedMedia', {
					features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }]
				});
				const t = await mountSized(380, 430, fakeSdk(), 126.567, { spark: true });
				await settle();
				const card = t.host.querySelector('[data-testid="complex-card"]') as HTMLElement;
				expect(
					card.querySelector('[data-testid="spark-slot"]'),
					`reduce=${reduce} 430 접힘`
				).toBeNull();
				// 매 프레임(그리기 직전) 시세 칸이 있는지 기록
				let seen = 0;
				let on = true;
				const sample = () => {
					if (!on) return;
					if (card.querySelector('[data-testid="spark-slot"]')) seen++;
					requestAnimationFrame(sample);
				};
				requestAnimationFrame(sample);
				// 430에서 접힘, 약 440부터 들어감(재어 둔 문턱) — 그 아래 1~2px 성장 단계마다 예전엔 한 프레임 깜빡였다
				for (const h of [431, 432, 434, 436]) {
					for (const el of [t.host, t.bx]) el.style.height = `${h}px`;
					await frames();
					await new Promise((r) => setTimeout(r, 60));
				}
				await settle();
				on = false;
				expect(seen, `reduce=${reduce}: 모자란 성장 단계에서 시세 줄이 그려진 프레임 수`).toBe(0);
				expect(card.querySelector('[data-testid="spark-slot"]')).toBeNull();
				const bd = card.querySelector('.bd') as HTMLElement;
				expect(bd.scrollHeight - bd.clientHeight).toBe(0);
				// 충분히 커지면 돌아온다(B15와 같은 최종 배치)
				for (const el of [t.host, t.bx]) el.style.height = '540px';
				await settle();
				await settle();
				expect(
					card.querySelector('[data-testid="spark-slot"]'),
					`reduce=${reduce} 540`
				).not.toBeNull();
				expect(bd.scrollHeight - bd.clientHeight).toBe(0);
				t.r.unmount();
			}
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
			vi.restoreAllMocks();
		}
	});

	it('후속 3 리뷰 L-1: 선택 한 번에 같은 pan이 두 번 나가지 않는다 — 머리 모양(F4-2)으로 바뀌는 낮은 지도, reduced-motion·보통 모두', async () => {
		const origMM = window.matchMedia;
		let reduced = false;
		window.matchMedia = ((q: string) => {
			const real = origMM.call(window, q);
			if (!q.includes('reduce')) return real;
			return {
				media: q,
				matches: reduced,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				addListener: () => {},
				removeListener: () => {},
				dispatchEvent: () => false
			} as MediaQueryList;
		}) as typeof window.matchMedia;
		try {
			let cmp = 0;
			let panned = 0;
			for (const red of [true, false])
				for (const [x, y] of [
					[480, 40],
					[60, 30],
					[940, 60],
					[480, 180]
				]) {
					reduced = red;
					const sdk = fakeSdk({ movePins: 40 });
					const t = await mountSized(960, 360, sdk, 126.5 + x / 3000, {
						lat: 38 - y / 3000,
						extra: { medPrice: 63700, ...LONG_BODY }
					});
					// 막 민 뒤 기다리는 경로(팬 시간 + 여유)까지 끝나게
					await new Promise((res) => setTimeout(res, 700));
					await frames();
					if (t.card.classList.contains('cmp')) cmp++;
					const v = sdk.calls.panArgs.filter((p) => p.x || p.y).map((p) => `${p.x},${p.y}`);
					if (v.length) panned++;
					expect(new Set(v).size, `${red ? 'reduced' : 'normal'} ${x},${y}: ${v.join(' ')}`).toBe(
						v.length
					);
					t.r.unmount();
				}
			// 시험이 실제로 머리 모양 전환과 pan을 거쳤는지
			expect(cmp).toBeGreaterThan(0);
			expect(panned).toBeGreaterThan(0);
		} finally {
			window.matchMedia = origMM;
		}
	});
	it('후속 3 리뷰 L-1: 머리 모양을 먼저 정하고 한 번만 민다 — 다른 단지로 바꾸면 pan 1번, 카드는 곧바로(팬 대기 없이) 보인다', async () => {
		const sdk = fakeSdk({ movePins: 40 });
		const extra = { medPrice: 63700, ...LONG_BODY };
		const t = await mountSized(960, 360, sdk, 126.5 + 480 / 3000, {
			lat: 38 - 180 / 3000,
			extra,
			others: [
				item({ id: 'west', name: '서쪽', lat: 38 - 40 / 3000, lng: 126.5 + 300 / 3000, ...extra })
			]
		});
		await new Promise((res) => setTimeout(res, 700));
		await frames();
		sdk.calls.panArgs.length = 0;
		await t.r.rerender({ selectedId: 'west' });
		await new Promise((res) => setTimeout(res, 120));
		await frames();
		const card = root().querySelector('[data-testid="complex-card"]') as HTMLElement;
		expect(card.classList.contains('cmp')).toBe(true);
		expect(card.classList.contains('pending'), 'card shown without waiting for a second pan').toBe(
			false
		);
		await new Promise((res) => setTimeout(res, 600));
		expect(sdk.calls.panArgs.filter((p) => p.x || p.y)).toHaveLength(1);
		t.r.unmount();
	});
	it('F4-2: 앵커 카드는 점수·가격이 페이드 아래로 숨는 낮은 지도에서 F3-4 머리(제목 1줄 + 점수, 등급 칩 + 실거래 중앙값) — 높은 지도는 보통 모양', async () => {
		const extra = { medPrice: 63700, ...LONG_BODY };
		const lo = await mountSized(960, 360, fakeSdk(), 126.567, { extra });
		expect(lo.card.classList.contains('dock')).toBe(false);
		expect(lo.card.classList.contains('cmp')).toBe(true);
		expect(lo.card.classList.contains('pending')).toBe(false);
		const hd = lo.card.querySelector('.hd') as HTMLElement;
		expect(hd.querySelector('h3')!.getAttribute('title')).toBe('동쪽');
		const sc = hd.querySelector('[data-testid="dock-score"]') as HTMLElement;
		expect(sc.textContent?.replace(/\s/g, '')).toBe('80.4/100');
		const sub = lo.card.querySelector('.dsub') as HTMLElement;
		expect(sub.textContent).toContain('실거래 중앙값');
		// 점수·가격은 스크롤 본문 밖(첫 화면에 늘 보임), 카드 안에 온전히
		expect(lo.bd.querySelector('.sc, .kv, .gb')).toBeNull();
		const cr = lo.card.getBoundingClientRect();
		for (const e of [sc, sub.querySelector('.v') as HTMLElement]) {
			const q = e.getBoundingClientRect();
			expect(q.top).toBeGreaterThanOrEqual(cr.top);
			expect(q.bottom).toBeLessThanOrEqual(cr.bottom);
		}
		lo.r.unmount();
		const hi = await mountSized(960, 900, fakeSdk(), 126.567, { extra });
		expect(hi.card.classList.contains('cmp')).toBe(false);
		expect(hi.card.querySelector('[data-testid="dock-score"]')).toBeNull();
		// 보통 모양: 점수·가격 줄이 본문 보이는 칸(페이드 위) 안
		const br = hi.bd.getBoundingClientRect();
		const fade = hi.card.querySelector('.bdw.more') ? 24 : 0;
		for (const e of [...hi.bd.querySelectorAll<HTMLElement>('.sc, .kv')])
			expect(e.getBoundingClientRect().bottom).toBeLessThanOrEqual(br.bottom - fade + 0.5);
		hi.r.unmount();
	});
	it('§25 보충 4 (a)·F4-1: 앵커 카드 자동 팬 뒤 선택 핀 터치 영역(44)은 카운터·줌·전체 보기와 8px 이상 — 컨트롤 줄 오른쪽 끝 핀은 컨트롤 폭 + 핀 폭/2 + 16 안쪽으로 가로 이동', async () => {
		// 오른쪽 끝(x≈940, 끝 y≈100: 줌·전체 보기 밑) · 카운터 밑(x≈60, 끝 y≈40) · 컨트롤 아래 오른쪽 끝(x≈940, y≈600:
		// 버튼 940 … 984가 지도 오른쪽 960을 넘어 안쪽으로만 — 후속 3 리뷰 Info-1) · 컨트롤 아래 안쪽(x≈900, y≈600: 그대로)
		const cases = [
			{ x: 940, y: 100, moved: true },
			{ x: 60, y: 40, moved: true },
			{ x: 940, y: 600, moved: true },
			{ x: 900, y: 600, moved: false }
		];
		for (const k of cases) {
			const sdk = fakeSdk();
			const { r, bx, host } = await mountSized(960, 900, sdk, 126.5 + k.x / 3000, {
				lat: 38 - k.y / 3000
			});
			const b = bx.getBoundingClientRect();
			const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
			const pr = pin.getBoundingClientRect();
			// 가짜 SDK는 panBy로 핀을 옮기지 않는다 → 민 양을 더해 최종 자리
			const mx = -sdk.calls.panArgs.reduce((a, p) => a + p.x, 0);
			const my = -sdk.calls.panArgs.reduce((a, p) => a + p.y, 0);
			const p = { l: pr.left + mx, r: pr.right + mx, t: pr.top + my, b: pr.bottom + my };
			expect(pr.width, 'touch 44').toBe(44);
			expect(mx !== 0 || my !== 0, `${k.x},${k.y} moved`).toBe(k.moved);
			// Info-1: 민 뒤 터치 영역은 지도 안(위·좌우)
			expect(p.l, `${k.x},${k.y} left`).toBeGreaterThanOrEqual(b.left);
			expect(p.r, `${k.x},${k.y} right`).toBeLessThanOrEqual(b.right);
			expect(p.t, `${k.x},${k.y} top`).toBeGreaterThanOrEqual(b.top);
			if (k.x === 940 && k.y === 600) expect(Math.abs(my)).toBe(0);
			const ctls = host.querySelector('.ctls') as HTMLElement;
			const targets = [
				host.querySelector('[data-testid="map-count"]') as HTMLElement,
				...ctls.querySelectorAll<HTMLElement>('button')
			];
			for (const e of targets) {
				const q = e.getBoundingClientRect();
				const dx = Math.max(q.left - p.r, p.l - q.right, 0);
				const dy = Math.max(q.top - p.b, p.t - q.bottom, 0);
				expect(
					Math.hypot(dx, dy),
					`${k.x},${k.y} ↔ ${e.getAttribute('aria-label') ?? 'count'}`
				).toBeGreaterThanOrEqual(8);
			}
			if (k.x === 940 && k.y === 100) {
				// F4-1: 중심 ≤ 지도 폭 − 컨트롤 폭(지도 오른쪽 끝 ~ 컨트롤 왼쪽 끝) − 핀 폭/2(20) − 16, 가로로만
				const foot = b.right - ctls.getBoundingClientRect().left;
				expect((p.l + p.r) / 2 - b.left).toBeLessThanOrEqual(b.width - foot - 20 - 16 + 0.5);
				expect(my || 0).toBe(0);
			}
			r.unmount();
		}
	});
	it('F4-1 이름표: 선택 핀 이름표는 지도 끝에서 잘리지 않게 옮겨 지도 안(여백 8)에 온전히', async () => {
		for (const x of [950, 12, 480]) {
			const { r, bx, host } = await mountSized(960, 900, fakeSdk(), 126.5 + x / 3000, {
				lat: 38 - 600 / 3000,
				extra: { name: LONG_NAME }
			});
			const b = bx.getBoundingClientRect();
			const lab = host.querySelector('.rm-pin[aria-pressed="true"] .rm-lab') as HTMLElement;
			expect(lab.textContent).toBe(LONG_NAME);
			const q = lab.getBoundingClientRect();
			expect(q.left, `${x} left`).toBeGreaterThanOrEqual(b.left + 7.5);
			expect(q.right, `${x} right`).toBeLessThanOrEqual(b.right - 7.5);
			// 가운데 핀은 옮기지 않는다(아래 가운데)
			if (x === 480) {
				const pr = host.querySelector('.rm-pin[aria-pressed="true"]')!.getBoundingClientRect();
				expect(lab.dataset.side).toBe('below');
				expect(Math.abs((q.left + q.right) / 2 - (pr.left + pr.right) / 2)).toBeLessThanOrEqual(1);
			}
			r.unmount();
		}
	});
	it('§25 보충 5 (1)·보충 6 (A): 이름표는 카드와 1px도 겹치지 않는다 — 아래가 카드에 걸리면 핀 위로, 네 자리 모두 막히면 통째로 숨김', async () => {
		// 지도 위쪽 핀(끝 y≈110): 위 자리가 없어 아래 카드 → 이름표는 핀 위 · 가운데 핀(y≈600): 위 카드 → 아래 그대로
		// · 네 자리가 다 막힌 핀(BLOCKED) → 숨김
		for (const [y, side, name] of [
			[110, 'above', LONG_NAME],
			[600, 'below', LONG_NAME],
			[BLOCKED.y, null, BLOCKED.name]
		] as const) {
			const { r, host, card } = await mountSized(960, 900, fakeSdk(), 126.5 + 480 / 3000, {
				lat: 38 - y / 3000,
				extra: { name }
			});
			await labelSettled(host);
			const lab = host.querySelector('.rm-pin[aria-pressed="true"] .rm-lab') as HTMLElement;
			const q = lab.getBoundingClientRect();
			const c = card.getBoundingClientRect();
			const tag = `${y}`;
			expect(lab.classList.contains('hid'), `${tag} hid`).toBe(side === null);
			expect(getComputedStyle(lab).visibility).toBe(side === null ? 'hidden' : 'visible');
			if (side) {
				expect(lab.dataset.side, tag).toBe(side);
				const overlaps =
					q.left < c.right && q.right > c.left && q.top < c.bottom && q.bottom > c.top;
				expect(overlaps, `${tag} overlap`).toBe(false);
				// 아래·위 자리는 핀 중심 x가 이름표 가로 범위 안(부분 라벨 금지)
				const pr = host.querySelector('.rm-pin[aria-pressed="true"]')!.getBoundingClientRect();
				const cx = (pr.left + pr.right) / 2;
				expect(cx >= q.left && cx <= q.right, `${tag} centre`).toBe(true);
				if (side === 'above') expect(q.bottom).toBeLessThanOrEqual(pr.top);
			}
			// 핀과 점수 숫자는 그대로 다 보인다
			const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
			expect(getComputedStyle(pin.querySelector('svg .nm') as Element).visibility).toBe('visible');
			r.unmount();
		}
	});
	it('B10 플래키 뿌리: 선택 핀 확대(rm-sel-in)가 끝나면 이름표 자리를 최종 몸통 기준으로 다시 맞춘다', async () => {
		// 예전: 확대 도중(120ms)에 맞춘 자리가 그대로 남아 핀 위 이름표가 몸통에 1px 걸리거나, 막힘 판정이 달랐다
		const { r, host } = await mountSized(960, 900, fakeSdk(), 126.5 + 480 / 3000, {
			lat: 38 - 110 / 3000,
			extra: { name: LONG_NAME }
		});
		await labelSettled(host);
		const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
		const lab = pin.querySelector('.rm-lab') as HTMLElement;
		const settled = { side: lab.dataset.side, x: lab.style.getPropertyValue('--lab-x') };
		expect(settled.side).toBe('above');
		// 확대 도중에 맞춘 어긋난 자리를 흉내 낸다
		lab.dataset.side = 'below';
		lab.style.setProperty('--lab-x', '999px');
		lab.classList.add('hid');
		// 다른 애니메이션 이름은 무시한다
		pin.dispatchEvent(new AnimationEvent('animationend', { animationName: 'x', bubbles: true }));
		expect(lab.dataset.side).toBe('below');
		pin.dispatchEvent(
			new AnimationEvent('animationend', { animationName: 'rm-sel-in', bubbles: true })
		);
		expect(lab.dataset.side).toBe(settled.side);
		expect(lab.style.getPropertyValue('--lab-x')).toBe(settled.x);
		expect(lab.classList.contains('hid')).toBe(false);
		r.unmount();
	});
	it('§25 보충 7·8: 선택 받침 — 선택 핀에만 28×10 타원(핀 끝이 중심보다 1px 위, 채움 --pin-ink 30%, 테두리 2px --pin-ink, 그림자 없음), 이름표 숨김과 무관, 다크도 같은 색', async () => {
		// BLOCKED.y: 이름표 네 자리가 다 막혀 숨김, 600: 보임
		for (const y of [BLOCKED.y, 600]) {
			const { r, host } = await mountSized(960, 900, fakeSdk(), 126.5 + 480 / 3000, {
				lat: 38 - y / 3000,
				extra: { name: y === BLOCKED.y ? BLOCKED.name : LONG_NAME },
				others: [item({ id: 'w2', name: '옆', lat: 37.9, lng: 126.6 })]
			});
			await labelSettled(host);
			const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
			expect(pin.querySelector('.rm-lab')!.classList.contains('hid'), `${y} hid`).toBe(
				y === BLOCKED.y
			);
			const base = pin.querySelector('.rm-base') as HTMLElement;
			expect(base, `${y} base`).not.toBeNull();
			expect(base.getAttribute('aria-hidden')).toBe('true');
			const cs = getComputedStyle(base);
			expect([cs.width, cs.height, cs.borderTopWidth, cs.borderTopStyle]).toEqual([
				'28px',
				'10px',
				'2px',
				'solid'
			]);
			expect(cs.borderTopColor).toBe('rgb(18, 22, 29)');
			expect(cs.backgroundColor).toMatch(
				/^(rgba\(18, 22, 29, 0\.3\)|color\(srgb 0\.0705\d* 0\.0862\d* 0\.1137\d* \/ 0\.3\))$/
			);
			expect(cs.boxShadow).toBe('none');
			expect(cs.visibility).toBe('visible');
			// 핀 끝(버튼 아래 끝)이 타원 중심보다 1px 위, 가로 가운데
			const pr = pin.getBoundingClientRect();
			const br = base.getBoundingClientRect();
			expect((br.top + br.bottom) / 2 - pr.bottom).toBeCloseTo(1, 1);
			expect(Math.round(br.bottom - pr.bottom)).toBe(6);
			expect(Math.round((br.left + br.right) / 2)).toBe(Math.round((pr.left + pr.right) / 2));
			// 아래 이름표는 받침과 안 겹침(후속 4 리뷰 L-1)
			const lab = pin.querySelector('.rm-lab') as HTMLElement;
			if (!lab.classList.contains('hid') && lab.dataset.side === 'below')
				expect(lab.getBoundingClientRect().top, `${y} label over base`).toBeGreaterThanOrEqual(
					br.bottom
				);
			// 핀 모양 아래에 깔림
			expect(cs.zIndex).toBe('-1');
			expect(getComputedStyle(pin).isolation).toBe('isolate');
			// 선택 안 된 핀엔 없음
			expect(host.querySelector('.rm-pin:not(.sel) .rm-base')).toBeNull();
			// 확대 1 → 1.14를 120ms ease-out으로 한 번(reduced-motion이 아닐 때)
			const sh = getComputedStyle(pin.querySelector('svg.sh')!);
			expect([sh.animationName, sh.animationDuration, sh.animationTimingFunction]).toEqual([
				'rm-sel-in',
				'0.12s',
				'ease-out'
			]);
			r.unmount();
		}
		// 다크도 같은 색(지도 타일이 밝음, 보충 8 S-1): 테두리 --pin-ink, 채움 30%
		document.documentElement.dataset.theme = 'dark';
		try {
			const { r, host } = await mountSized(960, 900);
			host.style.setProperty('--color-text', '#EEF0F4');
			const cs = getComputedStyle(host.querySelector('.rm-pin.sel .rm-base') as HTMLElement);
			expect(cs.borderTopColor).toBe('rgb(18, 22, 29)');
			expect(cs.backgroundColor).toMatch(
				/^(rgba\(18, 22, 29, 0\.3\)|color\(srgb 0\.0705\d* 0\.0862\d* 0\.1137\d* \/ 0\.3\))$/
			);
			r.unmount();
		} finally {
			delete document.documentElement.dataset.theme;
		}
	});
	it('§25 보충 6 확인: 이름표를 숨겨도 선택 표시(1.14배 확대·3px 테두리)와 키보드 포커스 링은 그대로', async () => {
		for (const y of [BLOCKED.y, 600]) {
			const { r, host } = await mountSized(960, 900, fakeSdk(), 126.5 + 480 / 3000, {
				lat: 38 - y / 3000,
				extra: { name: y === BLOCKED.y ? BLOCKED.name : LONG_NAME } // BLOCKED: 네 자리가 다 막혀 숨김
			});
			await labelSettled(host);
			const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
			const lab = pin.querySelector('.rm-lab') as HTMLElement;
			expect(lab.classList.contains('hid'), `${y} hid`).toBe(y === BLOCKED.y);
			expect(pin.classList.contains('sel')).toBe(true);
			// 선택 확대 재생(120ms, §25 보충 7)이 끝난 값으로
			await new Promise((res) => setTimeout(res, 200));
			const sh = getComputedStyle(pin.querySelector('svg.sh') as Element).transform;
			expect(new DOMMatrix(sh).a, `${y} scale`).toBeCloseTo(1.14, 2);
			expect(getComputedStyle(pin.querySelector('svg .fl') as Element).strokeWidth).toBe('3px');
			expect(getComputedStyle(pin).visibility).toBe('visible');
			// 포커스 링(::before)은 이름표가 아니라 핀 버튼에 달린다
			pin.focus({ focusVisible: true } as FocusOptions);
			await expect.poll(() => pin.matches(':focus-visible')).toBe(true);
			expect(pin.matches(':focus-visible')).toBe(true);
			expect(getComputedStyle(pin, '::before').boxShadow, `${y} ring`).toMatch(
				/0px 0px 0px 2px.*0px 0px 0px 5px/
			);
			r.unmount();
		}
	});
	it('§25 보충 5 (2)·보충 6 (A): 이름표는 다른 핀(점수 숫자가 든 몸통)에 얹히지 않는다 — 아래가 막히면 다음 자리(핀 위 → 왼쪽 → 오른쪽)로, 떨어져 있으면 아래 그대로', async () => {
		for (const [dy, side] of [
			// 아래 자리는 숫자까지 덮고, 핀 위 자리는 위 카드가 막아 왼쪽
			[30, 'left'],
			// 아래 자리는 몸통 위쪽(머리·별)에 얹힘(dock 1024×700의 79 핀 같은 경우) → 왼쪽
			[50, 'left'],
			[160, 'below']
		] as const) {
			const other = item({
				id: 'nb',
				name: '이웃',
				lat: 38 - (600 + dy) / 3000,
				lng: 126.5 + 480 / 3000,
				tier: 'top',
				score: 79
			});
			const { r, host } = await mountSized(960, 900, fakeSdk(), 126.5 + 480 / 3000, {
				lat: 38 - 600 / 3000,
				others: [other]
			});
			await labelSettled(host);
			const lab = host.querySelector('.rm-pin[aria-pressed="true"] .rm-lab') as HTMLElement;
			const nm = host.querySelector('.rm-pin[data-id="nb"] svg.sh') as Element;
			const q = lab.getBoundingClientRect();
			const n = nm.getBoundingClientRect();
			const overlaps = q.left < n.right && q.right > n.left && q.top < n.bottom && q.bottom > n.top;
			expect(overlaps, `${dy} overlap`).toBe(false);
			expect(lab.classList.contains('hid'), `${dy} hid`).toBe(false);
			expect(lab.dataset.side, `${dy} side`).toBe(side);
			r.unmount();
		}
	});
	it('§25 보충 5 (5): 줌·전체 보기는 카드보다 위(z-index) · 놓인 앵커 카드는 컨트롤 버튼과 겹치지 않는다(겹치면 시트)', async () => {
		for (const [x, y] of [
			[8, 48],
			[8, 120],
			[30, 90],
			[200, 60],
			[380, 100]
		]) {
			const sdk = fakeSdk();
			const { r, host, card } = await mountSized(415, 468, sdk, 126.5 + x / 3000, {
				lat: 38 - y / 3000
			});
			await frames();
			flushSync();
			const ctls = host.querySelector('.ctls') as HTMLElement;
			expect(Number(getComputedStyle(ctls).zIndex)).toBeGreaterThan(
				Number(getComputedStyle(card).zIndex)
			);
			if (!card.classList.contains('dock') && !card.classList.contains('pending')) {
				const c = card.getBoundingClientRect();
				for (const b of ctls.querySelectorAll('button')) {
					const q = b.getBoundingClientRect();
					const hit = q.left < c.right && q.right > c.left && q.top < c.bottom && q.bottom > c.top;
					expect(hit, `${x},${y} ${b.getAttribute('aria-label')}`).toBe(false);
				}
			}
			r.unmount();
		}
	});
	it('F3-4 리뷰 L-1: 시트를 연 뒤 선택 핀은 카운터·줌 컨트롤 밑에 들어가지 않는다(시트 위 · 지도 안)', async () => {
		// 핀 가로 자리: 카운터 쪽(x≈30) · 가운데(x≈200) · 줌 컨트롤 쪽(x≈330) × 1024×600·1024×700급 지도 높이
		for (const h of [420, 468])
			for (const left of [8, 180, 316]) {
				const sdk = fakeSdk();
				const { r, card, bx, host } = await mountSized(380, h, sdk, 126.5 + left / 3000);
				expect(card.classList.contains('dock')).toBe(true);
				const b = bx.getBoundingClientRect();
				const c = card.getBoundingClientRect();
				const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
				const pr = pin.getBoundingClientRect();
				// 가짜 SDK는 panBy로 핀을 옮기지 않는다 → 민 양을 더해 최종 자리
				const mx = -sdk.calls.panArgs.reduce((a, p) => a + p.x, 0);
				const my = -sdk.calls.panArgs.reduce((a, p) => a + p.y, 0);
				const p = { l: pr.left + mx, r: pr.right + mx, t: pr.top + my, b: pr.bottom + my };
				expect(p.t, `h${h} top`).toBeGreaterThanOrEqual(b.top);
				expect(p.b, `h${h} above sheet`).toBeLessThanOrEqual(c.top);
				expect(p.l).toBeGreaterThanOrEqual(b.left);
				expect(p.r).toBeLessThanOrEqual(b.right);
				for (const sel of ['[data-testid="map-count"]', '.ctls']) {
					const e = host.querySelector(sel)!.getBoundingClientRect();
					const hit = p.l < e.right && p.r > e.left && p.t < e.bottom && p.b > e.top;
					expect(hit, `h${h} x${left} ${sel}`).toBe(false);
				}
				r.unmount();
			}
	});
	it('F3-4 리뷰 L-2: 높이만 줄여 핀이 지도 밖으로 나가면 먼저 그 단지로 다시 가운데 → 카드를 다시 놓고 카드 안 포커스를 지킨다', async () => {
		const origMM = window.matchMedia;
		window.matchMedia = ((q: string) => {
			const real = origMM.call(window, q);
			if (!q.includes('reduce')) return real;
			return {
				media: q,
				matches: true,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				addListener: () => {},
				removeListener: () => {},
				dispatchEvent: () => false
			} as MediaQueryList;
		}) as typeof window.matchMedia;
		try {
			const sdk = fakeSdk();
			const { r, card, host, bx } = await mountSized(960, 900, sdk);
			expect(card.classList.contains('pending')).toBe(false);
			const x = card.querySelector('button.x') as HTMLElement;
			x.focus();
			expect(document.activeElement).toBe(x);
			const pin = host.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement;
			let centred = 0;
			// 가짜 SDK의 setCenter: 그 단지를 지도 가운데 근처로 옮긴다(실제 SDK처럼)
			sdk.map().setCenter = () => {
				centred++;
				pin.style.top = '60px';
			};
			const pinY = pin.getBoundingClientRect().bottom - bx.getBoundingClientRect().top;
			const h = Math.floor(pinY - 40);
			for (const el of [host, bx]) el.style.height = `${h}px`;
			for (let i = 0; i < 4; i++) {
				await frames();
				flushSync();
			}
			expect(centred).toBe(1);
			expect(card.classList.contains('pending')).toBe(false);
			expect(document.activeElement).toBe(x);
			r.unmount();
		} finally {
			window.matchMedia = origMM;
		}
	});
	it('tip4 리뷰 L-2: reduced-motion(전역 0.01ms 전환)에서 시트인 채 폭을 줄여 다시 정해도 닫기 버튼 포커스가 body로 떨어지지 않는다', async () => {
		// 앱 전역 reduced-motion 규칙과 같은 모양: 모든 속성 0.01ms 전환 → 숨김이 풀린 직후 visibility가 아직 hidden
		const st = document.createElement('style');
		st.textContent =
			'.rm-map *, .rm-map *::before, .rm-map *::after { transition-duration: 0.01ms !important; }';
		document.head.append(st);
		try {
			const { r, card, host, bx } = await mountSized(380, 600);
			expect(card.classList.contains('dock')).toBe(true);
			const x = card.querySelector('button.x') as HTMLElement;
			x.focus();
			expect(document.activeElement).toBe(x);
			for (const el of [host, bx]) el.style.width = '330px';
			for (let i = 0; i < 8; i++) {
				await frames();
				flushSync();
			}
			await new Promise((res) => setTimeout(res, 300));
			await frames();
			expect(card.classList.contains('pending')).toBe(false);
			expect(document.activeElement).toBe(x);
			r.unmount();
		} finally {
			st.remove();
		}
	});
	it('Nit-1: 시트인 채 PC→태블릿으로 줄이면 .dock·탭 정지가 남지 않고, 다시 PC로 오면 시트로 다시 정한다', async () => {
		const { r, card, bd } = await mountSized(380, 360);
		expect(card.classList.contains('dock')).toBe(true);
		expect(bd.getAttribute('tabindex')).toBe('0');
		await page.viewport(900, 900);
		await frames();
		flushSync();
		await frames();
		flushSync();
		const c2 = root().querySelector('[data-testid="complex-card"]') as HTMLElement;
		expect(c2.classList.contains('dock')).toBe(false);
		expect(c2.querySelector('.dsub, [data-testid="dock-score"]')).toBeNull();
		const bd2 = c2.querySelector('.bd') as HTMLElement;
		expect(bd2.scrollHeight).toBeLessThanOrEqual(bd2.clientHeight + 1);
		expect(bd2.hasAttribute('tabindex')).toBe(false);
		expect(c2.querySelector('.bdw')!.classList.contains('more')).toBe(false);
		await page.viewport(1280, 900);
		await frames();
		flushSync();
		await frames();
		flushSync();
		await frames();
		flushSync();
		expect(root().querySelector('[data-testid="complex-card"]')!.classList.contains('dock')).toBe(
			true
		);
		r.unmount();
	});
	for (const reduced of [false, true])
		it(`(e) 시트를 열 때 지도 아래 끝이 창 밖이면 window.scrollBy({top: 지도 아래 끝 − (창 높이 − 16), behavior:'${reduced ? 'auto' : 'smooth'}'}) → 스크롤이 끝난 뒤 auto-pan 한 번 더(되풀이 없음)`, async () => {
			const log: string[] = [];
			const orig = window.scrollBy;
			const args: unknown[] = [];
			window.scrollBy = ((o?: ScrollToOptions) => {
				log.push('scroll');
				args.push(o);
			}) as typeof window.scrollBy;
			const origMM = window.matchMedia;
			window.matchMedia = ((q: string) => {
				const real = origMM.call(window, q);
				if (!q.includes('reduce')) return real;
				return {
					media: q,
					matches: reduced,
					onchange: null,
					addEventListener: () => {},
					removeEventListener: () => {},
					addListener: () => {},
					removeListener: () => {},
					dispatchEvent: () => false
				} as MediaQueryList;
			}) as typeof window.matchMedia;
			const spacer = document.createElement('div');
			spacer.style.height = '700px';
			document.body.prepend(spacer);
			try {
				const sdk = fakeSdk();
				const origPan = sdk.calls.panArgs.push.bind(sdk.calls.panArgs);
				sdk.calls.panArgs.push = (...p) => {
					log.push('pan');
					return origPan(...p);
				};
				const { r, bx } = await mountSized(380, 600, sdk);
				// 가짜 scrollBy는 실제로 올리지 않으므로 지도 아래 끝은 그대로 — 올릴 양 = 아래 끝 − (창 높이 − 16)
				const delta = Math.round(bx.getBoundingClientRect().bottom - (window.innerHeight - 16));
				expect(delta).toBeGreaterThan(0);
				expect(args).toEqual([{ top: delta, behavior: reduced ? 'auto' : 'smooth' }]);
				// 스크롤 전 첫 auto-pan → 스크롤 → (scrollend 전에는 다시 안 민다)
				expect(log).toEqual(['pan', 'scroll']);
				document.dispatchEvent(new Event('scrollend'));
				// 막 민 직후면 팬 시간 + 여유(300+50ms) 뒤에 다시 잰다(후속 4 리뷰 M-1)
				await expect.poll(() => log, { timeout: 2000 }).toEqual(['pan', 'scroll', 'pan']);
				// scrollend가 또 와도, 시간 한도가 지나도 더 밀지 않는다
				document.dispatchEvent(new Event('scrollend'));
				await new Promise((res) => setTimeout(res, 1000));
				expect(log).toEqual(['pan', 'scroll', 'pan']);
				r.unmount();
			} finally {
				window.scrollBy = orig;
				window.matchMedia = origMM;
				spacer.remove();
			}
		});
	it('후속 4 리뷰 M-1: reduced-motion 시트 — 즉시 스크롤의 scrollend(~9ms)가 옛 핀 자리로 같은 시트 팬을 한 번 더 내지 않고, 핀은 지도 안·시트는 보인다', async () => {
		const orig = window.scrollBy;
		// reduced의 scrollBy auto는 거의 바로 scrollend — 실제처럼 9ms 뒤에 보낸다
		window.scrollBy = (() => {
			setTimeout(() => document.dispatchEvent(new Event('scrollend')), 9);
		}) as typeof window.scrollBy;
		const origMM = window.matchMedia;
		window.matchMedia = ((q: string) => {
			const real = origMM.call(window, q);
			if (!q.includes('reduce')) return real;
			return {
				media: q,
				matches: true,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				addListener: () => {},
				removeListener: () => {},
				dispatchEvent: () => false
			} as MediaQueryList;
		}) as typeof window.matchMedia;
		const spacer = document.createElement('div');
		spacer.style.height = '700px';
		document.body.prepend(spacer);
		try {
			// 실제 SDK처럼 panBy 뒤 30ms에 핀을 옮긴다(그 사이에 잰 핀 자리는 옛 자리)
			const sdk = fakeSdk({ movePins: 30 });
			const { r, bx, card } = await mountSized(380, 600, sdk);
			await new Promise((res) => setTimeout(res, 1200));
			const pans = sdk.calls.panArgs.filter((p) => p.x || p.y).map((p) => `${p.x},${p.y}`);
			expect(pans.length).toBeGreaterThan(0);
			expect(new Set(pans).size, pans.join(' ')).toBe(pans.length);
			const b = bx.getBoundingClientRect();
			const pr = (
				bx.querySelector('.rm-pin[aria-pressed="true"]') as HTMLElement
			).getBoundingClientRect();
			const cx = (pr.left + pr.right) / 2;
			expect(cx, `pin x ${cx} in [${b.left}, ${b.right}]`).toBeGreaterThanOrEqual(b.left);
			expect(cx).toBeLessThanOrEqual(b.right);
			expect(pr.bottom).toBeGreaterThanOrEqual(b.top);
			expect(pr.bottom).toBeLessThanOrEqual(b.bottom);
			expect(card.classList.contains('dock')).toBe(true);
			expect(getComputedStyle(card).visibility).toBe('visible');
			r.unmount();
		} finally {
			window.scrollBy = orig;
			window.matchMedia = origMM;
			spacer.remove();
		}
	});
	it('(e) 지도 아래 끝이 창 아래 16px 안쪽이면 스크롤하지 않고, 실제 스크롤 양은 그 차이만큼(scroll-padding과 무관)', async () => {
		const spacer = document.createElement('div');
		document.body.prepend(spacer);
		document.body.style.paddingBottom = '1000px'; // 페이지 아래에도 스크롤할 여유
		try {
			// 지도 위 끝(스크롤 0, 여백 0) → 아래 끝 = 창 높이 − 17이 되게 위 여백을 둔다 → 올리지 않음
			const H = 400;
			window.scrollTo(0, 0);
			spacer.style.height = '0px';
			const a = await mountSized(380, H);
			const top0 = a.bx.getBoundingClientRect().top + window.scrollY;
			a.r.unmount();
			const fit = window.innerHeight - 17 - H - top0;
			expect(fit).toBeGreaterThan(0);
			spacer.style.height = `${fit}px`;
			window.scrollTo(0, 0);
			const b = await mountSized(380, H);
			expect(b.card.classList.contains('dock')).toBe(true);
			await new Promise((res) => setTimeout(res, 200));
			expect(window.scrollY).toBe(0);
			b.r.unmount();
			// 40px 넘치면 실제로 40px만 올린다(이전 scrollIntoView는 전역 scroll-padding 때문에 119–171px)
			spacer.style.height = `${fit + 1 + 40}px`; // 아래 끝 = 창 높이 − 16 + 40
			document.documentElement.style.scrollPaddingBottom = '84px';
			window.scrollTo(0, 0);
			const c = await mountSized(380, H);
			await new Promise((res) => setTimeout(res, 1000));
			expect(window.scrollY).toBe(40);
			expect(Math.round(c.bx.getBoundingClientRect().bottom)).toBe(window.innerHeight - 16);
			c.r.unmount();
		} finally {
			document.documentElement.style.scrollPaddingBottom = '';
			spacer.remove();
			document.body.style.paddingBottom = '';
			window.scrollTo(0, 0);
		}
	});
	it('(e) scrollend가 안 와도 시간 한도 뒤 한 번 다시 계산 · 지도 아래 끝이 창 안이면 스크롤하지 않음', async () => {
		const calls: unknown[] = [];
		const orig = window.scrollBy;
		window.scrollBy = ((o?: ScrollToOptions) => void calls.push(o)) as typeof window.scrollBy;
		const spacer = document.createElement('div');
		spacer.style.height = '700px';
		document.body.prepend(spacer);
		try {
			const sdk = fakeSdk();
			const { r } = await mountSized(380, 600, sdk);
			expect(calls).toHaveLength(1);
			const n = sdk.calls.panArgs.length;
			await new Promise((res) => setTimeout(res, 1000));
			expect(sdk.calls.panArgs.length).toBe(n + 1);
			r.unmount();
			spacer.remove();
			calls.length = 0;
			const b2 = await mountSized(380, 400);
			expect(calls).toHaveLength(0);
			b2.r.unmount();
		} finally {
			window.scrollBy = orig;
			spacer.remove();
		}
	});
	it('F3-3: 넓은 지도에서는 도킹하지 않는다(핀 카드 그대로 — 제목 행에 점수·title 없음, 본문에 점수·칩·중앙값)', async () => {
		const { r, card } = await mountSized(960, 640);
		expect(card.classList.contains('dock')).toBe(false);
		expect(card.style.left).not.toBe('');
		expect(card.querySelector('.hd h3')!.hasAttribute('title')).toBe(false);
		expect(card.querySelector('[data-testid="dock-score"], .dsub')).toBeNull();
		expect(card.querySelector('.bd .sc')).not.toBeNull();
		expect(card.querySelector('.bd .gb')).not.toBeNull();
		expect(card.querySelector('.bd .kv')).not.toBeNull();
		r.unmount();
	});
});

describe('ComplexMap 실패·재시도', () => {
	it('첫 타일이 시간 안에 안 오면 timeout 폴백(빈 지도 대신) + 다시 시도하기', async () => {
		const sdk = fakeSdk();
		const loader = fakeLoader(() => Promise.resolve(sdk.ns));
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader,
			observe: false,
			tileTimeoutMs: 10
		});
		await new Promise((res) => setTimeout(res, 40));
		flushSync();
		expect(root().dataset.state).toBe('timeout');
		const fb = root().querySelector('[data-testid="map-fallback"]')!;
		expect(fb.getAttribute('data-reason')).toBe('timeout');
		expect(fb.textContent).toContain('8초 안에 열리지 않았어요');
		expect(sdk.calls.destroy).toBe(1);
		[...fb.querySelectorAll('button')]
			.find((b) => b.textContent?.includes('다시 시도하기'))!
			.click();
		await tick();
		expect(loader.loads).toBe(2);
		sdk.fire(sdk.map(), 'tilesloaded');
		flushSync();
		expect(root().dataset.state).toBe('ready');
		r.unmount();
	});

	it('인증 실패: 지도를 만든 뒤에 와도 폴백(role=alert, 지도 정리), 다시 시도하기는 페이지를 다시 불러오고 관리자·설정 문구가 없다', async () => {
		const reloadPage = vi.fn();
		const onstatus = vi.fn();
		const { r, sdk, loader } = await mount({ reloadPage, onstatus });
		loader.auth();
		flushSync();
		expect(root().dataset.state).toBe('auth-failed');
		expect(onstatus).toHaveBeenLastCalledWith('auth-failed');
		expect(root().dataset.markers).toBe('0');
		expect(root().querySelector('.rm-pin')).toBeNull();
		expect(sdk.calls.destroy).toBeGreaterThan(0);
		const fb = root().querySelector('[data-testid="map-fallback"]')!;
		expect(fb.getAttribute('role')).toBe('alert');
		expect(fb.querySelector('.t')?.textContent).toBe('지도를 불러오지 못했어요');
		expect(fb.textContent).toContain(
			'지도를 쓸 수 있는 상태가 아닌 것 같아요. 잠시 뒤 다시 시도해 주세요.'
		);
		expect(fb.textContent).toContain('‘네이버 지도에서 보기’ 링크로 위치를 볼 수 있어요');
		expect(fb.querySelector('details')).toBeNull(); // 허용 URL·관리자를 가리키는 설명 없음
		expect(fb.textContent).not.toMatch(/관리자|허용 목록|등록/);
		expect(fb.textContent).not.toMatch(/ncp|PUBLIC_|KEY|navermap/i);
		[...fb.querySelectorAll('button')]
			.find((b) => b.textContent?.includes('다시 시도하기'))!
			.click();
		expect(reloadPage).toHaveBeenCalledOnce();
		expect(loader.loads).toBe(1); // 인증 실패는 SDK 재요청이 아니라 페이지를 새로 받는다
		r.unmount();
	});

	it.each([
		['timeout', '8초 안에 열리지 않았어요'],
		['load-failed', '지도를 불러오지 못했어요'],
		['offline', '인터넷에 연결되어 있지 않은 것 같아요']
	] as const)('로더 실패 %s → 폴백 문구', async (reason, text) => {
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader: fakeLoader(() => Promise.reject(new MapLoadError(reason))),
			observe: false
		});
		await tick();
		flushSync();
		expect(root().dataset.state).toBe(reason);
		expect(root().textContent).toContain(text);
		// 제목은 모두 같고(관리자·코드 문구 없음), 목록·네이버 링크 안내가 이어진다
		expect(root().querySelector('.t')?.textContent).toBe('지도를 불러오지 못했어요');
		expect(root().textContent).toContain('‘네이버 지도에서 보기’ 링크로 위치를 볼 수 있어요');
		expect(root().textContent).not.toMatch(/관리자|허용 목록|PUBLIC_|ncp/i);
		r.unmount();
	});

	it('SDK가 지도 생성 중 던지면 error 폴백(오류는 console.error, 삼키지 않음)', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const sdk = fakeSdk();
		const broken = {
			...sdk.ns,
			Map: function () {
				throw new Error('boom');
			}
		};
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader: fakeLoader(() => Promise.resolve(broken)),
			observe: false
		});
		await tick();
		flushSync();
		expect(root().dataset.state).toBe('error');
		expect(err).toHaveBeenCalled();
		err.mockRestore();
		r.unmount();
	});

	it('보일 때까지 기다린다(observe): 화면 밖이면 로더를 부르지 않는다', async () => {
		const loader = fakeLoader(() => new Promise(() => {}));
		const spacer = document.createElement('div');
		spacer.style.height = '5000px';
		document.body.prepend(spacer);
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader
		});
		await new Promise((res) => setTimeout(res, 50));
		expect(loader.loads).toBe(0);
		expect(root().dataset.state).toBe('idle');
		spacer.remove();
		await new Promise((res) => setTimeout(res, 100));
		expect(loader.loads).toBe(1);
		r.unmount();
	});
});

describe('ComplexMap 쌓임·한 마감', () => {
	it('PC 앵커 카드는 .canvas 안 높은 zIndex 마커(묶음) 위에 있다', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk();
		// 가짜 SDK 좌표식에서 화면 안(~200,200)에 오는 한 점
		const items = [
			item({
				id: 'east',
				name: '동쪽',
				lat: 37.933,
				lng: 126.567,
				tier: 'target',
				score: 80.4
			})
		];
		const { r } = await mount(
			{ items, selectedId: 'east', watchHref: (id: string) => `/w?c=${id}` },
			sdk
		);
		const host = root();
		host.style.width = '960px';
		host.style.height = '640px';
		(host.querySelector('.box') as HTMLElement).style.height = '640px';
		sdk.fire(sdk.map(), 'idle');
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		flushSync();

		const card = host.querySelector('[data-testid="complex-card"]') as HTMLElement;
		expect(card).not.toBeNull();
		// placeCard가 아직 자리를 못 정해도 쌓임 자체는 보여야 한다
		card.style.visibility = 'visible';
		if (!card.style.left) {
			card.style.left = '80px';
			card.style.top = '80px';
		}
		const btn = [...card.querySelectorAll('a')].find((a) =>
			a.textContent?.includes('점수 근거 보기')
		) as HTMLAnchorElement;
		expect(btn).toBeTruthy();
		const canvas = host.querySelector('.canvas') as HTMLElement;
		const cs = getComputedStyle(canvas);
		expect(cs.isolation === 'isolate' || cs.zIndex !== 'auto').toBe(true);
		expect(Number(getComputedStyle(card).zIndex)).toBeGreaterThan(Number(cs.zIndex) || 0);

		const cl = document.createElement('button');
		cl.className = 'rm-cl';
		cl.type = 'button';
		cl.textContent = '2';
		cl.setAttribute('aria-label', '단지 2곳 묶음');
		const br = btn.getBoundingClientRect();
		const cr = canvas.getBoundingClientRect();
		expect(br.width).toBeGreaterThan(0);
		cl.style.cssText = `position:absolute;z-index:8000;width:48px;height:48px;left:${br.left - cr.left}px;top:${br.top - cr.top}px;background:#333;color:#fff;border:0;border-radius:50%;`;
		canvas.append(cl);

		const x = br.left + br.width / 2;
		const y = br.top + br.height / 2;
		const hit = document.elementFromPoint(x, y);
		const label =
			hit instanceof HTMLElement ? `${hit.tagName}.${hit.className}`.trim() : String(hit);
		expect(hit, `hit=${label} @${x},${y}`).not.toBeNull();
		expect(card.contains(hit) || btn.contains(hit as Node), `hit=${label}`).toBe(true);
		r.unmount();
	});

	it('로더가 걸려도 타일 한도를 넘기면 timeout(스크립트+타일을 이어서 두 배로 기다리지 않는다)', async () => {
		const loader = fakeLoader(() => new Promise(() => {}));
		const t0 = Date.now();
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader,
			observe: false,
			tileTimeoutMs: 40
		});
		await new Promise((res) => setTimeout(res, 80));
		flushSync();
		expect(root().dataset.state).toBe('timeout');
		expect(Date.now() - t0).toBeLessThan(200);
		r.unmount();
	});

	it('로더가 한도의 일부를 써도 남은 시간만 타일을 기다리고, 합은 한 한도를 넘지 않는다', async () => {
		let resolveNs: (n: unknown) => void = () => {};
		const sdk = fakeSdk();
		const loader = fakeLoader(() => new Promise((res) => (resolveNs = res)));
		const t0 = Date.now();
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader,
			observe: false,
			tileTimeoutMs: 120
		});
		await new Promise((res) => setTimeout(res, 80));
		resolveNs(sdk.ns);
		// 타일 이벤트를 안 주면 시작 후 ~120ms에 timeout. 이어서 120을 더하면 200ms 뒤에야 폴백이다.
		await new Promise((res) => setTimeout(res, 80));
		flushSync();
		expect(root().dataset.state).toBe('timeout');
		expect(Date.now() - t0).toBeLessThan(250);
		r.unmount();
	});
});

describe('ComplexMap 캔버스 크기', () => {
	it('SDK가 컨테이너에 position:relative를 덮어써도, 높이 있는 부모 안에서 캔버스는 0이 아니다', async () => {
		await page.viewport(1280, 800);
		const sdk = fakeSdk({ naverContainerStyle: true });
		const loader = fakeLoader(() => Promise.resolve(sdk.ns));
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader,
			observe: false
		});
		// 부모에 확정 높이(운영의 .rm-mapbox clamp/calc·모바일 fixed top/bottom과 같음)
		r.container.style.cssText = 'width:960px;height:640px;position:relative;';
		await tick();
		sdk.fire(sdk.map(), 'tilesloaded');
		flushSync();
		await new Promise((res) => requestAnimationFrame(res));

		const canvas = r.container.querySelector('.canvas') as HTMLElement;
		const box = r.container.querySelector('.box') as HTMLElement;
		expect(canvas).not.toBeNull();
		// 실제 SDK와 같이 인라인 position이 relative로 덮였다
		expect(canvas.style.position).toBe('relative');
		const cs = getComputedStyle(canvas);
		expect(cs.zIndex).toBe('0');
		expect(cs.isolation).toBe('isolate');
		const cr = canvas.getBoundingClientRect();
		const br = box.getBoundingClientRect();
		// 증명은: SDK가 position:relative를 인라인으로 덮어도, 높이 있는 부모
		// (.rm-map → .box, 여기선 640px) 안에서 캔버스가 0으로 접히지 않는다.
		// width/height:100%가 없으면 relative로 바뀐 뒤 높이가 0이 되어 타일·핀이 안 보인다.
		expect(br.height).toBe(640);
		expect(cr.height).toBeGreaterThan(100);
		expect(cr.height).toBeCloseTo(br.height, 0);
		expect(cr.width).toBeGreaterThan(100);
		expect(cr.width).toBeCloseTo(br.width, 0);
		expect(cs.height).not.toBe('0px');
		expect(cs.height).not.toBe('auto');

		r.unmount();
	});
});

describe('ComplexMap 크기 변경', () => {
	async function ready(sdkFlags: { noAutoResize?: boolean; setSizeMutates?: boolean } = {}) {
		await page.viewport(1280, 800);
		const sdk = fakeSdk({ naverContainerStyle: true, ...sdkFlags });
		const loader = fakeLoader(() => Promise.resolve(sdk.ns));
		const r = render(ComplexMap, {
			items: ITEMS,
			keyId: KEY,
			selectedId: null,
			onselect: () => {},
			loader,
			observe: false
		});
		r.container.style.cssText = 'width:960px;height:640px;position:relative;';
		await tick();
		sdk.fire(sdk.map(), 'tilesloaded');
		flushSync();
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		return { r, sdk };
	}

	it('부모 크기가 바뀌면 autoResize로 지도를 다시 맞추고, 0 크기·해제는 호출하지 않는다', async () => {
		const { r, sdk } = await ready();
		const before = sdk.calls.autoResize;
		expect(before).toBeGreaterThanOrEqual(0);
		r.container.style.height = '400px';
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		expect(sdk.calls.autoResize).toBeGreaterThan(before);
		expect(sdk.calls.setSize).toBe(0);
		const mid = sdk.calls.autoResize;
		r.container.style.width = '0px';
		r.container.style.height = '0px';
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		expect(sdk.calls.autoResize).toBe(mid);
		r.unmount();
		r.container.style.width = '800px';
		r.container.style.height = '500px';
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		expect(sdk.calls.autoResize).toBe(mid);
	});

	it('autoResize가 없으면 컨테이너 크기로 setSize를 부른다', async () => {
		const { r, sdk } = await ready({ noAutoResize: true });
		r.container.style.height = '420px';
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
		expect(sdk.calls.autoResize).toBe(0);
		expect(sdk.calls.setSize).toBeGreaterThan(0);
		const last = sdk.map().lastSize;
		expect(last).not.toBeNull();
		expect(last!.width).toBeGreaterThan(0);
		expect(last!.height).toBeGreaterThan(0);
		r.unmount();
	});

	it('setSize가 캔버스 박스를 바꿔도 같은 픽셀이면 다시 부르지 않는다', async () => {
		const { r, sdk } = await ready({ noAutoResize: true, setSizeMutates: true });
		try {
			r.container.style.height = '420px';
			await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
			const mid = sdk.calls.setSize;
			expect(mid).toBeGreaterThan(0);
			expect(mid).toBeLessThan(8);
			await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
			await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
			await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
			expect(sdk.calls.setSize).toBe(mid);
		} finally {
			r.unmount();
			sdk.restore();
		}
	});
});

describe('ComplexMap과 당겨서 새로고침 (B1 리뷰 M-1)', () => {
	function touch(target: EventTarget, type: string, y: number, active = true) {
		const t = new Touch({ identifier: 1, target, clientX: 120, clientY: y });
		target.dispatchEvent(
			new TouchEvent(type, {
				touches: active ? [t] : [],
				changedTouches: [t],
				bubbles: true,
				cancelable: true
			})
		);
	}

	it('390px에서 지도 안(타일·핀)에서 아래로 끌어도 새로고침하지 않는다', async () => {
		await page.viewport(390, 844);
		window.scrollTo(0, 0);
		const refresh = vi.fn(async () => {});
		const detach = attachPullRefresh(refresh);
		try {
			const { r } = await mount();
			expect(root().hasAttribute('data-no-pull')).toBe(true);
			const box = root().querySelector<HTMLElement>('.box')!;
			// 실제 SDK처럼 지도 안쪽의 DOM 타일(canvas 아님)에서 시작하는 경우
			const tile = document.createElement('div');
			tile.className = 'fake-tile';
			box.appendChild(tile);
			for (const start of [tile, box, pins()[0]]) {
				expect(shouldIgnoreStart(start)).toBe(true);
				touch(start, 'touchstart', 200);
				for (let i = 1; i <= 6; i++) touch(start, 'touchmove', 200 + i * 40);
				touch(start, 'touchend', 440, false);
				await Promise.resolve();
			}
			expect(refresh).not.toHaveBeenCalled();
			r.unmount();
		} finally {
			detach();
			await page.viewport(1280, 800);
		}
	});
});

describe('지도 항목 닫기(배경 탭·바깥 Esc) · 닫기 버튼 44px', () => {
	it('지도 배경을 누르면 열린 정보 카드가 닫힌다(카드·핀·컨트롤 누름은 닫지 않음)', async () => {
		await page.viewport(900, 640);
		const sdk = fakeSdk();
		const { r, ondeselect } = await mount({ items: CROSS, selectedId: 'mid' }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		const card = root().querySelector('[data-testid="complex-card"]') as HTMLElement;
		expect(card).toBeTruthy();
		(card.querySelector('h3') as HTMLElement).click();
		(root().querySelector('.ctls .ctl') as HTMLElement).click();
		expect(ondeselect).not.toHaveBeenCalled();
		(root().querySelector('.canvas') as HTMLElement).click();
		expect(ondeselect).toHaveBeenCalledWith(false);
		r.unmount();
		await page.viewport(1280, 800);
	});

	it('포커스가 지도 밖에 있어도 Esc로 열린 카드가 닫힌다', async () => {
		await page.viewport(900, 640);
		const sdk = fakeSdk();
		const { r, ondeselect } = await mount({ items: CROSS, selectedId: 'mid' }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		(document.activeElement as HTMLElement | null)?.blur?.();
		key(document.body, 'Escape');
		expect(ondeselect).toHaveBeenCalledTimes(1);
		r.unmount();
		await page.viewport(1280, 800);
	});

	it('닫기 버튼은 44×44 이상', async () => {
		await page.viewport(900, 640);
		const sdk = fakeSdk();
		const { r } = await mount({ items: CROSS, selectedId: 'mid' }, sdk);
		sdk.map().setZoom(16);
		flushSync();
		const x = root().querySelector('[data-testid="complex-card"] .x') as HTMLElement;
		const b = x.getBoundingClientRect();
		expect(b.width).toBeGreaterThanOrEqual(44);
		expect(b.height).toBeGreaterThanOrEqual(44);
		r.unmount();
		await page.viewport(1280, 800);
	});
});
