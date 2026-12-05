<script lang="ts">
	import '$lib/styles/slots.css';
	/**
	 * t487 컨텍스트 칩: 탭·필터 줄(watch)이 스크롤로 화면 위로 사라지면, 상단바 바로 아래 가운데에 작은 알약으로
	 * '지금 탭 · 필터'를 띄운다. 누르면 같은 선택지를 펼쳐 바로 바꿀 수 있다(바꾸는 동작은 원래 탭·필터와 같은 함수).
	 * - 자리: styles/slots.css(--mw-chip-top · --mw-col-left). 목차는 오른쪽 아래 슬롯이라 겹치지 않는다.
	 * - 보임 판단: IntersectionObserver(페이지 스크롤 기준, 상단바 높이만큼 위를 깎음). 내부 스크롤 상자와 무관.
	 * - 접근성: button + aria-expanded/aria-controls, 펼치면 첫 선택지로 포커스, Esc·바깥 클릭으로 닫고 칩으로 포커스 복귀.
	 */
	import { isPlainClick } from '$lib/nav/plainClick';
	import type { ChipGroup, ChipOption } from './contextChip';

	let {
		watch,
		groups,
		label,
		testid = 'context-chip'
	}: {
		/** 지켜볼 탭·필터 줄 */
		watch: HTMLElement | undefined;
		groups: ChipGroup[];
		/** 접근성 이름 앞말(예: '부동산 보기') */
		label: string;
		testid?: string;
	} = $props();

	const uid = $props.id();
	let gone = $state(false);
	let open = $state(false);
	let btn = $state<HTMLButtonElement>();
	let panel = $state<HTMLDivElement>();
	let root = $state<HTMLDivElement>();

	let summary = $derived(
		groups
			.map((g) => g.options.find((o) => o.active)?.label)
			.filter(Boolean)
			.join(' · ')
	);
	let show = $derived(gone || open);

	$effect(() => {
		const el = watch;
		if (!el || !root) return;
		// 칩 자리(--mw-chip-top = 상단바 + 8px)에서 상단바 높이를 구한다(PC 60 · 모바일 52)
		const px = Math.max(0, (parseFloat(getComputedStyle(root).top) || 68) - 8);
		let raf = 0;
		const check = () => {
			raf = 0;
			const r = el.getBoundingClientRect();
			// 줄이 상단바 밑으로 완전히 지나갔을 때만(아직 아래에 있는 경우는 제외). 페이지 스크롤 기준 — 내부 스크롤 상자와 무관
			gone = r.height > 0 && r.bottom < px + 4;
			if (!gone && open) open = false;
		};
		const schedule = () => {
			if (!raf) raf = requestAnimationFrame(check);
		};
		// 교차 관찰(경계 넘을 때) + 스크롤·크기 변화(rAF 한 번으로 묶음)
		const io =
			typeof IntersectionObserver === 'undefined'
				? null
				: new IntersectionObserver(schedule, {
						rootMargin: `-${Math.round(px)}px 0px 0px 0px`,
						threshold: [0, 1]
					});
		io?.observe(el);
		window.addEventListener('scroll', schedule, { passive: true });
		window.addEventListener('resize', schedule, { passive: true });
		check();
		return () => {
			io?.disconnect();
			window.removeEventListener('scroll', schedule);
			window.removeEventListener('resize', schedule);
			if (raf) cancelAnimationFrame(raf);
		};
	});

	function toggle() {
		open = !open;
		if (open) {
			requestAnimationFrame(() => {
				panel
					?.querySelector<HTMLElement>('[aria-current="true"], [aria-pressed="true"], a, button')
					?.focus();
			});
		}
	}
	function close(refocus = true) {
		if (!open) return;
		open = false;
		if (refocus) btn?.focus();
	}
	function onkey(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) {
			e.stopPropagation();
			close();
		}
	}
	function onpointer(e: PointerEvent) {
		if (open && root && !root.contains(e.target as Node)) close(false);
	}
	function pick(e: MouseEvent, o: ChipOption) {
		if (o.href && !isPlainClick(e)) return;
		e.preventDefault();
		close();
		o.onpick?.();
	}
</script>

<svelte:window onkeydown={onkey} onpointerdown={onpointer} />

<div
	class="cc"
	class:show
	bind:this={root}
	data-testid={testid}
	data-show={show ? 'true' : undefined}
	inert={!show}
>
	<button
		bind:this={btn}
		type="button"
		class="chip"
		aria-expanded={open}
		aria-controls="{uid}-panel"
		aria-label="{label}: {summary}. 눌러서 바꾸기"
		onclick={toggle}
	>
		<span class="sum">{summary}</span>
		<svg class="chev" class:up={open} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
			><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
		>
	</button>
	{#if open}
		<div
			bind:this={panel}
			id="{uid}-panel"
			class="panel mw-pop-in"
			role="group"
			aria-label={label}
			data-testid="{testid}-panel"
		>
			{#each groups as g (g.label)}
				<div class="grp">
					<div class="gl">{g.label}</div>
					<div class="opts">
						{#each g.options as o (o.id)}
							{#if o.href}
								<!-- eslint-disable svelte/no-navigation-without-resolve -- 호출부가 resolve()로 만든 주소 -->
								<a
									class="opt"
									href={o.href}
									aria-current={o.active ? 'true' : undefined}
									onclick={(e) => pick(e, o)}>{o.label}</a
								>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							{:else}
								<button
									type="button"
									class="opt"
									aria-pressed={o.active}
									onclick={(e) => pick(e, o)}>{o.label}</button
								>
							{/if}
						{/each}
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.cc {
		position: fixed;
		top: var(--mw-chip-top, 68px);
		left: calc(var(--mw-col-left, 0px) + (100vw - var(--mw-col-left, 0px)) / 2);
		z-index: 45;
		display: flex;
		flex-direction: column;
		align-items: center;
		width: max-content;
		max-width: min(560px, calc(100vw - var(--mw-col-left) - 32px));
		transform: translate(-50%, -8px);
		opacity: 0;
		visibility: hidden;
		pointer-events: none;
		transition:
			transform var(--mw-dur-2) var(--mw-ease-in),
			opacity var(--mw-dur-2) var(--mw-ease-in),
			visibility 0s var(--mw-dur-2);
	}
	.cc.show {
		transform: translate(-50%, 0);
		opacity: 1;
		visibility: visible;
		pointer-events: auto;
		transition:
			transform var(--mw-dur-3) var(--mw-ease-out),
			opacity var(--mw-dur-3) var(--mw-ease-out),
			visibility 0s 0s;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		min-height: var(--mw-chip-h);
		padding: 6px 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: color-mix(in srgb, var(--color-surface) 82%, transparent);
		-webkit-backdrop-filter: blur(10px) saturate(1.2);
		backdrop-filter: blur(10px) saturate(1.2);
		box-shadow: var(--shadow-card);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.chip:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.sum {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chev {
		flex: none;
		color: var(--color-muted);
		transition: transform var(--mw-dur-2) var(--mw-ease-std);
	}
	.chev.up {
		transform: rotate(180deg);
	}
	.panel {
		margin-top: 8px;
		width: min(420px, calc(100vw - var(--mw-col-left) - 32px));
		/* 펼친 목록도 오른쪽 아래 목차 슬롯 위에서 끝난다 */
		max-height: calc(100dvh - var(--mw-chip-top) - var(--mw-chip-h) - 8px - var(--mw-toc-reserve));
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 12px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		box-shadow: var(--shadow-sheet, var(--shadow-card));
		transform-origin: top center;
	}
	.grp + .grp {
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--color-line);
	}
	.gl {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-label);
		margin-bottom: 6px;
	}
	.opts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.opt {
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		text-decoration: none;
		cursor: pointer;
	}
	.opt:hover {
		background: var(--color-surface-2);
	}
	.opt[aria-current='true'],
	.opt[aria-pressed='true'] {
		border-color: var(--color-accent);
		color: var(--color-accent);
		font-weight: 700;
	}
	.opt:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
