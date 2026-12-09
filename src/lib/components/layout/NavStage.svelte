<script lang="ts">
	/**
	 * 본문 영역 이동 로딩. 한 번에 표시 하나만(t527): 이동 종류는 $lib/nav/navTarget의 navKind가 정한다.
	 *  - 다른 메뉴로 이동('menu')  : SHOW_DELAY_MS(180ms)가 지나면 곧바로 오버레이(NavOverlay)만. 카드를 먼저 보이지 않는다.
	 *  - 같은 메뉴 안('in-menu')   : 탭·칩·쿼리·상세·하위 경로. SHOW_DELAY_MS가 지나면 카드(NavLoading)만. 오래 걸려도 오버레이로 바뀌지 않는다.
	 *  - 그보다 빨리 끝나면 아무것도 보이지 않는다. 둘 다 같은 scrim(본문 sticky 층까지 흐리게) 위에 뜬다.
	 * 이전 화면은 지우지 않는다(visibility·높이·스크롤·포커스 그대로). scrim이 포인터를 막고, 메뉴 간 이동은 inert로 포커스·스크린리더에서도 뺀다.
	 * 같은 메뉴 안 이동은 inert를 걸지 않는다 — 검색창에 입력하다 목록이 바뀌어도 포커스가 유지돼야 해서다.
	 * 패널·오버레이는 스크롤과 상관없이 보이는 본문 영역 가운데에 고정된다(t507). 사이드바·상단바는 이 영역 밖이라 계속 눌린다.
	 * 카드·오버레이·scrim은 NavPanel 한 덩어리로 화면이 한가할 때 받는다(첫 화면 번들에서 뺌). 아직 못 받았으면 받는 동안 표시가 늦을 뿐 겹쳐 뜨지 않는다.
	 * 알려진 동작: 목적지 __data.json이 끝내 오지 않으면 타임아웃 없이 패널이 멈춘다. 다른 메뉴를 누르면 새 이동으로 바뀌어 복구된다.
	 * 새 이동이 시작되면 이미 뜬 표시는 유지한 채 단계만 다시 센다. 진행률 규칙은 $lib/nav/navProgress.ts, 문구는 navCopy.ts.
	 * 서버 load·훅은 건드리지 않는다.
	 */
	import { onMount, tick, type Component, type Snippet } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { navigating } from '$app/state';
	import { observeCodeLoad, observeDataResponse } from '$lib/nav/dataSignal';
	import { NAV_DONE_TEXT, navCopyFor } from '$lib/nav/navCopy';
	import {
		IDLE_STATE,
		createNavProgress,
		type NavProgress,
		type NavProgressState
	} from '$lib/nav/navProgress';
	import { navKind } from '$lib/nav/navTarget';

	let { children }: { children: Snippet } = $props();

	// 카드·오버레이·scrim(NavPanel)은 첫 화면 번들에서 빼고 화면이 한가할 때 받는다.
	type PanelProps = {
		kind: 'overlay' | 'card';
		name: string;
		step: string;
		percent: number;
		bars: number;
		done?: boolean;
		leaving?: boolean;
	};
	let Panel = $state.raw<Component<PanelProps> | null>(null);
	const loadPanel = () =>
		void import('./NavPanel.svelte').then(
			(m) => (Panel = m.default),
			() => {}
		);
	onMount(() => {
		const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500));
		idle(loadPanel);
	});

	let nav = $state.raw<NavProgressState>(IDLE_STATE);
	let name = $state('화면');
	let steps = $state<readonly [string, string, string]>(['', '', '']);

	const progress: NavProgress = createNavProgress({ onChange: (s) => (nav = s) });
	let stopObserve: (() => void) | null = null;
	let stopCode: (() => void) | null = null;
	let tracked: object | null = null;
	let completed = false;
	let contentEl: HTMLElement | undefined;
	/** 패널을 띄우기 전에 본문 안에서 포커스를 갖고 있던 요소(취소 때 되돌림) */
	let focusBefore: HTMLElement | null = null;

	/** 이동 중 현재 화면으로 돌아오려는 취소(현재 메뉴 클릭 등): 그 이동이 끝난 뒤 스크롤·포커스를 되돌린다 */
	let stay: { x: number; y: number; el: HTMLElement | null } | null = null;

	function cancelNav(returnToCurrent = false) {
		progress.cancel();
		const el = focusBefore;
		focusBefore = null;
		// 돌아오는 경우: 지금 포커스(방금 누른 메뉴 링크 등)를 우선, 없으면 패널 전에 본문에서 갖고 있던 요소
		const now = document.activeElement;
		const keep = now instanceof HTMLElement && now !== document.body ? now : el;
		stay = returnToCurrent ? { x: scrollX, y: scrollY, el: keep } : null;
		if (!el || returnToCurrent) return;
		void tick().then(() => {
			// 본문이 다시 보인 뒤에도 포커스가 body에 떨어져 있을 때만 돌려놓는다(스크롤은 건드리지 않는다)
			if (el.isConnected && document.activeElement === document.body)
				el.focus({ preventScroll: true });
		});
	}

	function stop() {
		stopObserve?.();
		stopCode?.();
		stopObserve = stopCode = null;
		tracked = null;
	}

	// 이동 완료 신호(성공). 취소·실패는 이 콜백이 없다.
	afterNavigate(() => {
		completed = true;
		if (!stay) return;
		// SvelteKit은 링크 이동을 끝내며 맨 위로 올리고 포커스를 body로 보낸다. 패널이 떠 있다 돌아온 경우엔 원래 자리로 되돌린다.
		const s = stay;
		stay = null;
		void tick().then(() => {
			scrollTo(s.x, s.y);
			if (s.el?.isConnected) s.el.focus({ preventScroll: true });
		});
	});

	$effect(() => {
		const to = navigating.to;
		const from = navigating.from;
		const type = navigating.type;
		if (!to) {
			// 이동이 끝났다: 성공이면 100%, 취소·실패면 흔적 없이 정리.
			if (tracked) {
				stop();
				if (completed) {
					focusBefore = null;
					progress.finish();
				} else cancelNav();
			}
			return;
		}
		if (tracked === to) return;
		const kind = navKind({ from, to, type });
		if (!kind) {
			// 현재 주소로 돌아오는 이동(현재 메뉴 클릭 등): 패널 없음. 진행 중이던 것이 있으면 정리하고 자리를 기억한다.
			if (tracked) {
				stop();
				cancelNav(true);
			}
			return;
		}
		const active = document.activeElement;
		if (active instanceof HTMLElement && active !== document.body && contentEl?.contains(active))
			focusBefore = active;
		stopObserve?.();
		stopCode?.();
		tracked = to;
		completed = false;
		stay = null;
		const copy = navCopyFor(to.route.id);
		name = copy.name;
		steps = copy.steps;
		if (!Panel) loadPanel();
		progress.begin(to.url.href, kind);
		stopObserve = observeDataResponse(to.url.pathname, () => progress.received());
		stopCode = observeCodeLoad(() => progress.codeLoaded());
	});

	$effect(() => () => {
		stopObserve?.();
		stopCode?.();
		progress.dispose();
	});
</script>

<div class="stage" class:with-ov={nav.overlay} aria-busy={nav.active && nav.visible}>
	{#if nav.visible && Panel}
		{@const View = Panel}
		<View
			kind={nav.overlay ? 'overlay' : 'card'}
			{name}
			step={nav.phase === 'done'
				? NAV_DONE_TEXT
				: nav.overlay
					? steps[Math.min(2, Math.max(0, nav.bars - 1))]
					: steps[nav.step]}
			percent={nav.percent}
			bars={nav.bars}
			done={nav.phase === 'done'}
			leaving={nav.leaving}
		/>
	{/if}
	<div class="content" inert={nav.overlay && !nav.leaving} bind:this={contentEl}>
		{@render children()}
	</div>
</div>

<style>
	.content {
		display: contents;
	}
	/* 오버레이 중에만 기준 위치를 잡는다 */
	.stage.with-ov {
		position: relative;
	}
</style>
