/**
 * v1.7.9 지도↔카드 연동(handoff §25-B·C): 카드 [지도에서 위치 보기]로 넘어오면(arrive) 지도가 준비된 뒤 그 단지로
 * 이동(줌 max(현재,16)·중심)·선택 핀 링·정보 열림. 지도 청크·SDK가 늦어도 요청이 사라지지 않는다.
 * 가짜 SDK(window.naver)로 실제 네이버 요청 없이 돌린다(키 값 없음).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { flushSync } from 'svelte';
import type { ComplexItem } from '$lib/maps/points';
import MapTab from './MapTab.svelte';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const mk = (id: string, name: string, o: Partial<ComplexItem> = {}): ComplexItem => ({
	id,
	rank: 1,
	name,
	region: '경기도 파주시',
	address: null,
	lat: 37.7,
	lng: 126.73,
	households: 1000,
	builtYear: 2015,
	mainType: null,
	score: 72,
	rating: 3.5,
	tier: 'target',
	medPrice: null,
	priceAsOf: null,
	naverUrl: 'https://map.naver.com/p/search/x',
	...o
});
const ITEMS = [
	mk('a', '가단지', { tier: 'top', score: 80, lat: 37.7, lng: 126.73 }),
	mk('b', '나단지', { lat: 37.5, lng: 127.05 }),
	mk('c', '다단지', { tier: 'ref', score: null, lat: 37.3, lng: 127.2 })
];

type Ls = { t: unknown; n: string; f: () => void };
interface Rec {
	centers: Array<{ lat: number; lng: number; t: number }>;
	zooms: number[];
	panBy: Array<{ x: number; y: number }>;
	/** 부드러운 이동(panTo/morph) 기록 */
	moves: Array<{ fn: 'panTo' | 'morph'; lat: number; zoom?: number; duration?: number }>;
	ready: boolean;
	map: { zoom: number } | null;
}
/** tilesMs 뒤에 첫 타일(→ ready). 그 전의 setCenter는 '도착' 이전 호출로 기록된다 */
function installFakeSdk(tilesMs = 10, startZoom = 11): Rec {
	const rec: Rec = { centers: [], zooms: [], panBy: [], moves: [], ready: false, map: null };
	const t0 = performance.now();
	const ls: Ls[] = [];
	const fire = (t: unknown, n: string) =>
		ls.filter((l) => l.t === t && l.n === n).forEach((l) => l.f());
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
	class FMap {
		zoom = 9;
		constructor(public el: HTMLElement) {
			rec.map = this;
			setTimeout(() => {
				rec.ready = true;
				fire(this, 'tilesloaded');
			}, tilesMs);
		}
		getZoom() {
			return this.zoom;
		}
		setZoom(z: number) {
			this.zoom = z;
			rec.zooms.push(z);
			fire(this, 'zoom_changed');
		}
		setCenter(c: LatLng) {
			rec.centers.push({ lat: c.lat, lng: c.lng, t: performance.now() - t0 });
		}
		fitBounds() {
			this.zoom = startZoom;
		}
		getBounds() {
			return { hasLatLng: () => true };
		}
		getProjection() {
			const k = 2 ** this.zoom;
			return { fromCoordToOffset: (c: LatLng) => ({ x: c.lng * k, y: -c.lat * k }) };
		}
		panBy(p: Point) {
			rec.panBy.push({ x: p.x, y: p.y });
		}
		panTo(c: LatLng, o?: { duration?: number }) {
			rec.moves.push({ fn: 'panTo', lat: c.lat, duration: o?.duration });
		}
		morph(c: LatLng, z: number, o?: { duration?: number }) {
			this.zoom = z;
			rec.moves.push({ fn: 'morph', lat: c.lat, zoom: z, duration: o?.duration });
			fire(this, 'zoom_changed');
		}
		destroy() {}
	}
	class FMarker {
		el: HTMLElement;
		constructor(o: { map: FMap; position: LatLng; icon: { content: HTMLElement } }) {
			this.el = o.icon.content;
			this.el.style.position = 'absolute';
			this.el.style.left = `${40 + (o.position.lng - 126.7) * 600}px`;
			this.el.style.top = `${40 + (37.8 - o.position.lat) * 600}px`;
			o.map.el.append(this.el);
		}
		setMap(m: unknown) {
			if (!m) this.el.remove();
		}
	}
	const Event = {
		once: (t: unknown, n: string, f: () => void) => (ls.push({ t, n, f }), ls[ls.length - 1]),
		addListener: (t: unknown, n: string, f: () => void) => (
			ls.push({ t, n, f }),
			ls[ls.length - 1]
		),
		removeListener: (a: Ls[]) => a.forEach((l) => ls.splice(ls.indexOf(l), 1)),
		trigger: () => {}
	};
	(window as unknown as { naver: unknown }).naver = {
		maps: { LatLng, Point, LatLngBounds, Marker: FMarker, Map: FMap, Event, Position: {} }
	};
	return rec;
}

afterEach(() => {
	delete (window as unknown as { naver?: unknown }).naver;
	vi.restoreAllMocks();
});

const pin = (id: string) =>
	document.querySelector(`.rm-pin[data-id="${id}"]`) as HTMLElement | null;
const atB = (c: { lat: number; lng: number }) => c.lat === 37.5 && c.lng === 127.05;

function mount(
	o: { arrive?: boolean; initialId?: string | null; loadMapChunk?: () => Promise<never> } = {}
) {
	const onsel = vi.fn<(id: string | null) => void>();
	const r = render(MapTab, {
		items: ITEMS,
		mapKeyId: 'placeholderKey01',
		asOfText: '',
		initialId: o.initialId ?? null,
		arrive: o.arrive ?? false,
		onsel,
		watchHref: (id: string) => `/realestate?tab=watch&sel=${id}&go=1`,
		...(o.loadMapChunk ? { loadMapChunk: o.loadMapChunk } : {})
	});
	return { r, onsel };
}

describe('카드 → 지도 도착(§25-B)', () => {
	it('SDK·첫 타일 전에 들어온 요청은 기다렸다가 준비되면 한 번: 줌 16·중심·선택 핀 링·핀 카드 제목 포커스', async () => {
		await page.viewport(1280, 900);
		const rec = installFakeSdk(350);
		const { r, onsel } = mount({ arrive: true, initialId: 'b' });
		await sleep(200);
		flushSync();
		// 아직 준비 전: 스켈레톤이 남고 그 단지로 이동하지 않았다
		expect(rec.ready).toBe(false);
		expect(rec.centers.some(atB)).toBe(false);
		expect(onsel).not.toHaveBeenCalled();
		// 지도는 청크·SDK를 받은 뒤 만들어지고 그때부터 350ms 뒤 첫 타일 — 전체 실행 부하에서도 고정 sleep에 기대지 않는다
		await vi.waitFor(
			() => {
				flushSync();
				expect(rec.ready).toBe(true);
				expect(rec.centers.some(atB)).toBe(true);
			},
			{ timeout: 3000, interval: 25 }
		);
		await sleep(50);
		flushSync();
		const hits = rec.centers.filter(atB);
		expect(hits).toHaveLength(1);
		expect(rec.map!.zoom).toBe(16);
		const p = pin('b')!;
		expect(p.classList.contains('sel')).toBe(true);
		expect(p.classList.contains('arrive')).toBe(true);
		expect(getComputedStyle(p, '::after').animationName).toBe('rm-arrive');
		const card = document.querySelector('[data-testid="complex-card"]') as HTMLElement;
		expect(card.querySelector('h3')?.textContent).toBe('나단지');
		expect(document.activeElement).toBe(card.querySelector('[data-card-title]'));
		expect(onsel).toHaveBeenLastCalledWith('b');
		await sleep(1100);
		expect(pin('b')!.classList.contains('arrive')).toBe(false); // 링은 1회
		r.unmount();
	});

	it('지도 청크(import)가 늦어도 요청이 남아 있다가 실행된다', async () => {
		await page.viewport(1280, 900);
		const rec = installFakeSdk(10);
		const { r } = mount({
			arrive: true,
			initialId: 'b',
			loadMapChunk: (() =>
				sleep(300).then(() => import('./ComplexMap.svelte'))) as unknown as () => Promise<never>
		});
		await sleep(150);
		flushSync();
		expect(document.querySelector('[data-testid="complex-map"]')?.getAttribute('data-state')).toBe(
			'init'
		);
		expect(rec.centers.some(atB)).toBe(false);
		await sleep(500);
		flushSync();
		expect(rec.centers.filter(atB)).toHaveLength(1);
		expect(pin('b')?.classList.contains('sel')).toBe(true);
		r.unmount();
	});

	it('이미 16보다 확대돼 있으면 줌은 그대로(max(현재,16))', async () => {
		await page.viewport(1280, 900);
		const rec = installFakeSdk(10, 18);
		const { r } = mount({ arrive: true, initialId: 'b' });
		await sleep(300);
		flushSync();
		expect(rec.centers.filter(atB)).toHaveLength(1);
		expect(rec.map!.zoom).toBe(18);
		r.unmount();
	});

	it('reduced-motion이면 링 없이 이동만', async () => {
		await page.viewport(1280, 900);
		const real = window.matchMedia.bind(window);
		vi.spyOn(window, 'matchMedia').mockImplementation((q: string) =>
			q.includes('prefers-reduced-motion')
				? ({ ...real(q), matches: true, media: q } as MediaQueryList)
				: real(q)
		);
		const rec = installFakeSdk(10);
		const { r } = mount({ arrive: true, initialId: 'b' });
		await sleep(300);
		flushSync();
		expect(rec.centers.filter(atB)).toHaveLength(1);
		expect(pin('b')!.classList.contains('arrive')).toBe(false);
		r.unmount();
	});

	it('모바일: 지도 모드 + 정보 시트가 열리고, 시트에 가린 만큼 중심을 내려(panBy +y) 핀이 보이는 영역 가운데', async () => {
		await page.viewport(390, 844);
		// 화면엔 닫힌 다른 시트(범례 등)가 먼저 있을 수 있다 — 가림 높이는 열린 시트로만 잰다
		const decoy = document.createElement('div');
		decoy.className = 'sheet-root';
		decoy.innerHTML = '<div class="sheet" style="height:600px"></div>';
		document.body.prepend(decoy);
		const rec = installFakeSdk(10);
		const { r } = mount({ arrive: true, initialId: 'b' });
		await sleep(500);
		flushSync();
		expect(document.querySelector('.rm')?.getAttribute('data-view')).toBe('map');
		const dlg = document.querySelector('.sheet-root .sheet.open[role="dialog"]') as HTMLElement;
		expect(dlg?.textContent).toContain('나단지');
		expect(rec.centers.filter(atB)).toHaveLength(1);
		const dy = rec.panBy.at(-1)!;
		expect(dy.x).toBe(0);
		const boxBottom = document
			.querySelector('[data-testid="map-box"]')!
			.getBoundingClientRect().bottom;
		const covered = boxBottom - (window.innerHeight - dlg.offsetHeight);
		expect(dy.y).toBeGreaterThan(0);
		expect(Math.abs(dy.y - Math.round(Math.max(0, covered) / 2))).toBeLessThanOrEqual(1);
		decoy.remove();
		r.unmount();
	});

	it('go 없이 sel만 있으면(탭 이동으로 선택 유지) 이동하지 않고 선택만 보인다', async () => {
		await page.viewport(1280, 900);
		const rec = installFakeSdk(10);
		const { r, onsel } = mount({ arrive: false, initialId: 'b' });
		await sleep(300);
		flushSync();
		expect(rec.centers.some(atB)).toBe(false);
		expect(pin('b')?.classList.contains('sel')).toBe(true);
		expect(pin('b')?.classList.contains('arrive')).toBe(false);
		expect(onsel).not.toHaveBeenCalled();
		r.unmount();
	});
});

describe('지도 쪽 선택 동기화·미리보기(§25-B·C)', () => {
	it('핀을 고르면 onsel(주소 sel)로 알리고, 목록 행 hover는 핀 1.08 미리보기', async () => {
		await page.viewport(1280, 900);
		installFakeSdk(10);
		const { r, onsel } = mount();
		await sleep(300);
		flushSync();
		pin('a')!.click();
		await sleep(30);
		flushSync();
		expect(onsel).toHaveBeenLastCalledWith('a');
		expect(document.querySelector('.rm-row[data-id="a"]')?.getAttribute('aria-pressed')).toBe(
			'true'
		);
		const row = document.querySelector('.rm-listcol .rm-row[data-id="b"]') as HTMLElement;
		row.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
		flushSync();
		expect(pin('b')!.classList.contains('pv')).toBe(true);
		const sh = pin('b')!.querySelector('svg.sh') as SVGElement;
		await sleep(200);
		expect(getComputedStyle(sh).transform).toMatch(/matrix\(1\.08/);
		row.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
		expect(pin('b')!.classList.contains('pv')).toBe(false);
		r.unmount();
	});
});

describe('이미 떠 있는 지도에서 선택 바꾸기(§25 답 6)', () => {
	const rowB = () => document.querySelector('.rm-listcol .rm-row[data-id="b"]') as HTMLElement;
	it('PC 목록 행 → 300ms 부드러운 이동(줌 13 미만이면 morph로 13, 이상이면 panTo), 점프(setCenter) 없음', async () => {
		await page.viewport(1280, 900);
		const rec = installFakeSdk(10, 11);
		const { r } = mount();
		await sleep(300);
		flushSync();
		const before = rec.centers.length;
		rowB().click();
		flushSync();
		expect(rec.moves.at(-1)).toEqual({ fn: 'morph', lat: 37.5, zoom: 13, duration: 300 });
		const rowC = document.querySelector('.rm-listcol .rm-row[data-id="a"]') as HTMLElement;
		rowC.click();
		flushSync();
		expect(rec.moves.at(-1)).toEqual({ fn: 'panTo', lat: 37.7, zoom: undefined, duration: 300 });
		expect(rec.centers.length).toBe(before);
		// 이동이 끝나면(idle 없으면 500ms 뒤) 카드가 놓인다
		await sleep(600);
		flushSync();
		expect(document.querySelector('[data-testid="complex-card"]')).not.toBeNull();
		r.unmount();
	});

	it('reduced-motion이면 목록 행 선택도 점프(setCenter), 부드러운 이동 없음', async () => {
		await page.viewport(1280, 900);
		const real = window.matchMedia.bind(window);
		vi.spyOn(window, 'matchMedia').mockImplementation((q: string) =>
			q.includes('prefers-reduced-motion')
				? ({ ...real(q), matches: true, media: q } as MediaQueryList)
				: real(q)
		);
		const rec = installFakeSdk(10, 14);
		const { r } = mount();
		await sleep(300);
		flushSync();
		rowB().click();
		flushSync();
		expect(rec.moves).toHaveLength(0);
		expect(rec.centers.at(-1)).toMatchObject({ lat: 37.5, lng: 127.05 });
		r.unmount();
	});

	it('막 로드된 지도의 도착(go)은 점프 — 부드러운 이동 없음', async () => {
		await page.viewport(1280, 900);
		const rec = installFakeSdk(10);
		const { r } = mount({ arrive: true, initialId: 'b' });
		await sleep(300);
		flushSync();
		expect(rec.moves).toHaveLength(0);
		expect(rec.centers.filter((c) => c.lat === 37.5)).toHaveLength(1);
		r.unmount();
	});
});
