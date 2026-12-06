<script lang="ts">
	import '$lib/styles/slots.css';
	/**
	 * 상세 본문 떠 있는 목차(t478). 화면 오른쪽 아래에 고정된다.
	 * - 항목은 서버 렌더러가 만든 H2·H3 목차(RenderedReport.toc). 2개 미만이면 그리지 않는다.
	 * - 넓은 화면(≥1280)은 펼친 목록, 그보다 좁으면 접힌 버튼(현재 항목·n/N) → 눌러서 펼친다.
	 * - 현재 항목: 헤딩이 위쪽 기준선을 넘을 때(IntersectionObserver)와 스크롤 프레임마다(rAF로 묶음) 다시 계산한다
	 *   (기준선을 넘어 올라간 마지막 헤딩, 맨 아래면 마지막 항목).
	 * - 누르면 해당 헤딩으로 이동(헤딩 scroll-margin-top이 고정 머리 높이를 비운다), 움직임 줄이기 설정이면 바로 이동.
	 * - 너비 고정(t481): 펼친 목록·접힌 버튼 모두 --toc-w(256px, 좁은 화면은 화면 폭 - 여백) 한 값.
	 *   항목 글 길이·현재 항목 굵기·펼침/접힘과 무관하고, 긴 항목은 한 줄 말줄임 + title(전체 문구).
	 * - 서버 렌더에는 아무것도 그리지 않는다(마운트 뒤에만) → SSR 작업 0, 화면 폭에 따른 펼침 상태가 어긋나지 않는다.
	 */
	import { onMount, tick } from 'svelte';
	import type { TocItem } from '$lib/markdown/types';

	let {
		items,
		active,
		onpick,
		contained = false
	}: {
		items: TocItem[];
		/** 제어 모드(t485 시트 안): 현재 항목을 바깥(스크롤 상자 주인)이 정한다 */
		active?: number;
		/** 제어 모드: 항목을 누르면 바깥이 그 상자 안에서 스크롤한다(창 스크롤·헤딩 관찰 없음) */
		onpick?: (i: number) => void;
		/** 시트·패널 안(오른쪽 아래, 고정 위치가 아니라 그 상자 기준). 늘 접힌 버튼에서 시작 */
		contained?: boolean;
	} = $props();
	const controlled = $derived(onpick !== undefined);

	const WIDE_MQ = '(min-width: 1280px)';
	const MOBILE_MQ = '(max-width: 639px)';
	const panelId = 'report-toc-panel';

	let mounted = $state(false);
	let wide = $state(false);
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
		const mq = window.matchMedia(WIDE_MQ);
		const sync = () => {
			wide = mq.matches;
			open = mq.matches;
		};
		sync();
		mq.addEventListener('change', sync);
		mounted = true;

		let raf = 0;
		const schedule = () => {
			if (raf) return;
			raf = requestAnimationFrame(() => {
				raf = 0;
				recompute();
			});
		};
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
		window.addEventListener('resize', onScroll, { passive: true });
		return () => {
			mq.removeEventListener('change', sync);
			window.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onScroll);
			io.disconnect();
			rewatch = null;
			clearTimeout(unlock);
			if (raf) cancelAnimationFrame(raf);
		};
	});
</script>

{#if show && current}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<nav
		class="rtoc"
		class:open
		class:wide
		class:contained
		aria-label="본문 목차"
		data-testid="report-toc"
		{onkeydown}
	>
		{#if open}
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
		{:else}
			<button
				type="button"
				class="pill mw-panel-in"
				bind:this={toggle}
				aria-expanded="false"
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
		{/if}
	</nav>
	<!-- 바닥 여백: 접힌 버튼이 맨 아래 꼬리말을 가리지 않게(넓은 화면 펼친 목록은 오른쪽 여백에 떠서 0) -->
	{#if !contained}<div class="rtoc-space" aria-hidden="true"></div>{/if}
{/if}

<style>
	.rtoc-space {
		height: 64px;
		flex: none;
	}
	@media (min-width: 1280px) {
		.rtoc-space {
			height: 0;
		}
	}
	.rtoc {
		/* 고정 너비 한 값(펼친 목록 = 접힌 버튼). 글 길이와 무관 */
		--toc-w: min(256px, calc(100vw - 32px));
		position: fixed;
		/* t487: 자리는 styles/slots.css 슬롯(컨텍스트 칩은 위 가운데 — 서로 다른 모서리) */
		right: var(--mw-toc-right, 24px);
		bottom: var(--mw-toc-bottom, 24px);
		z-index: 40;
		width: var(--toc-w);
	}
	.panel {
		box-sizing: border-box;
		width: 100%;
		display: flex;
		flex-direction: column;
		max-height: min(62vh, 520px);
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
		min-height: 48px;
		padding: 6px 16px 6px 8px;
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
		width: 32px;
		height: 32px;
		border-radius: var(--radius-full);
		background: conic-gradient(var(--color-accent) calc(var(--p) * 360deg), var(--color-line) 0);
		-webkit-mask: radial-gradient(circle, transparent 11px, #000 11.5px);
		mask: radial-gradient(circle, transparent 11px, #000 11.5px);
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
		.bar span {
			transition: width 0.2s ease;
		}
		a {
			transition: background-color 0.15s ease;
		}
	}
	/* 모바일: 하단 탭 위 */
	@media (max-width: 639px) {
		.rtoc {
			--toc-w: min(256px, calc(100vw - 24px));
		}
		.panel {
			max-height: 56vh;
		}
		a {
			min-height: 44px;
		}
		.pill {
			min-height: 48px;
		}
	}
	/* t485 시트·패널 안: 그 상자 오른쪽 아래(고정 위치 아님). 모바일 하단 탭 보정은 쓰지 않는다 */
	.rtoc.contained,
	.rtoc.contained:is(.open, .wide) {
		position: absolute;
		right: 12px;
		bottom: 12px;
		z-index: 5;
		--toc-w: min(256px, calc(100% - 24px));
	}
	.rtoc.contained .panel {
		max-height: min(52dvh, 420px);
	}
	.panel,
	.pill {
		transform-origin: 100% 100%;
	}
	@media print {
		.rtoc {
			display: none;
		}
	}
</style>
