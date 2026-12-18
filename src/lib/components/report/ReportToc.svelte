<script lang="ts">
	import '$lib/styles/slots.css';
	/**
	 * 상세 본문 떠 있는 목차(t478 → t509 오른쪽 위). 상단바(와 떠 있는 조건 영역) 바로 아래 오른쪽에 고정된다.
	 * - 본문(article) 오른쪽 여백에 목록이 들어가면 '레일': 본문 바로 오른쪽에 펼친 목록(현재 항목 강조).
	 *   자리가 없으면(태블릿·모바일·좁은 창) 오른쪽 위 작은 버튼(진행 링·n/N) → 눌러서 아래로 펼친다.
	 * - t510 겹침 방지: [data-mw-sticky="on"]인 떠 있는 조건 영역(컨텍스트 칩 등)이 목차와 가로로 겹치면
	 *   그 아래(+12px)로 내려간다(--toc-stack, 스크롤 프레임·속성 변화마다 다시 계산, top 전환으로 부드럽게).
	 * - 항목은 서버 렌더러가 만든 H2·H3 목차(RenderedReport.toc). 2개 미만이면 그리지 않는다.
	 * - 현재 항목: 헤딩이 위쪽 기준선을 넘을 때(IntersectionObserver)와 스크롤 프레임마다(rAF로 묶음) 다시 계산한다
	 *   (기준선을 넘어 올라간 마지막 헤딩, 맨 아래면 마지막 항목).
	 * - 누르면 해당 헤딩으로 이동(헤딩 scroll-margin-top이 고정 머리 높이를 비운다), 움직임 줄이기 설정이면 바로 이동.
	 * - 너비 고정(t481): 펼친 목록은 --toc-w(256px, 레일 자리가 좁으면 216~256, 좁은 화면은 화면 폭 - 여백) 한 값.
	 *   접힌 버튼은 작게(진행 링·목차 n/N, 태블릿은 현재 항목 한 줄). 긴 항목은 한 줄 말줄임 + title(전체 문구).
	 * - 서버 렌더에는 아무것도 그리지 않는다(마운트 뒤에만) → SSR 작업 0, 화면 폭에 따른 펼침 상태가 어긋나지 않는다.
	 */
	import { onMount, tick } from 'svelte';
	import type { TocItem } from '$lib/markdown/types';

	let {
		items,
		active,
		onpick,
		contained = false,
		head = false
	}: {
		items: TocItem[];
		/** 제어 모드(t485 시트 안): 현재 항목을 바깥(스크롤 상자 주인)이 정한다 */
		active?: number;
		/** 제어 모드: 항목을 누르면 바깥이 그 상자 안에서 스크롤한다(창 스크롤·헤딩 관찰 없음) */
		onpick?: (i: number) => void;
		/** 시트·패널 안(오른쪽 아래, 고정 위치가 아니라 그 상자 기준). 늘 접힌 버튼에서 시작 */
		contained?: boolean;
		/** §30 P0-2: contained 목차를 시트 머리 안(닫기 버튼 왼쪽)에 흐름대로 둔다. 펼친 목록은 머리 아래에서 내려온다 */
		head?: boolean;
	} = $props();
	const controlled = $derived(onpick !== undefined);

	/** 레일 최소·최대 폭, 본문과의 간격, 창 오른쪽 여백 */
	const RAIL_MIN = 216;
	const RAIL_MAX = 256;
	const RAIL_GAP = 32;
	const EDGE = 16;
	const MOBILE_MQ = '(max-width: 639px)';
	const panelId = 'report-toc-panel';

	let mounted = $state(false);
	/** 레일(본문 오른쪽 펼친 목록). 아니면 오른쪽 위 접힌 버튼 */
	let wide = $state(false);
	let railLeft = $state<number | null>(null);
	let railW = $state(RAIL_MAX);
	/** 떠 있는 조건 영역의 아래 끝(px). 목차는 max(상단바, 이 값) + 12px 에 선다 */
	let stack = $state(0);
	let anchor = $state<HTMLElement>();
	let navEl = $state<HTMLElement>();
	let open = $state(false);
	let cur = $state(0);
	let list = $state<HTMLOListElement>();
	let toggle = $state<HTMLButtonElement>();
	/** 누른 항목으로 부드럽게 이동하는 동안 현재 항목이 중간 헤딩으로 깜빡이지 않게 잠근다 */
	let lockUntil = 0;
	let unlock: ReturnType<typeof setTimeout> | undefined;
	/** 헤딩 관찰 다시 걸기(마운트 뒤 채워짐). 같은 화면에서 이전·다음 리포트로 옮겨 목차가 바뀔 때 쓴다 */
	let rewatch: (() => void) | null = null;

	let show = $derived(mounted && items.length >= 2);
	$effect.pre(() => {
		if (active !== undefined) cur = active;
	});
	let current = $derived(items[Math.min(cur, items.length - 1)]);

	/**
	 * 현재 항목 기준선(px, 화면 위에서). 고정 머리(헤딩 scroll-margin-top 84/120) 아래이면서 화면 높이의 35%.
	 * 이 선을 넘어 올라간 마지막 헤딩이 지금 읽는 장이다(화면 위쪽 약 1/3 안에 들어온 장을 현재로 본다).
	 */
	function topLine(): number {
		const head = window.matchMedia(MOBILE_MQ).matches ? 132 : 96;
		return Math.max(head, Math.round(window.innerHeight * 0.35));
	}

	function headings(): HTMLElement[] {
		return items
			.map((t) => document.getElementById(t.id))
			.filter((e): e is HTMLElement => e !== null);
	}

	function recompute() {
		if (Date.now() < lockUntil) return;
		const els = headings();
		if (!els.length) return;
		const doc = document.documentElement;
		const atEnd = window.scrollY + window.innerHeight >= doc.scrollHeight - 4;
		let idx = 0;
		if (atEnd) idx = els.length - 1;
		else {
			const line = topLine();
			els.forEach((e, k) => {
				if (e.getBoundingClientRect().top <= line) idx = k;
			});
		}
		const id = els[idx].id;
		const at = items.findIndex((t) => t.id === id);
		if (at >= 0) cur = at;
	}

	/** 레일 자리(본문 오른쪽 여백) 판단 → wide·railLeft·railW. 본문(article)이 없으면 창 폭 ≥1280 기준 */
	function layout() {
		const vw = window.innerWidth;
		const host = anchor?.closest('article');
		let rail = false;
		let left: number | null = null;
		let w = RAIL_MAX;
		if (host) {
			const r = host.getBoundingClientRect();
			const room = vw - EDGE - (r.right + RAIL_GAP);
			if (r.width > 0 && room >= RAIL_MIN) {
				rail = true;
				w = Math.min(RAIL_MAX, Math.floor(room));
				left = Math.round(r.right + RAIL_GAP);
			}
		} else rail = vw >= 1280;
		railLeft = left;
		railW = w;
		if (rail !== wide) {
			wide = rail;
			open = rail;
		}
	}

	/** 목차와 가로로 겹치는 떠 있는 조건 영역(상단바 아래 칩 등)의 아래 끝(없으면 0) */
	function measureStack() {
		const vw = window.innerWidth;
		const box = navEl?.getBoundingClientRect();
		const x1 = box && box.width ? box.right : vw - EDGE;
		const x0 = box && box.width ? box.left : x1 - RAIL_MAX;
		let b = 0;
		for (const el of document.querySelectorAll<HTMLElement>('[data-mw-sticky="on"]')) {
			const r = el.getBoundingClientRect();
			if (!r.height || r.bottom <= 0 || r.top > window.innerHeight / 2) continue;
			if (r.right <= x0 || r.left >= x1) continue;
			b = Math.max(b, Math.round(r.bottom));
		}
		if (b !== stack) stack = b;
	}

	function reduceMotion(): boolean {
		return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	function go(e: MouseEvent, i: number) {
		if (onpick) {
			e.preventDefault();
			cur = i;
			onpick(i);
			if (!wide) open = false;
			return;
		}
		const el = document.getElementById(items[i].id);
		if (!el) return;
		e.preventDefault();
		cur = i;
		const smooth = !reduceMotion();
		lockUntil = smooth ? Date.now() + 900 : 0;
		// 잠금이 풀리면 한 번 다시 계산한다(이동 중에 사용자가 더 스크롤했을 수 있다)
		clearTimeout(unlock);
		if (smooth)
			unlock = setTimeout(() => {
				lockUntil = 0;
				recompute();
			}, 900);
		el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
		// 키보드·스크린리더 사용자가 이동한 곳에서 이어 읽도록 헤딩에 초점(화면은 움직이지 않음)
		if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
		el.focus({ preventScroll: true });
		if (!wide) open = false;
	}

	async function onToggle() {
		open = !open;
		if (open) {
			await tick();
			list?.querySelector<HTMLElement>('a[aria-current]')?.focus();
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && open && !wide) {
			open = false;
			void tick().then(() => toggle?.focus());
		}
	}

	// 현재 항목이 펼친 목록 안에서 보이게(창은 움직이지 않도록 목록 scrollTop만 바꾼다)
	$effect(() => {
		const i = cur;
		if (!open || !list) return;
		const li = list.children[i] as HTMLElement | undefined;
		if (!li) return;
		// li의 offsetParent는 목록이 아니라 고정 상자라 화면 좌표로 비교한다
		const box = list.getBoundingClientRect();
		const r = li.getBoundingClientRect();
		if (r.top < box.top) list.scrollTop -= box.top - r.top + 4;
		else if (r.bottom > box.bottom) list.scrollTop += r.bottom - box.bottom + 4;
	});

	// 펼치거나 접으면 가로 폭이 바뀐다 → 떠 있는 조건 영역과 겹치는지 다시 잰다(t510)
	$effect(() => {
		void open;
		if (!mounted || contained || controlled) return;
		void tick().then(measureStack);
	});

	// 목차가 바뀌면(이전·다음 리포트로 이동해 컴포넌트가 재사용될 때) 첫 항목부터 다시 관찰한다
	$effect(() => {
		void items;
		if (!controlled) cur = 0;
		rewatch?.();
	});

	onMount(() => {
		if (contained || controlled) {
			// 시트 안: 늘 접힌 버튼으로 시작, 창 스크롤·헤딩 관찰은 바깥이 한다
			wide = false;
			open = false;
			mounted = true;
			return;
		}
		layout();
		mounted = true;

		let raf = 0;
		let relayout = false;
		const schedule = () => {
			if (raf) return;
			raf = requestAnimationFrame(() => {
				raf = 0;
				if (relayout) layout();
				relayout = false;
				recompute();
				measureStack();
			});
		};
		const onResize = () => {
			relayout = true;
			schedule();
		};
		// 떠 있는 조건 영역이 나타나거나 사라질 때(그 속성만 관찰)
		const mo = new MutationObserver(schedule);
		mo.observe(document.body, {
			subtree: true,
			attributes: true,
			attributeFilter: ['data-mw-sticky']
		});
		const line = topLine();
		const io = new IntersectionObserver(schedule, {
			rootMargin: `-${line}px 0px 0px 0px`,
			threshold: [0, 1]
		});
		// 본문({@html})과 시각화가 끝난 뒤 헤딩을 찾는다
		let observed: HTMLElement[] = [];
		const watch = () => {
			observed.forEach((e) => io.unobserve(e));
			observed = headings();
			observed.forEach((e) => io.observe(e));
			recompute();
		};
		rewatch = () => requestAnimationFrame(watch);
		rewatch();
		// 크게 건너뛰는 스크롤(키보드 End·스크롤바 끌기)은 헤딩이 화면에 한 번도 걸치지 않아 IntersectionObserver가
		// 부르지 않는다. 스크롤마다 프레임당 한 번(rAF로 묶음)만 다시 계산한다(헤딩 수십 개의 위치 읽기, 쓰기 없음).
		const onScroll = () => schedule();
		window.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', onResize, { passive: true });
		// 본문 폭·위치가 바뀌면(옆 메뉴 접힘, 시각화 로드) 레일 자리를 다시 잰다
		const host = anchor?.closest('article');
		const ro = host ? new ResizeObserver(onResize) : null;
		if (host) ro?.observe(host);
		return () => {
			mo.disconnect();
			ro?.disconnect();
			window.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onResize);
			io.disconnect();
			rewatch = null;
			clearTimeout(unlock);
			if (raf) cancelAnimationFrame(raf);
		};
	});
</script>

{#if !contained}<span class="rtoc-a" aria-hidden="true" bind:this={anchor}></span>{/if}
{#if show && current}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<nav
		class="rtoc"
		class:open
		class:wide
		class:contained
		class:in-head={contained && head}
		class:railed={wide && railLeft != null}
		aria-label="본문 목차"
		data-testid="report-toc"
		bind:this={navEl}
		style:--toc-stack="{stack}px"
		style:--rail-l={railLeft != null ? `${railLeft}px` : undefined}
		style:--rail-w={wide ? `${railW}px` : undefined}
		{onkeydown}
	>
		{#if open && !(contained && head)}
			<div class="panel" class:mw-panel-in={!wide} id={panelId}>
				<div class="ph">
					<span class="pt">목차</span>
					<span class="pn num" aria-hidden="true">{cur + 1} / {items.length}</span>
					<button
						type="button"
						class="close"
						aria-label="목차 접기"
						aria-expanded="true"
						aria-controls={panelId}
						onclick={() => {
							open = false;
							void tick().then(() => toggle?.focus());
						}}
					>
						<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
							><path
								d="M4 6l4 4 4-4"
								fill="none"
								stroke="currentColor"
								stroke-width="1.6"
								stroke-linecap="round"
								stroke-linejoin="round"
							/></svg
						>
					</button>
				</div>
				<div class="bar" aria-hidden="true">
					<span style:width="{((cur + 1) / items.length) * 100}%"></span>
				</div>
				<ol bind:this={list}>
					{#each items as t, i (t.id)}
						<li class="l{t.level}" class:done={i < cur}>
							<a
								href="#{t.id}"
								aria-current={i === cur ? 'location' : undefined}
								title={t.text}
								onclick={(e) => go(e, i)}
								data-testid="report-toc-item"
								><span class="dot" aria-hidden="true"></span><span class="tt">{t.text}</span></a
							>
						</li>
					{/each}
				</ol>
			</div>
		{/if}
		{#if !(open && !(contained && head))}
			<button
				type="button"
				class="pill mw-panel-in"
				bind:this={toggle}
				aria-expanded={contained && head ? open : false}
				aria-controls={contained && head ? panelId : undefined}
				data-testid="report-toc-toggle"
				title={current.text}
				onclick={onToggle}
			>
				<span class="toc-prog" aria-hidden="true" style:--p={(cur + 1) / items.length}></span>
				<span class="pl">
					<span class="pk">목차 <span class="num">{cur + 1}/{items.length}</span></span>
					<span class="pc">{current.text}</span>
				</span>
				<span class="sr-only">, 펼치기</span>
			</button>
			{#if contained && head && open}
				<!-- 리뷰 M-1: 머리 안 목차는 펼쳐도 접힌 버튼을 그대로 두어 머리 배치가 바뀌지 않고, 목록은 버튼 아래에 띄운다 -->
				<div class="panel" class:mw-panel-in={!wide} id={panelId}>
					<div class="ph">
						<span class="pt">목차</span>
						<span class="pn num" aria-hidden="true">{cur + 1} / {items.length}</span>
						<button
							type="button"
							class="close"
							aria-label="목차 접기"
							aria-expanded="true"
							aria-controls={panelId}
							onclick={() => {
								open = false;
								void tick().then(() => toggle?.focus());
							}}
						>
							<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
								><path
									d="M4 6l4 4 4-4"
									fill="none"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
									stroke-linejoin="round"
								/></svg
							>
						</button>
					</div>
					<div class="bar" aria-hidden="true">
						<span style:width="{((cur + 1) / items.length) * 100}%"></span>
					</div>
					<ol bind:this={list}>
						{#each items as t, i (t.id)}
							<li class="l{t.level}" class:done={i < cur}>
								<a
									href="#{t.id}"
									aria-current={i === cur ? 'location' : undefined}
									title={t.text}
									onclick={(e) => go(e, i)}
									data-testid="report-toc-item"
									><span class="dot" aria-hidden="true"></span><span class="tt">{t.text}</span></a
								>
							</li>
						{/each}
					</ol>
				</div>
			{/if}
		{/if}
	</nav>
{/if}

<style>
	.rtoc-a {
		display: none;
	}
	.rtoc {
		/* 펼친 목록 고정 너비 한 값(글 길이와 무관). 레일은 본문 오른쪽 여백 폭(216~256) */
		--toc-w: var(--rail-w, min(256px, calc(100vw - 32px)));
		/* t509·t510: 상단바 아래 — 떠 있는 조건 영역(--toc-stack)이 겹치면 그 아래 + 12px */
		--toc-y: calc(max(var(--mw-toc-top), var(--toc-stack, 0px)) + 12px);
		position: fixed;
		top: var(--toc-y);
		right: var(--mw-toc-right, 24px);
		z-index: 40;
		width: max-content;
		max-width: var(--toc-w);
	}
	.rtoc.open {
		width: var(--toc-w);
	}
	/* 레일: 본문 바로 오른쪽(왼쪽 기준), 창 오른쪽 끝과는 무관 */
	.rtoc.railed {
		left: var(--rail-l);
		right: auto;
	}
	.panel {
		box-sizing: border-box;
		width: 100%;
		display: flex;
		flex-direction: column;
		max-height: min(calc(100dvh - var(--toc-y) - 24px), 560px);
		background: var(--color-surface);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-lg);
		box-shadow:
			var(--shadow-card),
			0 8px 24px rgb(16 24 40 / 0.12);
		overflow: hidden;
	}
	.ph {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 6px 6px 14px;
	}
	.pt {
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.pn {
		font-size: var(--text-xs);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.close {
		margin-left: auto;
		display: grid;
		place-items: center;
		width: var(--size-touch);
		height: var(--size-touch);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-muted);
	}
	.close:hover {
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.bar {
		height: 2px;
		margin: 0 14px 4px;
		background: var(--color-line);
		border-radius: var(--radius-full);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--color-accent);
		border-radius: inherit;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 4px 6px 8px;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	li {
		position: relative;
		margin: 0;
	}
	/* 세로 진행 선(가는 회색 1px) — 항목마다 점이 그 위에 놓인다 */
	li::before {
		content: '';
		position: absolute;
		left: 13px;
		top: 0;
		bottom: 0;
		border-left: 1px solid var(--color-line);
	}
	li:first-child::before {
		top: 50%;
	}
	li:last-child::before {
		bottom: 50%;
	}
	li:only-child::before {
		display: none;
	}
	a {
		position: relative;
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: var(--size-touch);
		padding: 6px 8px 6px 8px;
		border-radius: var(--radius-sm);
		color: var(--color-muted);
		font-size: var(--text-sm);
		line-height: 1.3;
		text-decoration: none;
	}
	.tt {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	a:hover {
		background: var(--color-surface-2);
		color: var(--color-text);
		text-decoration: none;
	}
	.l3 a {
		padding-left: 22px;
		font-size: var(--text-xs);
	}
	.dot {
		flex: none;
		width: 11px;
		height: 11px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--color-line-strong);
		background: var(--color-surface);
	}
	.l3 .dot {
		width: 7px;
		height: 7px;
		margin-left: -11px;
		margin-right: 2px;
	}
	.done .dot {
		border-color: var(--color-subtle);
		background: var(--color-subtle);
	}
	a[aria-current='location'] {
		color: var(--color-text);
		font-weight: 700;
		background: var(--color-accent-soft);
	}
	a[aria-current='location'] .dot {
		border-color: var(--color-accent);
		background: var(--color-accent);
		box-shadow: 0 0 0 3px var(--color-accent-soft);
	}
	.pill {
		display: flex;
		align-items: center;
		gap: 10px;
		box-sizing: border-box;
		width: 100%;
		min-height: 44px;
		padding: 5px 14px 5px 6px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text);
		box-shadow:
			var(--shadow-card),
			0 6px 18px rgb(16 24 40 / 0.12);
		text-align: left;
	}
	.pill:hover {
		background: var(--color-surface-2);
	}
	.toc-prog {
		flex: none;
		width: 30px;
		height: 30px;
		border-radius: var(--radius-full);
		background: conic-gradient(var(--color-accent) calc(var(--p) * 360deg), var(--color-line) 0);
		-webkit-mask: radial-gradient(circle, transparent 10px, #000 10.5px);
		mask: radial-gradient(circle, transparent 10px, #000 10.5px);
	}
	.pl {
		display: grid;
		flex: 1;
		min-width: 0;
		gap: 1px;
	}
	.pk {
		font-size: var(--text-xs);
		color: var(--color-muted);
		font-weight: 600;
	}
	.pk .num {
		font-variant-numeric: tabular-nums;
	}
	.pc {
		max-width: 11rem;
		font-size: var(--text-sm);
		font-weight: 700;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	@media (prefers-reduced-motion: no-preference) {
		.rtoc {
			transition: top var(--mw-dur-2, 0.2s) var(--mw-ease-std, ease);
		}
		.bar span {
			transition: width 0.2s ease;
		}
		a {
			transition: background-color 0.15s ease;
		}
	}
	/* 모바일: 상단바 아래 오른쪽 작은 버튼(진행 링·목차 n/N) → 아래로 펼침 */
	@media (max-width: 639px) {
		.rtoc {
			--toc-w: min(256px, calc(100vw - 24px));
		}
		.panel {
			max-height: min(
				calc(100dvh - var(--toc-y) - var(--size-tabbar) - var(--inset-b, 0px) - 16px),
				56vh
			);
		}
		a {
			min-height: 44px;
		}
		.pc {
			display: none;
		}
		.pill {
			padding-right: 12px;
		}
	}
	/* t485 시트·패널 안: 그 상자 오른쪽 위(고정 위치 아님) */
	.rtoc.contained,
	.rtoc.contained:is(.open, .wide) {
		position: absolute;
		top: 8px;
		right: 12px;
		left: auto;
		z-index: 5;
		--toc-w: min(256px, calc(100% - 24px));
	}
	.rtoc.contained .pc {
		display: none;
	}
	.rtoc.contained .panel {
		max-height: min(52dvh, 420px);
	}
	/* §30 P0-2: 시트 머리 안 — 떠 있지 않고 머리 줄에 놓인다(높이 44px). 펼친 목록은 버튼 오른쪽 끝 기준 머리 아래 */
	.rtoc.contained.in-head,
	.rtoc.contained.in-head:is(.open, .wide) {
		position: relative;
		top: auto;
		right: auto;
		flex: none;
		/* 리뷰 M-1: 펼쳐도(.open 너비 var(--toc-w)) 머리 안 목차 칸은 접힌 버튼 폭 그대로 — 제목·머리 높이가 눌리지 않게 */
		width: max-content;
		max-width: none;
	}
	/* §30-R1: 머리 목차 버튼 왼쪽 진행 링이 버튼 테두리에 붙어 보이지 않게 안쪽 여백 */
	.rtoc.contained.in-head .pill {
		padding-left: 9px;
	}
	.rtoc.contained.in-head .toc-prog {
		width: 24px;
		height: 24px;
		-webkit-mask: radial-gradient(circle, transparent 8px, #000 8.5px);
		mask: radial-gradient(circle, transparent 8px, #000 8.5px);
	}
	.rtoc.contained.in-head .panel {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		left: auto;
		width: min(256px, calc(100vw - 24px));
		z-index: 6;
	}
	.panel,
	.pill {
		transform-origin: 100% 0;
	}
	@media print {
		.rtoc {
			display: none;
		}
	}
</style>
