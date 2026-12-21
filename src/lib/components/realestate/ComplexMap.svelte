<script lang="ts" module>
	import type { FallbackReason } from './MapFallback.svelte';

	export type MapStatus = 'idle' | 'loading' | 'ready' | FallbackReason;

	/** 휠 안내를 보이는 시간(ms, 시안 1.6초) */
	export const WHEEL_HINT_MS = 1600;
</script>

<script lang="ts">
	/**
	 * FE-12 ⑤ 네이버 지도(dynamic import 대상 — /realestate 동기 클로저에 넣지 않는다, PLAN §3-2·§4-5).
	 * 시안 v1.7.8(design/realestate-map-spec.md, handoff §24)을 따른다.
	 * - SDK는 이 컴포넌트가 화면 가까이 올 때(IntersectionObserver 200px)만 요청한다. 키가 없으면 페이지가
	 *   이 컴포넌트를 불러오지 않는다. 상태: idle → loading → ready | auth-failed | load-failed | timeout |
	 *   offline | error. 스크립트 요청부터 첫 타일(tilesloaded)까지 하나의 8초 마감(timeout), 인증 실패는 언제 와도 폴백.
	 * - 마커 = SVG 핀 버튼(등급 4종, 최소 44×44)과 묶음 버튼. 거리 기반 묶음(반경 40·34·28px), 고른 단지는
	 *   묶지 않는다. 마커 DOM은 createElement(NS)+textContent로만 만든다(innerHTML 없음).
	 * - 정보창은 우리 카드: PC(≥1024)는 핀에 붙는 카드(+자동 이동), 태블릿은 지도 칸 아래 카드, 모바일은 페이지의
	 *   시트(이 컴포넌트는 카드를 그리지 않는다). 네이버 InfoWindow·기본 마커·MarkerClustering 없음.
	 * - 휠은 페이지가 스크롤(scrollWheel:false), 확대는 Ctrl/⌘+휠·+/−·버튼. 키보드: 핀 영역 탭 정지 1개(roving),
	 *   방향키 = 가까운 이웃, Home/End, Enter/Space, Esc = 닫고 같은 핀으로 복귀, Shift+방향키 이동.
	 * - 검증용 상태는 data-state·data-markers 속성으로만 둔다(화면 문구에 코드·키 이름 없음).
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import MapPinOff from '@lucide/svelte/icons/map-pin-off';
	import { CLUSTER_MAX_ZOOM, clusterByDistance, worldPixel } from '$lib/maps/cluster';
	import {
		anchoredPan,
		autoPanDy,
		CARD_W,
		cardHitsCtl,
		prePan,
		compactCard,
		coversPin,
		DOCK_BODY_MIN,
		DOCK_BODY_MIN_SPARK,
		dockBodyShort,
		dockMaxH,
		dockSparkFold,
		dockPanBy,
		isDir,
		labelPlace,
		moreBelow,
		nearestInDirection,
		panDelta,
		placeCard,
		shouldDock,
		stackShouldDock,
		rectsOverlap,
		type CardPlace,
		type PinGeom
	} from '$lib/maps/geometry';
	import {
		failReason,
		LOAD_TIMEOUT_MS,
		naverLoader,
		type NaverLoader,
		type NaverMapsNs
	} from '$lib/maps/naverLoader';
	import { clusterZIndex, pinZIndex } from '$lib/maps/markerZ';
	import { createClusterEl, createPinEl, PIN_SIZE } from '$lib/maps/pinDom';
	import { isAllowedMapLink, type ComplexTier, type LocatedItem } from '$lib/maps/points';
	import NaverLink from './NaverLink.svelte';
	import ComplexInfo from './ComplexInfo.svelte';
	import ComplexList from './ComplexList.svelte';
	import MapFallback from './MapFallback.svelte';

	/** 지도 줌 범위(네이버 줌 레벨) */
	const MIN_ZOOM = 7;
	const MAX_ZOOM = 19;

	let {
		items,
		keyId,
		selectedId,
		hidden = [],
		asOfText = '',
		onselect,
		ondeselect,
		onstatus,
		onlist,
		onallon,
		onsay,
		stackIds = null,
		onstack,
		onbackstack,
		watchHref,
		spark = false,
		jeonse = false,
		loader,
		tileTimeoutMs = LOAD_TIMEOUT_MS,
		observe = true,
		reloadPage = () => location.reload()
	}: {
		items: LocatedItem[];
		keyId: string;
		selectedId: string | null;
		/** 꺼 둔 등급(범례) */
		hidden?: ComplexTier[];
		asOfText?: string;
		onselect: (id: string, o: { focus: boolean }) => void;
		ondeselect?: (restoreFocus: boolean) => void;
		onstatus?: (s: MapStatus) => void;
		/** 모바일 로딩 중 '목록 먼저 보기' */
		onlist?: () => void;
		onallon?: () => void;
		onsay?: (msg: string) => void;
		/** 최대 확대에서도 남는 묶음의 '겹친 단지 n곳' 목록(열려 있으면 그 단지 id들). 목록은 PC·태블릿에선 카드, 모바일에선 페이지 시트 */
		stackIds?: string[] | null;
		onstack?: (ids: string[] | null) => void;
		/** 정보 카드의 [겹친 단지 n곳으로] */
		onbackstack?: () => void;
		/** 카드의 '점수 근거 보기' 이동 주소 */
		watchHref?: (id: string) => string;
		/** B10: 카드 본문에 작은 시세 선(고정 높이 칸)을 붙인다. 기본 꺼짐 */
		spark?: boolean;
		/** re-deal-type P1: 전세 보기면 카드·겹친 단지 목록의 금액 라벨을 '전세가'로 */
		jeonse?: boolean;
		/** 시험용 주입. 기본은 페이지 공용 로더 */
		loader?: NaverLoader;
		tileTimeoutMs?: number;
		/** false면 보일 때를 기다리지 않고 바로 시작(시험용) */
		observe?: boolean;
		/** 인증 실패 '다시 시도하기': SDK 인증 실패는 이 페이지 안에서 풀리지 않아 페이지를 다시 불러온다 */
		reloadPage?: () => void;
	} = $props();

	let mapState = $state<MapStatus>('idle');
	let markerCount = $state(0);
	let inView = $state(0);
	let zoomLevel = $state(9);
	let hintOn = $state(false);
	let root: HTMLDivElement;
	let box: HTMLDivElement;
	let canvas: HTMLDivElement;
	let iwEl = $state<HTMLDivElement>();
	/** 좁은 지도에서 카드 대신 지도 하단 도킹 시트(F3-3). 단지를 고를 때마다 한 번 정하고, 닫거나 바꿀 때까지 유지 */
	let docked = $state(false);
	let dockMax = $state(0);
	/** 시트를 카운터·컨트롤 한도까지 올려도 본문이 120px보다 작으면 [네이버 지도에서 보기] 줄을 본문 안으로(L-1) */
	let dockLinkIn = $state(false);
	/** 낮은 지도에서 시트 본문에 시세 줄이 안 들어가면 뺀다(B13 리뷰 L-4, 한 방향 — 되풀이 없음) */
	let dockSparkOff = $state(false);
	/**
	 * 낮은 PC 지도의 앵커 카드: 보통 모양에서 점수·실거래 중앙값이 페이드 아래로 숨으면(또는 보이는 본문 < 120)
	 * 시트와 같은 F3-4 머리(제목 1줄 + 점수, 다음 줄 등급 칩 + 가격)로(디자이너 §25 보충 4 F4-2).
	 * 판정은 보통 모양에서 잰 값(fullM)으로만 — 단지를 바꾸면 새로 잰다
	 */
	let compact = $state(false);
	let fullM: { chrome: number; bodyH: number; keyBottom: number } | null = null;
	/** 놓은 카드가 핀을 가려 자동 팬을 다시 한 횟수(단지마다, L-3) */
	let coverRetry = 0;
	/** 자기 팬으로 핀이 지도 밖에 나갔을 때 그 단지로 다시 가운데 한 횟수(후속 4 리뷰 M-1) — 단지마다 1번 */
	let outRetry = 0;
	/** 마지막 자동 팬 시각 — 팬 직후에는 핀 DOM이 아직 옛 자리라(SDK가 다음 그리기에 옮김) 다시 재면 두 번 민다 */
	let lastPanAt = -Infinity;
	/** 시트에서는 시세 선을 한 줄로 접고(B10 L-2) 그 줄만큼 본문 최소 높이를 올린다. 낮은 지도에서는 그 줄을 뺀다(L-4) */
	const sparkOn = $derived(spark && !(docked && dockSparkOff));
	/**
	 * 줄을 뺀 뒤에도 상한은 줄 기준(158)으로 둔다(B15): 상한은 max-height라 시트는 내용만큼 줄어든다. 120으로 다시 재면
	 * 긴 본문에서 상한이 38px 내려가 줄을 빼고도 스크롤이 남았다(1280×560–640 대역, B14 리뷰 W4를 시험하다 찾음)
	 */
	const dockBodyMin = $derived(spark ? DOCK_BODY_MIN_SPARK : DOCK_BODY_MIN);
	/** 머리 행에 점수·둘째 줄을 올린 모양(시트 또는 F4-2 앵커 카드) */
	const headUp = $derived(docked || compact);
	/** 카드 본문 스크롤 영역(F3-1): 넘치면 tabindex=0, 아래에 더 있으면 24px 페이드 */
	let bdEl = $state<HTMLDivElement>();
	let bdMore = $state(false);
	let bdScroll = $state(false);
	function updMore() {
		if (!bdEl) return;
		bdMore = moreBelow(bdEl);
		bdScroll = bdEl.scrollHeight - bdEl.clientHeight > 1;
	}
	let cardPos = $state<CardPlace | null>(null);
	let boxH = $state(0);
	let countH = $state(0);
	/**
	 * PC 단지 카드 최대 높이(Info-1): 카운터 아래(top 12 + 높이 + 8)부터 지도 아래 여백 34까지(+2px 반올림 여유).
	 * 넘치면 제목·버튼은 그대로 두고 가운데 정보만 카드 안에서 스크롤한다. 그러면 옆 자리가 늘 지도 안에 들어간다
	 */
	const iwMax = $derived(boxH && countH ? Math.max(160, boxH - (12 + countH + 8) - 36) : 0);

	const isMobile = new MediaQuery('max-width: 639px', false);
	const isPc = new MediaQuery('min-width: 1024px', false);

	/* eslint-disable @typescript-eslint/no-explicit-any -- SDK 객체(타입 정의 미도입) */
	let ns: NaverMapsNs | null = null;
	let map: any = null;
	let listeners: any[] = [];
	/* eslint-enable @typescript-eslint/no-explicit-any */
	interface Ent {
		key: string;
		el: HTMLButtonElement;
		marker: { setMap: (m: unknown) => void };
		order: number;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- 마커 DOM 보관용(비반응: effect 안에서 갱신)
	let ents = new Map<string, Ent>();
	let stopKey: string | null = null;
	let tileTimer: ReturnType<typeof setTimeout> | undefined;
	let hintTimer: ReturnType<typeof setTimeout> | undefined;
	let sizeObs: ResizeObserver | undefined;
	let sizeRaf = 0;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	/** 지도 크기 변경 뒤 카드 자리·팬을 한 번 더 확인할 때까지(ms) */
	const RESIZE_SETTLE_MS = 200;
	let lastSizeW = 0;
	let lastSizeH = 0;
	let offAuth: (() => void) | undefined;
	let lastWheel = 0;

	let isFallback = $derived(mapState !== 'idle' && mapState !== 'loading' && mapState !== 'ready');
	let visible = $derived(items.filter((it) => !hidden.includes(it.tier)));
	let selected = $derived(items.find((it) => it.id === selectedId) ?? null);
	let cardItem = $derived(
		mapState === 'ready' && !isMobile.current && selected && !hidden.includes(selected.tier)
			? selected
			: null
	);
	let stackItems = $derived(
		stackIds
			? items.filter((it) => stackIds.includes(it.id) && !hidden.includes(it.tier))
			: ([] as LocatedItem[])
	);
	// 겹친 단지 목록 카드: 정보 카드가 없을 때, 모바일이 아닐 때만(모바일은 시트)
	let stackCard = $derived(
		mapState === 'ready' && !isMobile.current && !cardItem && stackItems.length > 1
	);
	let hasCard = $derived(!!cardItem || stackCard);
	const hasMapLink = $derived(!!cardItem && isAllowedMapLink(cardItem.naverUrl));
	const linkInBody = $derived(docked && dockLinkIn && hasMapLink);
	const nf = new Intl.NumberFormat('ko-KR');

	function setStatus(s: MapStatus) {
		mapState = s;
		onstatus?.(s);
	}

	function stopSizeWatch() {
		sizeObs?.disconnect();
		sizeObs = undefined;
		if (sizeRaf) cancelAnimationFrame(sizeRaf);
		sizeRaf = 0;
		clearTimeout(settleTimer);
	}

	/** 컨테이너 CSS 크기에 지도를 맞춘다. autoResize를 쓰고, 없으면 setSize. 0 크기와 같은 픽셀은 건너뛴다. */
	function syncMapSize() {
		if (!map || !canvas) return;
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (w <= 0 || h <= 0) return;
		if (w === lastSizeW && h === lastSizeH) return;
		try {
			if (typeof map.autoResize === 'function') map.autoResize();
			else if (typeof map.setSize === 'function' && ns) map.setSize(new ns.Size(w, h));
			lastSizeW = w;
			lastSizeH = h;
		} catch {
			/* SDK 없거나 미지원 */
		}
	}

	function startSizeWatch() {
		stopSizeWatch();
		if (typeof ResizeObserver === 'undefined' || !canvas) return;
		sizeObs = new ResizeObserver(() => {
			if (sizeRaf) cancelAnimationFrame(sizeRaf);
			sizeRaf = requestAnimationFrame(() => {
				sizeRaf = 0;
				const first = lastSizeW === 0;
				const wChanged = canvas.clientWidth !== lastSizeW;
				const hChanged = canvas.clientHeight !== lastSizeH;
				syncMapSize();
				if (!first && (wChanged || hChanged)) {
					onMapResize(wChanged);
					// SDK가 크기 변경 뒤 핀을 늦게 다시 그릴 수 있어(reduced-motion에서 카드가 옛 핀 자리에 남던 경우) 잠시 뒤 한 번 더 — 멱등
					clearTimeout(settleTimer);
					settleTimer = setTimeout(() => onMapResize(false), RESIZE_SETTLE_MS);
				}
			});
		});
		sizeObs.observe(canvas);
	}

	/** 이미 떠 있는 지도에서 선택을 바꿀 때의 부드러운 팬 시간과 진행 중 표시(centerOn) */
	const PAN_MS = 300;
	/**
	 * 팬 순번 토큰(L-2): 진행 중 이동의 순번(0 = 없음)과 시작 시각. idle은 어느 이동의 것인지 알려 주지 않으므로
	 * 지금 이동이 시작되고 PAN_MS의 80%가 지난 뒤의 idle만 '끝'으로 본다 — 새 이동이 취소한 이전 이동의 idle은 무시.
	 * idle을 못 받으면 타이머가 자기 순번일 때만 끝낸다.
	 */
	let panSeq = 0;
	let panActive = 0;
	let panStart = 0;
	let panTimer: ReturnType<typeof setTimeout> | undefined;

	function teardown() {
		stopSizeWatch();
		lastSizeW = 0;
		lastSizeH = 0;
		clearTimeout(tileTimer);
		clearTimeout(panTimer);
		panActive = 0;
		clearMarkers();
		try {
			if (ns && listeners.length) ns.Event.removeListener(listeners);
		} catch {
			/* SDK가 이미 지도를 정리함(§30 P0-3) */
		}
		listeners = [];
		try {
			map?.destroy?.();
		} catch {
			/* 이미 정리됨 */
		}
		map = null;
		cardPos = null;
	}

	function fail(reason: FallbackReason) {
		teardown();
		setStatus(reason);
	}

	function start() {
		teardown();
		setStatus('loading');
		const l = loader ?? naverLoader();
		offAuth?.();
		offAuth = l.onAuthFailure(() => fail('auth-failed'));
		// 스크립트 + 첫 타일을 하나의 마감으로 본다(명세·화면 문구 '8초 안에').
		tileTimer = setTimeout(() => {
			if (mapState === 'loading') fail('timeout');
		}, tileTimeoutMs);
		l.load(keyId).then(
			(n) => {
				if (mapState === 'loading') init(n);
			},
			(e) => {
				if (mapState === 'loading') fail(failReason(e));
			}
		);
	}

	/** 다시 시도하기: 인증 실패는 SDK가 이 페이지에서 되살아나지 않아 새로 불러오고, 그 밖에는 SDK만 다시 요청한다. */
	function retry() {
		if (mapState === 'auth-failed') reloadPage();
		else start();
	}

	/* eslint-disable @typescript-eslint/no-explicit-any */
	const latLng = (lat: number, lng: number): any => new ns!.LatLng(lat, lng);
	/* eslint-enable @typescript-eslint/no-explicit-any */

	function fitAll() {
		if (!map) return;
		const set = visible.length ? visible : items;
		if (!set.length) return;
		if (set.length === 1) {
			map.setCenter(latLng(set[0].lat, set[0].lng));
			map.setZoom(CLUSTER_MAX_ZOOM);
			return;
		}
		const lats = set.map((i) => i.lat);
		const lngs = set.map((i) => i.lng);
		map.fitBounds(
			new ns!.LatLngBounds(
				latLng(Math.min(...lats), Math.min(...lngs)),
				latLng(Math.max(...lats), Math.max(...lngs))
			),
			{ top: 70, right: 64, bottom: 60, left: 64 }
		);
	}

	function init(n: NaverMapsNs) {
		ns = n;
		try {
			map = new n.Map(canvas, {
				center: latLng(37.45, 127.0),
				zoom: 9,
				minZoom: MIN_ZOOM,
				maxZoom: MAX_ZOOM,
				// 휠은 페이지가 스크롤한다(Ctrl/⌘+휠만 확대). 키보드는 우리가 처리한다(+/−·Shift+방향키).
				scrollWheel: false,
				keyboardShortcuts: false,
				zoomControl: false,
				scaleControl: true,
				scaleControlOptions: { position: n.Position?.BOTTOM_RIGHT },
				logoControl: true,
				logoControlOptions: { position: n.Position?.BOTTOM_LEFT },
				mapDataControl: false
			});
			zoomLevel = map.getZoom();
			fitAll();
			startSizeWatch();
			listeners.push(
				n.Event.once(map, 'tilesloaded', () => {
					clearTimeout(tileTimer);
					if (mapState === 'loading') setStatus('ready');
				}),
				n.Event.addListener(map, 'zoom_changed', () => {
					zoomLevel = map.getZoom();
					// 더 이상 최대 확대가 아니면 겹친 단지 목록은 닫는다
					if (stackIds && zoomLevel < CLUSTER_MAX_ZOOM) onstack?.(null);
					render();
				}),
				// 지도가 움직이는 동안에도 선택 핀 이름표를 지도 안에(F4-1)
				n.Event.addListener(map, 'bounds_changed', () => requestAnimationFrame(fitLabel)),
				n.Event.addListener(map, 'idle', () => {
					render();
					if (!panActive) placeCardSoon();
					else if (performance.now() - panStart >= PAN_MS * 0.8) endPan(panActive);
				})
			);
			render();
		} catch (e) {
			console.error('[realestate.map] render failed', e instanceof Error ? e.message : String(e));
			fail('error');
		}
	}

	/* ── 마커 ── */
	/**
	 * §30 P0-3: 인증 실패 등으로 SDK 지도가 먼저 무효가 된 뒤 마커를 떼면 SDK 안(setMap)에서 예외가 날 수 있다
	 * (실제 SDK 390에서 `navermap_authFailure` → 정리 경로로 재현). 정리 중 예외는 삼켜 화면 오류(pageerror)로 번지지 않게 한다.
	 */
	function dropMarker(marker: { setMap: (m: unknown) => void } | null | undefined) {
		try {
			marker?.setMap(null);
		} catch {
			/* SDK가 이미 지도를 정리함 */
		}
	}

	function clearMarkers() {
		for (const e of ents.values()) dropMarker(e.marker);
		ents = new Map();
		markerCount = 0;
	}

	/** 줌별 화면 픽셀(거리 계산용). SDK 투영이 있으면 그것을, 없으면 웹 메르카토르 */
	function project(p: { lat: number; lng: number }): { x: number; y: number } {
		try {
			const o = map.getProjection?.()?.fromCoordToOffset?.(latLng(p.lat, p.lng));
			if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) return { x: o.x, y: o.y };
		} catch {
			/* 아래 대체 계산 */
		}
		return worldPixel(p.lat, p.lng, map.getZoom());
	}

	function addEnt(
		key: string,
		el: HTMLButtonElement,
		lat: number,
		lng: number,
		anchor: [number, number],
		z: number,
		order: number,
		fresh: Map<string, Ent>
	) {
		el.dataset.key = key;
		const marker = new ns!.Marker({
			position: latLng(lat, lng),
			map,
			icon: { content: el, anchor: new ns!.Point(anchor[0], anchor[1]) },
			zIndex: z,
			clickable: true
		});
		fresh.set(key, { key, el, marker, order });
	}

	function render() {
		if (!ns || !map) return;
		const activeId = box.contains(document.activeElement)
			? ((document.activeElement as HTMLElement).dataset?.id ?? null)
			: null;
		const keep = visible.some((i) => i.id === selectedId) ? selectedId : null;
		const clusters = clusterByDistance(visible, project, map.getZoom(), { keepId: keep });
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- 위와 같음
		const fresh = new Map<string, Ent>();
		const reuse = (key: string) => {
			const e = ents.get(key);
			if (e) {
				ents.delete(key);
				fresh.set(key, e);
			}
			return e;
		};
		for (const c of clusters) {
			if (c.items.length === 1) {
				const it = c.items[0];
				const sel = it.id === keep;
				const key = `p:${it.id}:${sel ? 1 : 0}`;
				if (reuse(key)) continue;
				const z = PIN_SIZE[it.tier];
				addEnt(
					key,
					createPinEl(it, sel),
					it.lat,
					it.lng,
					[z.w / 2, z.tear ? z.h : z.h / 2],
					pinZIndex(it.tier, it.score, sel, !!it.gone),
					c.order,
					fresh
				);
			} else {
				const atMax = map.getZoom() >= CLUSTER_MAX_ZOOM;
				const key = `c:${c.key}:${atMax ? 's' : 'z'}`;
				if (reuse(key)) continue;
				const el = createClusterEl(
					c.items.map((i) => i.id),
					c.items.filter((i) => i.tier === 'top').length,
					atMax
				);
				el.addEventListener('click', (ev) =>
					zoomCluster(
						c.items.map((i) => i.id),
						ev.detail === 0
					)
				);
				addEnt(key, el, c.lat, c.lng, [24, 24], clusterZIndex(c.items.length), c.order, fresh);
			}
		}
		for (const e of ents.values()) dropMarker(e.marker);
		ents = fresh;
		for (const e of ents.values()) {
			if (e.el.dataset.id && !e.el.dataset.bound) {
				e.el.dataset.bound = '1';
				const id = e.el.dataset.id;
				e.el.addEventListener('click', (ev) => onPin(id, ev));
			}
		}
		markerCount = ents.size;
		fitLabel();
		syncExpanded();
		syncStops();
		if (activeId && !box.contains(document.activeElement)) focusPin(activeId);
		try {
			const b = map.getBounds?.();
			inView = b?.hasLatLng
				? visible.filter((it) => b.hasLatLng(latLng(it.lat, it.lng))).length
				: visible.length;
		} catch {
			inView = visible.length;
		}
	}

	function ordered(): Ent[] {
		return [...ents.values()].sort((a, b) => a.order - b.order);
	}

	/** 탭 정지는 하나: 기억해 둔 핀 → 선택 핀 → 목록 첫 마커 */
	function syncStops() {
		const list = ordered();
		const sel = list.find((e) => e.el.dataset.id && e.el.dataset.id === selectedId);
		const cur = (stopKey && ents.get(stopKey)) || sel || list[0] || undefined;
		for (const e of list) e.el.tabIndex = e === cur ? 0 : -1;
		stopKey = cur?.key ?? null;
	}

	function focusEnt(e: Ent | undefined) {
		if (!e) return;
		for (const o of ents.values()) o.el.tabIndex = o === e ? 0 : -1;
		stopKey = e.key;
		e.el.focus();
	}

	export function focusPin(id: string) {
		focusEnt([...ents.values()].find((e) => e.el.dataset.id === id));
	}

	/** 묶음 버튼의 aria-expanded: 열려 있는 겹친 단지 목록의 묶음만 true */
	function syncExpanded() {
		for (const e of ents.values()) {
			if (!e.el.dataset.stack) continue;
			const first = e.el.dataset.ids?.split(',')[0] ?? '';
			e.el.setAttribute(
				'aria-expanded',
				String(stackItems.length > 1 && !!stackIds && stackIds.includes(first))
			);
		}
	}

	/** 열려 있는 겹친 단지 목록에 해당하는 마커(묶음, 하나만 남았으면 그 핀) */
	function stackEnt(ids: string[] | null = stackIds): Ent | undefined {
		if (!ids?.length) return undefined;
		const all = [...ents.values()];
		return (
			all.find((e) => e.el.dataset.ids && ids.includes(e.el.dataset.ids.split(',')[0])) ??
			all.find((e) => e.el.dataset.id && ids.includes(e.el.dataset.id))
		);
	}

	function focusCardTitle() {
		void tick().then(() =>
			requestAnimationFrame(() =>
				(box.querySelector('[data-card-title]') as HTMLElement | null)?.focus()
			)
		);
	}

	/** 겹친 단지 목록을 닫고 그 묶음으로 포커스를 돌려 준다(모바일 시트의 Esc·끌어 닫기도 쓴다) */
	export async function closeStack(restoreFocus: boolean) {
		const ids = stackIds;
		onstack?.(null);
		if (restoreFocus && ids) {
			await tick();
			focusEnt(stackEnt(ids));
		}
	}

	export function focusStack(ids: string[]) {
		focusEnt(stackEnt(ids));
	}

	function zoomCluster(ids: string[], viaKey = false) {
		if (!map) return;
		const its = items.filter((i) => ids.includes(i.id));
		if (map.getZoom() >= CLUSTER_MAX_ZOOM || !its.length) {
			// 더 확대해도 갈라지지 않는 묶음(같은 위치): '겹친 단지 n곳' 목록을 연다
			if (its.length > 1) {
				onstack?.(its.map((i) => i.id));
				if (viaKey && !isMobile.current) focusCardTitle();
			} else if (its[0]) onselect(its[0].id, { focus: false });
			return;
		}
		const lats = its.map((i) => i.lat);
		const lngs = its.map((i) => i.lng);
		map.fitBounds(
			new ns!.LatLngBounds(
				latLng(Math.min(...lats), Math.min(...lngs)),
				latLng(Math.max(...lats), Math.max(...lngs))
			),
			{ top: 48, right: 48, bottom: 48, left: 48 }
		);
		onsay?.(`지도를 확대했어요. 이 화면 안 단지 ${its.length}곳.`);
	}

	function onPin(id: string, ev: MouseEvent) {
		if (selectedId === id && isPc.current) {
			void deselect(false);
			return;
		}
		const focus = ev.detail === 0 && isPc.current;
		onselect(id, { focus });
		// 키보드로 열면 카드 제목으로 포커스(Esc로 닫으면 같은 핀으로 돌아온다)
		if (focus) focusCardTitle();
	}

	/** 겹친 단지 목록의 행 */
	function onStackRow(id: string) {
		onselect(id, { focus: true });
		focusCardTitle();
	}

	async function deselect(restore: boolean) {
		const id = selectedId;
		ondeselect?.(restore);
		if (stackIds) {
			// 겹친 목록에서 연 정보 → 목록으로 돌아간다
			if (restore) focusCardTitle();
			return;
		}
		if (restore && id) {
			await tick();
			focusPin(id);
		}
	}

	/* ── 카드 자리·자동 이동 ── */
	function pinGeom(id: string): PinGeom | null {
		const e = [...ents.values()].find((x) => x.el.dataset.id === id);
		const it = items.find((i) => i.id === id);
		if (!e || !it) return null;
		const r = e.el.getBoundingClientRect();
		const b = box.getBoundingClientRect();
		const z = PIN_SIZE[it.tier];
		const lab = e.el.querySelector<HTMLElement>('.rm-lab');
		const x = r.left + r.width / 2 - b.left;
		const y = (z.tear ? r.bottom : r.top + r.height / 2) - b.top;
		// 겹친 단지에서 고른 단지: 같은 자리에 남은 묶음 원이 핀 끝 아래로 나오면 그 아래 끝까지 비운다(후속 4 묶음 가림 스윕)
		let below = 0;
		for (const d of box.querySelectorAll<HTMLElement>('.rm-cl .d')) {
			const q = d.getBoundingClientRect();
			const qx = x + b.left;
			const qy = y + b.top;
			if (q.width && qx > q.left && qx < q.right && qy >= q.top && qy < q.bottom)
				below = Math.max(below, Math.ceil(q.bottom - qy));
		}
		return {
			x,
			y,
			tear: z.tear,
			pinH: z.tear ? z.sh : 0,
			labH: lab?.offsetHeight || undefined,
			below: below || undefined
		};
	}

	/** 겹친 단지 목록 카드가 붙는 자리: 묶음(또는 남은 핀)의 가운데 */
	function stackGeom(): PinGeom | null {
		const e = stackEnt();
		if (!e) return null;
		const r = e.el.getBoundingClientRect();
		const b = box.getBoundingClientRect();
		return {
			x: r.left + r.width / 2 - b.left,
			y: r.top + r.height / 2 - b.top,
			tear: false,
			pinH: 0
		};
	}

	/** 묶음 원 반지름(.rm-cl .d 40px의 절반) */
	const STACK_R = 20;
	/** 목록 카드 자리가 묶음 원을 덮는가 */
	const stackCovers = (p: CardPlace, h: number, g: PinGeom) =>
		p.cls !== 'dock' &&
		rectsOverlap(
			{ left: p.left, top: p.top, right: p.left + CARD_W, bottom: p.top + h },
			{ left: g.x - STACK_R, top: g.y - STACK_R, right: g.x + STACK_R, bottom: g.y + STACK_R }
		);
	const anchorGeom = () => (cardItem ? pinGeom(cardItem.id) : stackGeom());

	let countEl = $state<HTMLElement | null>(null);
	let ctlsEl = $state<HTMLElement | null>(null);
	/** PC 카드가 비켜 갈 오른쪽 위 컨트롤 자리: 컨트롤 왼쪽 끝 − 8px부터 지도 오른쪽 끝까지, 컨트롤 아래 + 8px까지(Info-1) */
	function ctlZone(b: DOMRect) {
		if (!ctlsEl?.isConnected) return undefined;
		const r = ctlsEl.getBoundingClientRect();
		if (!r.width) return undefined;
		return { w: Math.round(b.right - r.left + 8), bottom: Math.round(r.bottom - b.top + 8) };
	}
	/** PC 아래 카드가 비켜 갈 카운터 상자 폭: 카운터 오른쪽 끝 + 8px(Info-3). 카운터가 없으면 없음 */
	function counterBox(b: DOMRect) {
		if (!countEl?.isConnected) return undefined;
		const r = countEl.getBoundingClientRect();
		return r.width ? { right: Math.round(r.right - b.left + 8) } : undefined;
	}
	/** PC 카드 윗변 최소값: 왼쪽 위 '단지 n곳 표시 중' 카운터 아래(+8). 카운터가 없으면 8 */
	function cardTop(b: DOMRect) {
		if (!countEl?.isConnected) return 8;
		const r = countEl.getBoundingClientRect();
		return r.height ? Math.round(r.bottom - b.top + 8) : 8;
	}

	/** 핀 카드 자리 다시 정하기: 시트·카드 모양을 비우고 카드 높이로 도킹 여부부터 새로(선택 변경·PC↔태블릿, Nit-1) */
	function resetCard() {
		docked = false;
		dockLinkIn = false;
		dockSparkOff = false;
		foldMapH = 0;
		foldSeq++; // 앞 시트의 늦은 줄 다시 재기는 취소
		compact = false;
		fullM = null;
		coverRetry = 0;
		outRetry = 0;
		revealSeq++; // 앞 시트의 스크롤 뒤 재계산은 취소
		if (untrack(() => cardPos?.cls === 'dock')) cardPos = null;
	}
	function replaceSoon() {
		void tick().then(() =>
			requestAnimationFrame(() => {
				updMore();
				if (panActive) return; // 팬이 끝난 뒤 endPan이 한 번에 한다
				panAndPlace();
			})
		);
	}
	/**
	 * 머리 모양(F4-2)을 먼저 정하고 그 높이로 한 번만 민 뒤 놓는다(후속 3 리뷰 L-1). 머리 모양 판정은 핀 자리와 무관하다.
	 * 민 뒤에 모양을 바꾸면 핀이 새 자리에 그려지기 전(같은 프레임 근처)에 옛 자리로 다시 재 같은 양을 두 번 밀었다
	 */
	function panAndPlace() {
		if (decideCompact()) {
			keepFocus();
			cardPos = null;
			void tick().then(() =>
				requestAnimationFrame(() => {
					autoPan();
					placeCardNow();
				})
			);
			return;
		}
		autoPan();
		placeCardNow();
	}
	/**
	 * 지도 크기가 바뀌면(창 크기 등): 본문 넘침·페이드를 다시 재고(Nit-1), 카드가 핀을 가리지 않게 다시 민다(Info-1).
	 * 폭이 바뀌면 도킹 여부부터 다시 정한다. 한 번의 크기 변화에 한 번만(팬은 즉시, 그 idle은 자리만 다시 놓음 — 되풀이 없음)
	 */
	function onMapResize(wChanged: boolean) {
		updMore();
		if (!hasCard || !iwEl || panActive) return;
		// 줄어든 지도 밖으로 핀이 나가면(높이만 줄여도) 먼저 그 단지로 다시 가운데 → 카드를 다시 정한다.
		// 카드 안 포커스는 다시 보이면 돌려준다(F3-4 리뷰 L-2: 숨은 카드·포커스 잃음)
		if (cardItem && map && ns && pinOutside()) {
			keepFocus();
			map.setCenter(latLng(cardItem.lat, cardItem.lng));
			render();
			resetCard();
			replaceSoon();
			return;
		}
		if (wChanged && docked) {
			keepFocus();
			resetCard();
			replaceSoon();
			return;
		}
		placeCardNow();
		if (docked) {
			dockPan();
			void refoldSpark(); // 낮아지면 시세 줄을 빼고, 다시 커지면 넣는다(B14 리뷰 L-1·I-4)
		} else panAndPlace(); // 민 뒤 자리로(시트로 바뀌면 그 흐름이 다시 놓는다)
	}

	/**
	 * 막 우리가 민 뒤 고른 핀이 지도 밖이면(후속 4 리뷰 M-1: 시트 팬이 옛 자리로 두 번 나가 핀이 밖·카드 숨김으로 남던 것)
	 * 팬이 끝난 뒤(팬 시간 + 여유) 아직 밖일 때만 onMapResize처럼 그 단지로 다시 가운데 → 카드를 다시 정한다. 단지마다 1번
	 */
	function recoverOut() {
		const it = cardItem;
		if (!it || !map || !ns || outRetry >= 1 || performance.now() - lastPanAt > PAN_MS + 1000)
			return;
		outRetry++;
		const seq = focusSeq;
		const wait = Math.max(0, lastPanAt + PAN_MS + 50 - performance.now());
		setTimeout(() => {
			if (seq !== focusSeq || cardItem !== it || !map || !pinOutside()) return;
			map.setCenter(latLng(it.lat, it.lng));
			render();
			resetCard();
			outRetry = 1; // 다시 가운데 뒤에는 되풀이하지 않는다
			replaceSoon();
		}, wait);
	}
	/** 핀(또는 묶음)이 지도 상자 밖인가 — 카드를 놓을 수 없는 자리 */
	function pinOutside() {
		const g = anchorGeom();
		const b = box.getBoundingClientRect();
		return !g || g.x < 0 || g.x > b.width || g.y < 0 || g.y > b.height;
	}
	/** 카드를 잠시 숨기기 전에 카드 안 포커스를 기억해 두고, 다시 보이면 돌려준다(L-2) */
	let focusBack: HTMLElement | null = null;
	function keepFocus() {
		const a = document.activeElement;
		if (iwEl && a instanceof HTMLElement && iwEl.contains(a)) focusBack = a;
	}
	function restoreFocus() {
		const f = focusBack;
		if (!f) return;
		// 숨어 있던 요소의 포커스는 브라우저가 다음 렌더링 갱신(rAF 뒤)에 푼다 → 그 뒤(rAF 안 setTimeout)에 돌려준다
		void tick().then(() =>
			requestAnimationFrame(() =>
				setTimeout(() => {
					if (focusBack !== f) return;
					// 그사이 다시 숨었으면(시트·머리 모양 전환 대기) 다음 배치까지 기억해 둔다
					if (!cardPos || (cardPos.cls === 'dock') !== docked) return;
					focusBack = null;
					focusSoon(f, 4);
				})
			)
		);
	}
	/**
	 * 카드가 다시 보이면 기억한 요소로 포커스를 돌린다. 지금 포커스가 없거나(body) 그 요소 자체이거나(Chrome은 숨었던 요소를
	 * 늦게 blur한다) 카드 밖 지도 안이면 돌려주고, 카드 안 다른 곳·지도 밖(사용자가 옮김)이면 두지 않는다(리뷰 L-2).
	 * 막 숨김이 풀린 요소는 visibility 전환(전역 reduced-motion 0.01ms 포함)이 끝날 때까지 focus()가 무시되므로
	 * 프레임마다 다시 확인한다(최대 tries번)
	 */
	let focusSeq = 0;
	function focusSoon(f: HTMLElement, tries: number, seq = focusSeq) {
		if (!f.isConnected || seq !== focusSeq) return;
		const a = document.activeElement;
		const free = !a || a === document.body || a === f || (!iwEl?.contains(a) && box?.contains(a));
		if (!free) return;
		if (a !== f) f.focus({ preventScroll: true });
		if (tries > 1) requestAnimationFrame(() => setTimeout(() => focusSoon(f, tries - 1, seq)));
	}

	function placeCardNow() {
		if (!map) return;
		if (!hasCard || !iwEl) {
			cardPos = null;
			return;
		}
		const g = anchorGeom();
		const b = box.getBoundingClientRect();
		if (!g || g.x < 0 || g.x > b.width || g.y < 0 || g.y > b.height) {
			keepFocus();
			cardPos = null;
			recoverOut();
			return;
		}
		if (decideCompact()) {
			// 머리 모양이 바뀌면 카드 높이가 달라지므로 숨겼다가(포커스는 기억) 그 모양으로 다시 민 뒤 놓는다(한 번 — fullM 고정)
			// 막 민 직후면(판정 뒤 높이 변화 등 드문 경우) 핀이 새 자리에 그려진 뒤(팬 시간 + 여유) 다시 민다 — 같은 양을 두 번 밀지 않게(L-1)
			keepFocus();
			cardPos = null;
			const seq = focusSeq;
			const again = () =>
				requestAnimationFrame(() => {
					if (seq !== focusSeq) return;
					autoPan();
					placeCardNow();
				});
			const wait = lastPanAt + PAN_MS + 50 - performance.now();
			void tick().then(() => (wait > 0 ? setTimeout(again, wait) : again()));
			return;
		}
		const geom = { w: b.width, h: b.height, top: cardTop(b), ctl: ctlZone(b), cnt: counterBox(b) };
		if (isPc.current && docked) {
			dockMax = dockMaxH(
				b.height,
				Math.max(cardTop(b), ctlZone(b)?.bottom ?? 0),
				dockChrome(),
				dockBodyMin
			);
			cardPos = { cls: 'dock', left: 0, top: 0 };
		} else {
			const p: CardPlace = isPc.current
				? placeCard(g, { h: iwEl.offsetHeight }, geom)
				: { cls: 'down', left: 0, top: 0 };
			// 놓은 뒤에도 카드가 줌·전체 보기에 걸리면(판정 뒤 높이 변화 등) 시트로(§25 보충 5 (5)) — 걸친 카드는 보이지 않게
			// 겹친 단지 목록 카드는 묶음 원을 덮어도 시트로(후속 4)
			if (
				isPc.current &&
				(cardHitsCtl(p, iwEl.offsetHeight, geom) ||
					(!cardItem && stackCovers(p, iwEl.offsetHeight, g)))
			) {
				cardPos = null;
				goDock();
				return;
			}
			cardPos = p;
		}
		// 판정 뒤 카드 높이가 달라져(내용·글꼴이 늦게 그려짐) 옆 자리 카드가 핀을 가리면 자동 팬·도킹 판정을 한 번 더
		// (tip4 리뷰 L-3: reduced-motion 1280×1000에서 시트 → 다른 단지 'l' 카드가 핀을 가린 채 남던 것). 단지마다 최대 2번
		if (
			isPc.current &&
			cardItem &&
			!docked &&
			cardPos &&
			(cardPos.cls === 'l' || cardPos.cls === 'r') &&
			coverRetry < 2 &&
			coversPin(cardPos, iwEl.offsetHeight, g)
		) {
			coverRetry++;
			// 막 민 직후면 핀이 새 자리에 그려진 뒤(팬 시간 + 여유) 다시 — 옛 자리로 다시 재 두 번 밀지 않게
			const wait = lastPanAt + PAN_MS + 50 - performance.now();
			const seq = focusSeq;
			if (wait > 0) setTimeout(() => seq === focusSeq && replaceSoon(), wait);
			else replaceSoon();
		}
		requestAnimationFrame(() => {
			updMore();
			fitLabel();
		});
		restoreFocus();
	}

	/** F4-2 판정을 다시 하고 바뀌었으면 true. 보통 모양일 때만 잰다(머리 모양에선 앞서 잰 값) */
	function decideCompact(): boolean {
		let want = false;
		if (isPc.current && !docked && cardItem && iwEl && bdEl && iwMax) {
			if (!compact) {
				const w = bdEl.parentElement;
				const top = bdEl.getBoundingClientRect().top - bdEl.scrollTop;
				const keys = [...bdEl.querySelectorAll<HTMLElement>('.sc, .kv')];
				fullM = {
					chrome: w ? iwEl.offsetHeight - w.offsetHeight : 0,
					bodyH: bdEl.scrollHeight,
					keyBottom: Math.max(0, ...keys.map((k) => k.getBoundingClientRect().bottom - top))
				};
			}
			if (fullM) want = compactCard({ maxH: iwMax, ...fullM });
		}
		if (want === compact) return false;
		compact = want;
		return true;
	}

	/**
	 * 선택 핀 이름표 자리(지도가 움직일 때마다 — bounds_changed·idle·배치 뒤). 아래(기본, 지도 끝이면 가로로 안쪽·말줄임 F4-1) →
	 * 핀 위 → 왼쪽 → 오른쪽 중 처음 맞는 자리, 모두 안 되면 통째로 숨긴다(§25 보충 6 (A), labelPlace).
	 * 맞는 자리는 §25 보충 5 규칙 그대로: 카드·시트와 안 겹침, 다른 핀 몸통·묶음 원과 안 겹침, 지도·카운터·컨트롤 자리 밖 아님, 부분 라벨 없음
	 */
	function fitLabel() {
		const lab = box?.querySelector<HTMLElement>('.rm-pin.sel .rm-lab');
		const pin = lab?.parentElement;
		if (!lab || !pin) return;
		const b = box.getBoundingClientRect();
		if (!b.width) return;
		const r = pin.getBoundingClientRect();
		lab.style.maxWidth = '';
		const rel = (q: DOMRect) => ({
			left: q.left - b.left,
			top: q.top - b.top,
			right: q.right - b.left,
			bottom: q.bottom - b.top
		});
		const sh = pin.querySelector('svg.sh');
		const body = sh ? rel(sh.getBoundingClientRect()) : rel(r);
		const map = { w: b.width, h: b.height, top: cardTop(b), ctl: ctlZone(b), cnt: counterBox(b) };
		// 다른 핀(점수 숫자가 든 몸통 전체)·묶음 원 — 숫자 글자 상자만 보면 79 핀 머리·별에 얹히는 것을 놓친다(aa4324d)
		const scores = [...box.querySelectorAll<Element>('.rm-pin:not(.sel) svg.sh, .rm-cl .d')].map(
			(e) => rel(e.getBoundingClientRect())
		);
		const card = cardPos && iwEl ? rel(iwEl.getBoundingClientRect()) : null;
		const p = labelPlace(
			{
				cx: r.left + r.width / 2 - b.left,
				btnBottom: r.bottom - b.top,
				body,
				w: lab.offsetWidth,
				h: lab.offsetHeight
			},
			{ map, card, scores }
		);
		lab.classList.toggle('hid', !p);
		if (!p) return;
		lab.classList.add('pl');
		lab.dataset.side = p.side;
		lab.style.setProperty('--lab-x', `${Math.round(p.left - (r.left - b.left))}px`);
		lab.style.setProperty('--lab-y', `${Math.round(p.top - (r.top - b.top))}px`);
		if (p.maxW != null) lab.style.maxWidth = `${p.maxW}px`;
	}

	/**
	 * 선택 핀 확대(rm-sel-in 1 → 1.14, 120ms) 도중에 fitLabel이 돌면 핀 몸통 자리가 최종과 달라 이름표가 1px쯤 어긋난다
	 * (핀 위 자리가 몸통에 걸림 — 예전 플래키의 뿌리). 확대가 끝나면 최종 자리로 한 번 더 맞춘다.
	 */
	function onPinAnimEnd(e: AnimationEvent) {
		if (e.animationName === 'rm-sel-in') fitLabel();
	}

	function placeCardSoon() {
		if (!hasCard) return;
		void tick().then(() => requestAnimationFrame(placeCardNow));
	}

	function autoPan() {
		if (!hasCard || !iwEl || !map) return;
		const g = anchorGeom();
		if (!g) return;
		const b = box.getBoundingClientRect();
		const geom = { w: b.width, h: b.height, top: cardTop(b), ctl: ctlZone(b), cnt: counterBox(b) };
		if (isPc.current && cardItem) {
			// 이미 시트면 다시 밀지 않는다(닫아도 원위치하지 않음 — F3-3)
			if (docked) return;
			// 터치 영역을 지도 안으로(Info-1)·카운터·줌·전체 보기를 비킨 자리에서 판정한다(§25 보충 4 (a)·F4-1) — 시트로 가면 dockPan이 같은 규칙으로 민다
			const c = prePan(g, geom);
			const q = { ...g, x: g.x + c.x, y: g.y + c.y };
			if (!shouldDock(q, { h: iwEl.offsetHeight }, geom)) {
				const d = anchoredPan(g, { h: iwEl.offsetHeight }, geom);
				// 핀을 (d.x, d.y)만큼 옮기려면 지도 중심을 반대로 민다
				if (d.x || d.y) {
					map.panBy(new ns!.Point(-d.x || 0, -d.y || 0));
					lastPanAt = performance.now();
				}
				return;
			}
			goDock();
			return;
		}
		// 겹친 단지 목록 카드: 어느 자리도 묶음 원·줌 버튼을 비키지 못하면(좁은·낮은 지도) 단지 카드처럼 하단 시트로(후속 4)
		if (isPc.current) {
			if (docked) return;
			if (stackShouldDock(g, { h: iwEl.offsetHeight }, geom, STACK_R)) {
				goDock();
				return;
			}
		}
		const dy = autoPanDy(g, { h: iwEl.offsetHeight }, geom, isPc.current);
		// 핀을 dy만큼 내리려면 지도 중심을 반대로 민다
		if (dy) {
			map.panBy(new ns!.Point(0, -dy));
			lastPanAt = performance.now();
		}
	}

	/** 앵커 카드 → 하단 도킹 시트(F3-3). autoPan 판정과 배치 뒤 컨트롤 겹침(§25 보충 5 (5))이 함께 쓴다 */
	function goDock() {
		if (docked) return;
		keepFocus(); // 시트로 바꾸는 동안 카드가 잠깐 숨는다(pending) — 카드 안 포커스는 다시 보이면 돌려준다
		docked = true;
		compact = false; // 시트는 원래 F3-4 머리
		// 시트가 그려진 높이로: 핀을 시트 위 남은 영역의 세로 가운데로(panBy는 즉시 이동 — reduced-motion도 그대로)
		void tick().then(() =>
			requestAnimationFrame(async () => {
				placeCardNow();
				// 한도까지 올려도 본문이 120 미만이면 링크 줄을 본문으로 옮기고 그 높이로 다시(한 방향 — 되풀이 없음, L-1)
				if (
					docked &&
					!dockLinkIn &&
					hasMapLink &&
					dockBodyShort(dockMax, dockChrome(), dockBodyMin)
				) {
					dockLinkIn = true;
					await tick();
					placeCardNow();
				}
				// 그래도 본문에 시세 줄이 안 들어가면(낮은 지도, L-4) 줄을 빼고 원래 최소 높이로 다시
				await foldSparkIfShort();
				dockPan();
				revealDock();
			})
		);
	}
	const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
	/** 시세 줄을 뺀 때의 지도 높이 — 지도가 이보다 커지면 다시 넣어 본다(B14 리뷰 I-4) */
	let foldMapH = 0;
	let foldSeq = 0;
	/**
	 * 시트 본문에 시세 줄이 안 들어가면 뺀다(L-4). 상한(--dock-max)이 DOM에 반영된 뒤 잰다 — tick 뒤 한 프레임
	 * (B14 리뷰 L-1: 동작 줄이기에서 상한이 걸리기 전 높이를 재 760–830에서 접히지 않던 것)
	 */
	async function foldSparkIfShort() {
		await tick();
		await nextFrame();
		if (
			docked &&
			spark &&
			!dockSparkOff &&
			bdEl &&
			dockSparkFold(bdEl.scrollHeight - bdEl.clientHeight, bdEl.clientHeight)
		) {
			dockSparkOff = true;
			foldMapH = box.clientHeight;
			// 상한은 그대로(줄 기준)라 다시 놓을 것 없이 그려진 높이만 기다린다 — 시트는 아래에 붙어 있고 핀은 뒤의 dockPan이 민다
			await tick();
		}
	}
	/** 시트가 떠 있는 채 지도 크기가 바뀌면: 커졌으면 뺀 줄을 다시 넣어 보고, 줄어 안 들어가면 뺀다(한 번 — 되풀이 없음) */
	async function refoldSpark() {
		if (!docked || !spark) return;
		const seq = ++foldSeq;
		if (dockSparkOff) {
			if (box.clientHeight <= foldMapH) return;
			// B18(B15-L1): 다시 넣어 보는 시험은 그리지 않는다. 크기 변화 경로라 상한은 placeCardNow가 이미 걸었으므로,
			// 넣고(tick) 같은 작업 안에서 바로 잰 뒤(강제 레이아웃) 아직 안 들어가면 그리기 전에 다시 뺀다 — 한 프레임 깜빡임 없음.
			dockSparkOff = false;
			await tick();
			if (seq !== foldSeq || !docked) return;
			if (bdEl && dockSparkFold(bdEl.scrollHeight - bdEl.clientHeight, bdEl.clientHeight)) {
				dockSparkOff = true;
				foldMapH = box.clientHeight;
				await tick();
				return; // 배치는 그대로(줄 기준 상한) — 다시 밀 것 없음
			}
		}
		await foldSparkIfShort();
		if (seq === foldSeq && docked) dockPan();
	}
	/** 시트의 고정 부분 높이(머리·둘째 줄·하단·여백·테두리) = 시트 높이 − 본문 칸 높이(L-1) */
	function dockChrome() {
		const w = bdEl?.parentElement;
		return iwEl && w ? Math.max(0, iwEl.offsetHeight - w.offsetHeight) : 0;
	}
	/** 시트 높이로 핀을 시트 위 남은 영역의 세로 가운데로(F3-3) */
	function dockPan() {
		const g = anchorGeom();
		if (!docked || !g || !iwEl || !map) return;
		const b = box.getBoundingClientRect();
		// 시트 위 남은 영역의 세로 가운데 — 단 카운터·줌 컨트롤 밑으로는 넣지 않는다(F3-4 리뷰 L-1)
		const d = dockPanBy(g, iwEl.offsetHeight, {
			w: b.width,
			h: b.height,
			top: cardTop(b),
			ctl: ctlZone(b),
			cnt: counterBox(b)
		});
		if (d.x || d.y) {
			map.panBy(new ns!.Point(-d.x, -d.y));
			lastPanAt = performance.now();
		}
		placeCardNow();
	}
	let revealSeq = 0;
	/**
	 * 시트를 열 때 지도 아래 끝이 창 밖이면 페이지를 그만큼만 올려 시트 아래 [점수 근거 보기]까지 보이게 한다:
	 * delta = 지도 아래 끝 − (창 높이 − 16), delta > 0일 때만 window.scrollBy(디자이너 §25 보충 3 (3) — scrollIntoView는
	 * 전역 scroll-padding 때문에 119–171px로 과했다). reduced-motion이면 'auto', 아니면 'smooth'.
	 * 스크롤이 끝나면(scrollend, 안 오면 시간 한도) auto-pan을 한 번 다시 계산한다. 시트를 열 때 한 번만 — 되풀이 없음.
	 */
	function revealDock() {
		const delta = Math.round(
			box.getBoundingClientRect().bottom - (window.innerHeight - REVEAL_MARGIN)
		);
		if (delta <= 0) return;
		const seq = ++revealSeq;
		const reduced = prefersReduced();
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			document.removeEventListener('scrollend', finish, true);
			clearTimeout(t);
			if (seq !== revealSeq) return;
			// 막 민 직후면(reduced-motion의 즉시 스크롤은 시트 팬 ~9ms 뒤 scrollend) 핀이 새 자리에 그려진 뒤(팬 시간 + 여유)
			// 다시 잰다 — 옛 핀 자리로 같은 양을 두 번 밀지 않게(후속 4 리뷰 M-1·Info-6, :856·:894와 같은 대기)
			const wait = lastPanAt + PAN_MS + 50 - performance.now();
			if (wait > 0) setTimeout(() => seq === revealSeq && dockPan(), wait);
			else dockPan();
		};
		// 창 스크롤의 scrollend는 document로 온다(캡처로 받아 앱 안 스크롤 영역도)
		document.addEventListener('scrollend', finish, true);
		const t = setTimeout(finish, reduced ? REVEAL_FALLBACK_REDUCED_MS : REVEAL_FALLBACK_MS);
		window.scrollBy({ top: delta, behavior: reduced ? 'auto' : 'smooth' });
	}

	// 고른 단지가 바뀌면(또는 카드가 열리면) 다시 그리고 카드를 놓는다
	$effect(() => {
		void hidden.length;
		void selectedId;
		if (!map || !ns) return;
		render();
	});
	$effect(() => {
		void stackIds;
		syncExpanded();
	});
	$effect(() => {
		const it = hasCard ? (cardItem?.id ?? 'stack') : null;
		// 단지가 바뀌면 카드 자리부터 다시 정한다(도킹 여부도 그 자리의 카드 높이로 새로).
		// 앞 단지의 시트 모양(.dock)이 남아 있으면 그 높이로 재게 되므로 자리를 비우고(숨김) 카드 모양으로 다시 잰다
		focusSeq++; // 앞 카드의 늦은 포커스 되돌리기도 취소
		focusBack = null; // 다른 단지로 바뀌면 앞 카드의 포커스는 돌려주지 않는다
		resetCard();
		if (!it || !iwEl) return;
		replaceSoon();
	});
	// PC↔태블릿 경계를 넘으면(창 크기) 시트(.dock)·탭 정지를 남기지 않고 그 화면의 카드로 다시(후속 3 리뷰 Nit-1)
	let lastPc: boolean | undefined;
	$effect(() => {
		const pc = isPc.current;
		if (lastPc === undefined || lastPc === pc) {
			lastPc = pc;
			return;
		}
		lastPc = pc;
		untrack(() => {
			keepFocus();
			resetCard();
			if (hasCard && iwEl) replaceSoon();
			else updMore();
		});
	});
	// 카드 상한(iwMax)이 바뀌면(지도 높이 — 크기 감시보다 늦게 올 수 있다) F4-2 머리 판정·자리를 다시
	$effect(() => {
		void iwMax;
		untrack(() => {
			if (cardItem && isPc.current && !docked && iwEl && !panActive) placeCardSoon();
		});
	});
	// 본문 칸 크기가 바뀌면(시트 상한·창 크기·내용) 넘침·페이드를 다시 잰다(Nit-1)
	$effect(() => {
		const el = bdEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => updMore());
		ro.observe(el);
		return () => ro.disconnect();
	});

	/* ── 입력 ── */
	function say(msg: string) {
		onsay?.(msg);
	}

	function zoomBy(d: number) {
		if (!map) return;
		const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, map.getZoom() + d));
		if (z === map.getZoom()) return;
		map.setZoom(z, true);
		say(`지도를 ${d > 0 ? '확대' : '축소'}했어요.`);
	}

	function onWheel(e: WheelEvent) {
		if (mapState !== 'ready') return;
		if (e.ctrlKey || e.metaKey) {
			// 브라우저 확대(트랙패드 핀치 포함)를 막고 지도만 확대
			e.preventDefault();
			const now = Date.now();
			if (now - lastWheel < 120) return;
			lastWheel = now;
			zoomBy(e.deltaY < 0 ? 1 : -1);
			return;
		}
		if (!isPc.current) return;
		hintOn = true;
		clearTimeout(hintTimer);
		hintTimer = setTimeout(() => (hintOn = false), WHEEL_HINT_MS);
	}

	/** 배경 탭: 열린 정보 카드를 닫고(겹친 목록에서 연 정보는 그 목록으로), 겹친 단지 목록이면 닫고 묶음으로 포커스 */
	function onBoxClick(e: MouseEvent) {
		if (isMobile.current) return;
		if ((e.target as HTMLElement).closest?.('.iw,.rm-cl,.rm-pin,.ctls,.count')) return;
		if (selectedId && cardItem) {
			void deselect(false);
			return;
		}
		if (!stackIds || selectedId) return;
		void closeStack(true);
	}

	/**
	 * Esc는 포커스가 지도 밖(목록 행·페이지 등)에 있어도 열린 카드·겹친 목록을 닫는다.
	 * 지도 상자 안에서 누른 Esc는 onKey가 처리하고 전파를 멈추므로 여기서 두 번 처리하지 않는다.
	 * 위에 열린 대화상자·시트(dialog·aria-modal)가 있으면 그쪽 Esc에 맡긴다.
	 */
	function onWinKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || e.defaultPrevented || mapState !== 'ready' || isMobile.current)
			return;
		if (!hasCard) return;
		const t = e.target as HTMLElement | null;
		if (t && box?.contains(t)) return;
		// 닫힌 시트도 aria-modal을 단 채 inert로 남아 있으므로 열려 있는(inert 아닌) 것만 본다
		if (document.querySelector('dialog[open], [aria-modal="true"]:not([inert])')) return;
		if (selectedId) void deselect(false);
		else if (stackIds) void closeStack(false);
	}

	function onKey(e: KeyboardEvent) {
		if (mapState !== 'ready') return;
		const k = e.key;
		if (k === 'Escape') {
			// 정보 → 겹친 단지 목록 → 묶음 순으로 한 단계씩 돌아간다
			if (selectedId) {
				e.stopPropagation();
				void deselect(true);
			} else if (stackIds && !isMobile.current) {
				e.stopPropagation();
				void closeStack(true);
			}
			return;
		}
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (k === '+' || k === '=') return zoomBy(1);
		if (k === '-' || k === '_') return zoomBy(-1);
		const t = (e.target as HTMLElement).closest?.('.rm-pin,.rm-cl') as HTMLButtonElement | null;
		if (!t) return;
		const list = [...ents.values()];
		const cur = list.find((x) => x.el === t);
		if (isDir(k)) {
			e.preventDefault();
			if (e.shiftKey) {
				const d = panDelta(k);
				map.panBy(new ns!.Point(d.x, d.y));
				return;
			}
			const boxes = list.map((x) => x.el.getBoundingClientRect());
			const i = nearestInDirection(boxes, cur ? list.indexOf(cur) : 0, k);
			if (i >= 0) focusEnt(list[i]);
			return;
		}
		if (k === 'Home' || k === 'End') {
			e.preventDefault();
			const o = ordered();
			focusEnt(k === 'Home' ? o[0] : o[o.length - 1]);
		}
	}

	/** 그 순번의 팬이 끝나면(idle, 이동이 없어 idle이 안 오면 PAN_MS+200) 카드가 핀을 가리는지 보고 놓는다 */
	function endPan(seq: number) {
		if (seq !== panActive) return; // 이미 끝났거나 더 새 이동이 있다
		panActive = 0;
		clearTimeout(panTimer);
		void tick().then(() =>
			requestAnimationFrame(() => {
				if (panActive) return; // 그 사이 새 이동이 시작됨 → 그 이동이 끝날 때 한다
				panAndPlace();
			})
		);
	}

	/**
	 * 선택 단지로 중심: 이미 떠 있는 지도는 300ms 부드러운 이동(§25 답 6) — 줌 13 미만이면 morph로 13까지 함께.
	 * reduced-motion은 점프. (막 로드된 지도의 도착은 arrive()가 점프로 처리)
	 */
	export function centerOn(id: string) {
		const it = items.find((i) => i.id === id);
		if (!map || !it) return;
		const to = latLng(it.lat, it.lng);
		const zoomUp = map.getZoom() < 13;
		if (prefersReduced()) {
			map.setCenter(to);
			if (zoomUp) map.setZoom(13);
			render();
			placeCardSoon();
			return;
		}
		const seq = ++panSeq;
		panActive = seq;
		panStart = performance.now();
		clearTimeout(panTimer);
		panTimer = setTimeout(() => endPan(seq), PAN_MS + 200);
		const opts = { duration: PAN_MS, easing: 'easeOutCubic' };
		if (zoomUp) map.morph(to, 13, opts);
		else map.panTo(to, opts);
		render();
	}

	/** (e) 시트 열 때 페이지 올림: scrollend가 안 오는 브라우저·스크롤할 곳이 없을 때의 한도 */
	const REVEAL_FALLBACK_MS = 900;
	const REVEAL_FALLBACK_REDUCED_MS = 80;
	/** (e) 지도 아래 끝을 창 아래 끝에서 띄울 여백(디자이너 §25 보충 3 (3)) */
	const REVEAL_MARGIN = 16;
	/** 도착 이동의 최소 줌(handoff §25-B: max(현재, 16)) */
	const ARRIVE_ZOOM = 16;
	const ARRIVE_RING_MS = 900;
	const prefersReduced = () =>
		typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const pinEl = (id: string) => [...ents.values()].find((e) => e.el.dataset.id === id)?.el;

	/**
	 * 카드 → 지도 도착(§25-B). 선택은 부모가 이미 selectedId로 넘긴 상태여야 한다(선택 핀은 묶음에서 빠짐).
	 * 줌 max(현재,16) → 그 단지로 중심 → 아래쪽이 시트로 가려지면(insetBottom px) 그 절반만큼 중심을 내려 핀이
	 * 보이는 영역 가운데에 오게 → 핀 아래 accent 링 1회(reduced-motion이면 생략) → PC는 핀 카드 제목으로 포커스.
	 * PC 핀 카드가 핀을 가리면 카드가 다 그려진 뒤(2프레임) autoPan으로 한 번 더 민다.
	 */
	export function arrive(id: string, o: { insetBottom?: number; focusCard?: boolean } = {}) {
		const it = items.find((i) => i.id === id);
		if (!map || !ns || !it) return false;
		panActive = 0; // 도착은 점프(막 로드된 지도)
		clearTimeout(panTimer);
		const z = Math.min(MAX_ZOOM, Math.max(map.getZoom(), ARRIVE_ZOOM));
		if (z !== map.getZoom()) map.setZoom(z, false);
		map.setCenter(latLng(it.lat, it.lng));
		const dy = Math.round((o.insetBottom ?? 0) / 2);
		if (dy > 0) map.panBy(new ns.Point(0, dy));
		render();
		placeCardSoon();
		// 카드 내용이 다 그려진 높이로 한 번 더: 핀을 가리면 밀고(autoPan) 다시 놓는다
		void tick().then(() => requestAnimationFrame(() => requestAnimationFrame(() => panAndPlace())));
		const el = pinEl(id);
		if (el && !prefersReduced()) {
			el.classList.remove('arrive');
			void el.offsetWidth; // 같은 핀에 다시 도착해도 처음부터
			el.classList.add('arrive');
			setTimeout(() => el.classList.remove('arrive'), ARRIVE_RING_MS + 100);
		}
		if (o.focusCard) focusCardTitle();
		return true;
	}

	let previewId: string | null = null;
	/** PC 목록 행 hover → 핀 1.08 미리보기(§25-C). null이면 끔 */
	export function preview(id: string | null) {
		if (previewId) pinEl(previewId)?.classList.remove('pv');
		previewId = id;
		if (id) pinEl(id)?.classList.add('pv');
	}

	/** 숨겨 둔 지도가 다시 보일 때(모바일 목록→지도) 크기를 다시 재게 한다 */
	export function refresh() {
		if (!map || !ns) return;
		syncMapSize();
		ns.Event.trigger?.(map, 'resize');
		render();
		placeCardSoon();
	}

	function fit() {
		fitAll();
		void deselect(false);
		say('전체 보기로 돌아왔어요.');
	}

	onMount(() => {
		box.addEventListener('wheel', onWheel, { passive: false });
		box.addEventListener('click', onBoxClick);
		window.addEventListener('keydown', onWinKey);
		let io: IntersectionObserver | undefined;
		if (observe && typeof IntersectionObserver !== 'undefined') {
			io = new IntersectionObserver(
				(entries) => {
					if (entries.some((e) => e.isIntersecting)) {
						io?.disconnect();
						start();
					}
				},
				{ rootMargin: '200px' }
			);
			io.observe(root);
		} else {
			start();
		}
		return () => {
			box.removeEventListener('wheel', onWheel);
			box.removeEventListener('click', onBoxClick);
			window.removeEventListener('keydown', onWinKey);
			clearTimeout(hintTimer);
			io?.disconnect();
			offAuth?.();
			teardown();
		};
	});

	let countText = $derived(
		visible.length ? `단지 ${nf.format(visible.length)}곳` : '표시할 단지 없음'
	);
	let sub = $derived(
		[visible.length ? `이 화면 안 ${nf.format(inView)}곳` : null, asOfText || null]
			.filter(Boolean)
			.join(' · ')
	);
</script>

<!-- data-no-pull: 지도 끌기(639px 이하는 touch-action:none이라 페이지가 맨 위에 머묾)를 당겨서 새로고침이 가로채지 않게 -->
<div
	class="rm-map"
	class:fb={isFallback}
	bind:this={root}
	data-no-pull
	data-testid="complex-map"
	data-state={mapState}
	data-markers={markerCount}
>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="box"
		role="group"
		aria-label="단지 위치 지도. 같은 정보가 단지 목록에 있어요"
		aria-busy={mapState === 'idle' || mapState === 'loading'}
		bind:this={box}
		bind:clientHeight={boxH}
		onkeydown={onKey}
		onanimationend={onPinAnimEnd}
	>
		<div class="canvas" bind:this={canvas}></div>
		{#if mapState === 'idle' || mapState === 'loading' || mapState === 'ready'}
			<div class="count" data-testid="map-count" bind:this={countEl} bind:offsetHeight={countH}>
				<b>{countText}</b>{mapState === 'ready' ? (visible.length ? ' 표시 중' : '') : ' 준비 중'}
				{#if sub && mapState === 'ready'}<small>{sub}</small>{/if}
			</div>
			<div class="ctls" class:dim={mapState !== 'ready'} bind:this={ctlsEl}>
				<div class="zoom" role="group" aria-label="지도 확대·축소">
					<button
						type="button"
						class="ctl"
						aria-label="확대"
						disabled={mapState !== 'ready' || zoomLevel >= MAX_ZOOM}
						onclick={() => zoomBy(1)}><Plus size={20} aria-hidden="true" /></button
					>
					<button
						type="button"
						class="ctl"
						aria-label="축소"
						disabled={mapState !== 'ready' || zoomLevel <= MIN_ZOOM}
						onclick={() => zoomBy(-1)}><Minus size={20} aria-hidden="true" /></button
					>
				</div>
				<button
					type="button"
					class="ctl fit"
					aria-label="전체 보기"
					disabled={mapState !== 'ready'}
					onclick={fit}><Maximize size={20} aria-hidden="true" /></button
				>
			</div>
		{/if}
		{#if hintOn}
			<div class="hint" data-testid="wheel-hint">
				지도를 확대·축소하려면 Ctrl 키를 누른 채 스크롤하세요
			</div>
		{/if}
		{#if cardItem}
			<div
				class="iw {cardPos?.cls ?? ''}"
				class:cmp={headUp}
				class:pending={!cardPos || (cardPos.cls === 'dock') !== docked}
				role="group"
				aria-labelledby="rm-iw-t"
				data-testid="complex-card"
				style:--iw-max={iwMax ? `${iwMax}px` : undefined}
				style:--dock-max={docked && dockMax ? `${dockMax}px` : undefined}
				bind:this={iwEl}
				style={cardPos && isPc.current && cardPos.cls !== 'dock'
					? `left:${cardPos.left}px;top:${cardPos.top}px;--ax:${cardPos.ax ?? 50}px;--ay:${cardPos.ay ?? 50}px`
					: undefined}
			>
				<div class="hd">
					<h3 id="rm-iw-t" tabindex="-1" data-card-title title={headUp ? cardItem.name : undefined}>
						{cardItem.name}
					</h3>
					{#if headUp}<ComplexInfo item={cardItem} part="score" {jeonse} />{/if}
					<button type="button" class="x" aria-label="닫기" onclick={() => deselect(true)}
						><X size={20} aria-hidden="true" /></button
					>
				</div>
				{#if headUp}<div class="dsub"><ComplexInfo item={cardItem} part="sub" {jeonse} /></div>{/if}
				<div class="bdw" class:more={bdMore}>
					<!-- 스크롤 영역은 키보드로 내릴 수 있게 넘칠 때만 탭 정지(F3-1, WCAG 2.1.1) -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						class="bd"
						role="region"
						aria-label="{cardItem.name} 단지 상세"
						tabindex={bdScroll ? 0 : undefined}
						bind:this={bdEl}
						onscroll={updMore}
					>
						<ComplexInfo
							item={cardItem}
							link={false}
							part={headUp ? 'body' : 'all'}
							spark={sparkOn}
							sparkCompact={docked}
							{jeonse}
						/>
						{#if linkInBody}<div class="lkrow"><NaverLink item={cardItem} /></div>{/if}
					</div>
				</div>
				<div class="ft">
					{#if hasMapLink && !linkInBody}
						<div class="lkrow"><NaverLink item={cardItem} /></div>
					{/if}
					{#if watchHref || (stackItems.length > 1 && onbackstack)}
						<div class="acts">
							{#if watchHref}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 주소는 page의 href()가 resolve('/(app)/realestate')에 ?tab을 붙여 만든 것 -->
								<a class="pri btn" href={watchHref(cardItem.id)}>점수 근거 보기</a>
							{/if}
							{#if stackItems.length > 1 && onbackstack}
								<button
									type="button"
									class="back btn"
									data-testid="stack-back"
									onclick={onbackstack}>겹친 단지 {stackItems.length}곳으로</button
								>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		{:else if stackCard}
			<div
				class="iw stack {cardPos?.cls ?? ''}"
				class:pending={!cardPos || (cardPos.cls === 'dock') !== docked}
				role="dialog"
				aria-labelledby="rm-iw-t"
				data-testid="stack-card"
				style:--sl-max="{Math.max(96, Math.min(248, boxH - 170))}px"
				style:--dock-max={docked && dockMax ? `${dockMax}px` : undefined}
				bind:this={iwEl}
				style={cardPos && isPc.current && cardPos.cls !== 'dock'
					? `left:${cardPos.left}px;top:${cardPos.top}px;--ax:${cardPos.ax ?? 50}px;--ay:${cardPos.ay ?? 50}px`
					: undefined}
			>
				<div class="hd">
					<h3 id="rm-iw-t" tabindex="-1" data-card-title>겹친 단지 {stackItems.length}곳</h3>
					<button type="button" class="x" aria-label="닫기" onclick={() => closeStack(true)}
						><X size={20} aria-hidden="true" /></button
					>
				</div>
				<div class="sl">
					<ComplexList
						items={stackItems}
						selectedId={null}
						onselect={onStackRow}
						hint="정보를 열려면 누르세요"
						{jeonse}
					/>
				</div>
				<p class="sd">같은 자리에 겹쳐 있어요. 한 곳을 고르면 정보를 봐요.</p>
			</div>
		{/if}
		{#if mapState === 'idle' || mapState === 'loading'}
			<div class="ov load" role="status">
				<div class="in">
					<div class="ico"><LoaderCircle class="spin" size={24} aria-hidden="true" /></div>
					<h3>지도를 불러오는 중이에요</h3>
					<p>단지 목록은 지금도 볼 수 있어요.</p>
					{#if onlist}
						<button type="button" class="only-m btn" onclick={onlist}>목록 먼저 보기</button>
					{/if}
				</div>
			</div>
		{:else if isFallback}
			<MapFallback reason={mapState as FallbackReason} onretry={retry} inline />
		{:else if mapState === 'ready' && visible.length === 0}
			<div class="ov" role="status">
				<div class="in">
					<div class="ico"><MapPinOff size={24} aria-hidden="true" /></div>
					<h3>보이는 단지가 없어요</h3>
					<p>위쪽에서 켜 둔 등급이 없어요. 하나 이상 켜면 단지가 나타나요.</p>
					{#if onallon}<button type="button" class="btn" onclick={onallon}>모든 등급 켜기</button
						>{/if}
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	/* 핀 고정색(시안 --pin-*, spec §8). 다크 모드에서도 바뀌지 않는다(1차 타일이 라이트). 새 전역 토큰 없음. */
	.rm-map {
		--pin-top: #d98a00;
		--pin-top-edge: #8f5200;
		--pin-top-ink: #1b1100;
		--pin-int: #0b6e67;
		--pin-int-edge: #095a54;
		--pin-int-ink: #ffffff;
		--pin-ref: #5d6676;
		--pin-ref-edge: #454e5c;
		--pin-ref-ink: #ffffff;
		--pin-cand: #ffffff;
		--pin-cand-edge: #3f4c99;
		--pin-cand-ink: #3f4c99;
		--pin-ink: #12161d;
		--pin-halo: #ffffff;
		position: relative;
		height: 100%;
		min-height: 0;
		overflow: hidden;
		border-radius: inherit;
		isolation: isolate;
	}
	.rm-map.fb {
		height: auto;
	}
	.box {
		position: relative;
		width: 100%;
		height: 100%;
		min-height: inherit;
		overflow: hidden;
		background: #eeebe3;
		touch-action: pan-y;
	}
	.rm-map.fb .box {
		height: auto;
		background: var(--color-surface-2);
	}
	@media (max-width: 639px) {
		.box {
			touch-action: none;
		}
	}
	.canvas {
		position: absolute;
		inset: 0;
		/* SDK가 컨테이너에 인라인 position:relative를 덮어쓰면 inset만으로는 높이가 0이 된다 */
		width: 100%;
		height: 100%;
		/* SDK 마커 zIndex(수백~수천)가 이 쌓임 맥락 안에만 있게 해서 PC 앵커 카드(.iw) 아래로 둔다 */
		z-index: 0;
		isolation: isolate;
	}
	.rm-map.fb .canvas,
	.rm-map.fb .count,
	.rm-map.fb .ctls {
		display: none;
	}

	/* ── 핀·묶음 (SDK가 마커 DOM을 옮겨 붙이므로 :global) ── */
	.rm-map :global(.rm-pin),
	.rm-map :global(.rm-cl) {
		position: relative;
		display: grid;
		place-items: center;
		background: none;
		border: 0;
		padding: 0;
		margin: 0;
		cursor: pointer;
		color: inherit;
		font: inherit;
		-webkit-tap-highlight-color: transparent;
	}
	.rm-map :global(svg.sh) {
		display: block;
		overflow: visible;
		filter: drop-shadow(0 1px 2px rgb(16 24 40 / 0.42));
	}
	.rm-map :global(.rm-pin.g-top) {
		--c: var(--pin-top);
		--e: var(--pin-top-edge);
		--i: var(--pin-top-ink);
		align-content: end;
	}
	.rm-map :global(.rm-pin.g-target) {
		--c: var(--pin-int);
		--e: var(--pin-int-edge);
		--i: var(--pin-int-ink);
		align-content: end;
	}
	.rm-map :global(.rm-pin.g-ref) {
		--c: var(--pin-ref);
		--e: var(--pin-ref-edge);
		--i: var(--pin-ref-ink);
	}
	.rm-map :global(.rm-pin.g-cand) {
		--c: var(--pin-cand);
		--e: var(--pin-cand-edge);
		--i: var(--pin-cand-ink);
	}
	/* t520u 없어진 매물: 회색·흐리게 + 대각 취소선(색만으로 구분하지 않는다). 등급 색 규칙 뒤에 두어 덮어쓴다 */
	.rm-map :global(.rm-pin.gone) {
		--c: #c9ced6;
		--e: #8d95a3;
		--i: #5b6472;
	}
	.rm-map :global(.rm-pin.gone svg.sh) {
		opacity: 0.6;
	}
	.rm-map :global(.rm-pin svg .gx) {
		stroke: #3a414d;
		stroke-width: 2.4;
		stroke-linecap: round;
		paint-order: stroke;
	}
	.rm-map :global(.rm-pin svg .gxh) {
		stroke: var(--pin-halo);
		stroke-width: 5;
		stroke-linecap: round;
	}
	.rm-map :global(.rm-pin svg .fl) {
		fill: var(--c);
		stroke: var(--pin-halo);
		stroke-width: 2.5;
		paint-order: stroke;
	}
	.rm-map :global(.rm-pin.g-cand svg .fl),
	.rm-map :global(.rm-pin.g-top svg .fl) {
		stroke: var(--e);
	}
	.rm-map :global(.rm-pin svg .nm) {
		fill: var(--i);
		font-family: inherit;
		font-variant-numeric: tabular-nums;
	}
	.rm-map :global(.rm-pin svg .sd) {
		fill: var(--pin-ink);
		stroke: var(--pin-halo);
		stroke-width: 2;
	}
	.rm-map :global(.rm-pin svg .sp) {
		fill: #ffe7a8;
		stroke: #ffe7a8;
		stroke-width: 2;
	}
	.rm-map :global(.rm-pin.sel svg.sh) {
		transform: scale(1.14);
		transform-origin: 50% 100%;
	}
	.rm-map :global(.rm-pin.g-ref.sel svg.sh),
	.rm-map :global(.rm-pin.g-cand.sel svg.sh) {
		transform-origin: 50% 50%;
	}
	.rm-map :global(.rm-pin.sel svg .fl),
	.rm-map :global(.rm-pin.sel.g-cand svg .fl),
	.rm-map :global(.rm-pin.sel.g-top svg .fl) {
		stroke: var(--pin-ink);
		stroke-width: 3;
	}
	.rm-map :global(.rm-pin:hover svg.sh) {
		transform: scale(1.06);
	}
	.rm-map :global(.rm-pin.sel:hover svg.sh) {
		transform: scale(1.14);
	}
	/* §25-C 목록 행 hover 미리보기 */
	.rm-map :global(.rm-pin.pv:not(.sel) svg.sh) {
		transform: scale(1.08);
	}
	/* §25-B 도착 링: 핀 바닥(물방울 끝·도형 가운데)에서 지름 44→72, 불투명 .35→0, 900ms 1회.
	   isolation으로 링(z -1)이 핀 버튼 안에서만 핀 모양 아래에 깔린다 */
	.rm-map :global(.rm-pin.arrive) {
		isolation: isolate;
	}
	.rm-map :global(.rm-pin.arrive::after) {
		content: '';
		position: absolute;
		left: 50%;
		top: 50%;
		width: 44px;
		height: 44px;
		margin: -22px 0 0 -22px;
		border-radius: 50%;
		background: var(--color-accent);
		opacity: 0;
		pointer-events: none;
		z-index: -1;
		animation: rm-arrive 900ms ease-out 1;
	}
	.rm-map :global(.rm-pin.g-top.arrive::after),
	.rm-map :global(.rm-pin.g-target.arrive::after) {
		top: 100%;
	}
	@keyframes -global-rm-arrive {
		from {
			transform: scale(1);
			opacity: 0.35;
		}
		to {
			transform: scale(1.6364); /* 72 / 44 */
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.rm-map :global(.rm-pin.arrive::after) {
			display: none;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.rm-map :global(svg.sh) {
			transition: transform 0.12s ease-out;
		}
		/* 선택 핀은 새로 그려지므로(선택 여부가 마커 키) 전환 대신 1 → 1.14 확대를 한 번 재생(§25 보충 7: 120ms ease-out). reduced-motion은 즉시 */
		.rm-map :global(.rm-pin.sel svg.sh) {
			animation: rm-sel-in 0.12s ease-out 1;
		}
	}
	@keyframes -global-rm-sel-in {
		from {
			transform: scale(1);
		}
		to {
			transform: scale(1.14);
		}
	}
	/* §25 보충 7·8 선택 받침: 28×10 타원(채움 --pin-ink 30%, 테두리 2px --pin-ink). 그림자·글로우 없음.
	   지도 타일은 다크 테마에서도 밝아서 라이트·다크 같은 색(보충 8 S-1, 보충 7의 다크 규칙 폐기).
	   핀 끝(버튼 아래 끝)이 타원 중심보다 1px 위 — 타원이 핀 끝 아래로 6px 나와 링으로 읽힌다(보충 8 S-2).
	   isolation으로 핀 모양 아래(z −1)에 깔린다 */
	.rm-map :global(.rm-pin.sel) {
		isolation: isolate;
	}
	.rm-map :global(.rm-pin .rm-base) {
		position: absolute;
		left: 50%;
		bottom: -6px;
		width: 28px;
		height: 10px;
		margin-left: -14px;
		box-sizing: border-box;
		border-radius: 50%;
		background: color-mix(in srgb, var(--pin-ink) 30%, transparent);
		border: 2px solid var(--pin-ink);
		box-shadow: none;
		z-index: -1;
		pointer-events: none;
	}
	.rm-map :global(.rm-pin::before),
	.rm-map :global(.rm-cl::before) {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 12px;
		pointer-events: none;
	}
	.rm-map :global(.rm-pin:focus-visible),
	.rm-map :global(.rm-cl:focus-visible) {
		outline: 0;
	}
	.rm-map :global(.rm-pin:focus-visible::before),
	.rm-map :global(.rm-cl:focus-visible::before) {
		box-shadow:
			0 0 0 2px var(--pin-halo),
			0 0 0 5px var(--pin-ink);
	}
	.rm-map :global(.rm-lab) {
		position: absolute;
		left: 50%;
		top: calc(100% + 7px);
		/* 자리를 정하기 전 기본: 버튼 아래 가운데(선택 받침 6px 아래 + 1px, geometry BASE_BELOW). 정한 뒤는 .pl(아래·핀 위·왼쪽·오른쪽, 지도 끝이면 안쪽·말줄임 — fitLabel) */
		transform: translateX(-50%);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		background: #fff;
		color: var(--pin-ink);
		border-radius: var(--radius-xs);
		padding: 2px 7px;
		font-size: var(--text-sm);
		font-weight: 700;
		box-shadow: 0 1px 4px rgb(16 24 40 / 0.3);
		pointer-events: none;
		z-index: 2;
	}
	/* 자리를 정한 뒤(fitLabel): 핀 버튼 왼쪽 위 기준 (--lab-x, --lab-y) — 아래·핀 위·왼쪽·오른쪽(§25 보충 6 (A)) */
	.rm-map :global(.rm-lab.pl) {
		left: 0;
		top: 0;
		transform: translate(var(--lab-x, 0px), var(--lab-y, 0px));
	}
	.rm-map :global(.rm-lab.hid) {
		visibility: hidden;
	}
	.rm-map :global(.rm-cl) {
		width: 48px;
		height: 48px;
		border-radius: 50%;
		--s: 40px;
	}
	.rm-map :global(.rm-cl .d) {
		width: var(--s);
		height: var(--s);
		border-radius: 50%;
		background: var(--pin-halo);
		color: var(--pin-ink);
		border: 2.5px solid var(--pin-ink);
		box-shadow: 0 1px 3px rgb(16 24 40 / 0.35);
		display: grid;
		place-items: center;
		font-weight: 800;
		font-size: 15px;
		font-variant-numeric: tabular-nums;
	}
	.rm-map :global(.rm-cl .d.big) {
		--s: 48px;
		width: 48px;
		height: 48px;
	}
	.rm-map :global(.rm-cl .star) {
		position: absolute;
		right: 2px;
		top: 2px;
	}
	.rm-map :global(.rm-cl .star circle) {
		fill: var(--pin-top);
		stroke: var(--pin-halo);
		stroke-width: 1.6;
	}
	.rm-map :global(.rm-cl .star path) {
		fill: var(--pin-top-ink);
		stroke: var(--pin-top-ink);
		stroke-width: 1.6;
	}

	/* ── 지도 위 컨트롤·카운트 ── */
	.ctls {
		position: absolute;
		right: 12px;
		top: 12px;
		/* 카드(.iw 10)·시트보다 위 — 컨트롤은 늘 눌린다(§25 보충 5 (5)) */
		z-index: 11;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.ctls.dim {
		opacity: 0.55;
	}
	.zoom {
		display: flex;
		flex-direction: column;
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		box-shadow: var(--shadow-pop);
		overflow: hidden;
	}
	.zoom .ctl + .ctl {
		border-top: 1px solid var(--color-line);
	}
	.ctl {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
		background: var(--color-surface);
		border: 0;
		color: var(--color-text);
		cursor: pointer;
		padding: 0;
	}
	.ctl:hover {
		background: var(--color-surface-2);
	}
	.ctl:disabled {
		color: var(--color-subtle);
		cursor: not-allowed;
		background: var(--color-surface-2);
	}
	.ctl:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.fit {
		border-radius: var(--radius-sm);
		box-shadow: var(--shadow-pop);
	}
	@media (min-width: 1024px) {
		.ctl {
			width: 40px;
			height: 40px;
		}
	}
	.count {
		position: absolute;
		left: 12px;
		top: 12px;
		z-index: 5;
		max-width: calc(100% - 84px);
		background: var(--color-surface);
		color: var(--color-text);
		border-radius: var(--radius-sm);
		padding: 8px 12px;
		font-size: var(--text-sm);
		font-weight: 600;
		box-shadow: var(--shadow-pop);
		line-height: 1.25rem;
	}
	.count b {
		font-variant-numeric: tabular-nums;
		font-weight: 800;
	}
	.count small {
		display: block;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		font-weight: 500;
	}
	.hint {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		z-index: 8;
		background: rgb(18 22 29 / 0.88);
		color: #fff;
		font-weight: 600;
		font-size: var(--text-base);
		padding: 12px 18px;
		border-radius: var(--radius-md);
		text-align: center;
		pointer-events: none;
		max-width: 80%;
	}

	/* ── 정보 카드(PC 앵커 · 태블릿 지도 칸 아래) ── */
	.iw {
		position: absolute;
		z-index: 10;
		width: 328px;
		background: var(--color-surface);
		border: 1px solid var(--color-card-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-pop);
		padding: 14px 16px 16px;
		color: var(--color-text);
		text-align: left;
	}
	.iw.pending {
		visibility: hidden;
	}
	.iw::after {
		content: '';
		position: absolute;
		left: var(--ax, 50%);
		width: 14px;
		height: 14px;
		background: var(--color-surface);
		transform: translateX(-50%) rotate(45deg);
		box-shadow: 2px 2px 3px rgb(16 24 40 / 0.1);
	}
	.iw.up::after {
		bottom: -7px;
	}
	.iw.down::after {
		top: -7px;
		box-shadow: -2px -2px 3px rgb(16 24 40 / 0.08);
	}
	.iw.r::after {
		left: -7px;
		top: var(--ay, 50%);
		transform: translateY(-50%) rotate(45deg);
		box-shadow: -2px 2px 3px rgb(16 24 40 / 0.1);
	}
	.iw.l::after {
		left: auto;
		right: -14px;
		top: var(--ay, 50%);
		transform: translateY(-50%) rotate(45deg);
		box-shadow: 2px -2px 3px rgb(16 24 40 / 0.1);
	}
	@media (min-width: 1024px) {
		/* 낮은 지도에서 카드가 지도 밖으로 나가지 않게(Info-1): 가운데 정보만 스크롤 */
		.iw:not(.stack) {
			max-height: var(--iw-max, none);
			box-sizing: border-box; /* 앱 전역(preflight)과 같음 — 상한이 테두리까지 포함 */
			display: flex;
			flex-direction: column;
		}
		.iw:not(.stack) > .hd,
		.iw:not(.stack) > .ft {
			flex: none;
		}
		/* 가운데만 스크롤(F3-1): 스크롤바는 숨기고, 아래에 더 있으면 24px 페이드(카드 배경 → 투명) */
		.iw:not(.stack) > .bdw {
			position: relative;
			flex: 1 1 auto;
			min-height: 0;
			display: flex;
			flex-direction: column;
		}
		.bd {
			flex: 1 1 auto;
			min-height: 0;
			overflow-y: auto;
			overscroll-behavior: contain;
			scrollbar-width: none;
		}
		.bd::-webkit-scrollbar {
			display: none;
		}
		.bdw.more::after {
			content: '';
			position: absolute;
			left: 0;
			right: 0;
			bottom: 0;
			height: 24px;
			background: linear-gradient(to top, var(--color-surface), transparent);
			pointer-events: none;
		}
		/* 좁은 지도: 지도 안 하단 도킹 시트(F3-3) — 좌우 8px, 위 모서리만 둥글게, 화살표 없음 */
		.iw.dock {
			left: 8px;
			right: 8px;
			top: auto;
			bottom: 34px; /* DOCK_GAP: 지도 하단 로고·저작권 표기를 가리지 않게(태블릿 카드와 같음) */
			width: auto;
			max-height: var(--dock-max, 55%);
			border-radius: var(--radius-md) var(--radius-md) 0 0;
		}
		.iw.dock::after {
			display: none;
		}
		/* 겹친 단지 목록 시트(후속 4): 머리·안내는 그대로, 목록만 시트 높이 안에서 스크롤 */
		.iw.stack.dock {
			box-sizing: border-box;
			display: flex;
			flex-direction: column;
		}
		.iw.stack.dock > .hd,
		.iw.stack.dock > .sd {
			flex: none;
		}
		.iw.stack.dock > .sl {
			flex: 1 1 auto;
			min-height: 0;
			max-height: none;
		}
		/* F3-4: 시트 제목 행 = 1줄 말줄임 제목 · 점수 · 닫기(맨 오른쪽), 둘째 줄 = 등급 칩 + 실거래 중앙값.
		   낮은 지도의 앵커 카드도 같은 머리(.cmp, §25 보충 4 F4-2) */
		.iw.cmp > .hd {
			align-items: center;
		}
		.iw.cmp > .hd h3 {
			flex: 1 1 auto;
			min-width: 0;
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
		}
		.iw.cmp > .hd .x {
			margin-top: 0;
		}
		.iw.cmp > .dsub {
			flex: none;
		}
	}
	.bd:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-xs);
	}
	/* 고정 하단(F3-2): [네이버 지도에서 보기 ↗] 40px 한 줄 + [점수 근거 보기] */
	.ft {
		margin-top: 6px;
	}
	.lkrow {
		display: flex;
		align-items: center;
		min-height: 40px;
		font-size: var(--text-base);
	}
	.ft > .acts:first-child {
		margin-top: 6px; /* 링크가 없을 때 예전 간격(12) 그대로 */
	}
	.hd {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
	}
	h3 {
		font-size: var(--text-lg);
		line-height: 1.5rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		margin: 4px 0 6px;
	}
	h3:focus {
		outline: 0;
	}
	h3:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-xs);
	}
	.x {
		width: 44px;
		height: 44px;
		margin: -8px -10px 0 0;
		flex: none;
		border: 0;
		background: transparent;
		border-radius: var(--radius-sm);
		display: grid;
		place-items: center;
		color: var(--color-muted);
		cursor: pointer;
	}
	.x:hover {
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.x:focus-visible {
		outline: 2px solid var(--color-focus);
	}
	@media (min-width: 640px) and (max-width: 1023px) {
		/* 태블릿 카드: 지도 칸 안 하단 시트. 낮은 지도(가로 태블릿 등)에서도 위·오른쪽이 잘리지 않게
		   지도 높이 안에서 상한을 두고, 오른쪽은 줌·전체 보기 버튼(오른쪽 12px + 44px) 자리를 비운다.
		   머리(제목·닫기)와 아래 버튼은 고정, 가운데 정보만 카드 안에서 스크롤 */
		.iw {
			left: 12px !important;
			right: 64px;
			top: auto !important;
			bottom: 34px;
			width: auto;
			max-width: calc(100% - 76px);
			max-height: calc(100% - 46px);
			box-sizing: border-box;
			display: flex;
			flex-direction: column;
			overflow: hidden;
		}
		.iw::after {
			display: none;
		}
		.iw > .hd,
		.iw > .dsub,
		.iw > .ft,
		.iw > .sd {
			flex: none;
		}
		.iw > .bdw {
			position: relative;
			flex: 1 1 auto;
			min-height: 0;
			display: flex;
			flex-direction: column;
		}
		.iw > .bdw > .bd {
			flex: 1 1 auto;
			min-height: 0;
			overflow-y: auto;
			overscroll-behavior: contain;
		}
		.iw.stack > .sl {
			flex: 1 1 auto;
			min-height: 0;
		}
		/* 머리: 제목 1줄 말줄임 · 닫기(44×44)는 늘 오른쪽 위에 */
		.iw > .hd {
			align-items: center;
		}
		.iw > .hd h3 {
			flex: 1 1 auto;
			min-width: 0;
		}
		.iw > .hd .x {
			margin-top: -6px;
		}
	}

	/* ── 상태 덮개 ── */
	.ov {
		position: absolute;
		inset: 0;
		z-index: 9;
		display: grid;
		place-items: center;
		padding: 20px;
		background: var(--color-surface-2);
		text-align: center;
	}
	.in {
		max-width: 30rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		color: var(--color-muted);
	}
	.ico {
		width: 48px;
		height: 48px;
		border-radius: 50%;
		background: var(--color-surface);
		display: grid;
		place-items: center;
		box-shadow: var(--shadow-card);
	}
	.ov h3 {
		color: var(--color-text);
		margin: 4px 0 0;
	}
	.ov p {
		font-size: var(--text-base);
		line-height: 1.5rem;
		margin: 0;
	}
	.btn {
		min-height: 44px;
		padding: 0 16px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		cursor: pointer;
		margin-top: 8px;
	}
	.sd {
		font-size: var(--text-sm);
		color: var(--color-muted);
		margin: 8px 0 0;
	}
	.sl {
		max-height: var(--sl-max, 248px);
		overflow-y: auto;
		margin: 0 -8px;
	}
	.btn.back {
		min-height: 40px;
	}
	.acts {
		display: flex;
		gap: 8px;
		margin-top: 12px;
		flex-wrap: wrap;
	}
	a.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 1 1 auto;
		text-decoration: none;
		margin-top: 0;
	}
	a.btn.pri {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-on-accent, #fff);
	}
	.only-m {
		display: none;
	}
	@media (max-width: 639px) {
		.only-m {
			display: inline-flex;
			align-items: center;
		}
	}
	.ov :global(.spin) {
		animation: rm-spin 1s linear infinite;
	}
	@keyframes rm-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ov :global(.spin) {
			animation: none;
		}
	}
</style>
