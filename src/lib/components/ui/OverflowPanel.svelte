<script lang="ts" module>
	import type { ChipItem } from './overflowChips';

	export interface PanelProps {
		mode: 'sheet' | 'pop';
		open: boolean;
		id: string;
		/** 줄에 없는 칩만 */
		items: ChipItem[];
		label: string;
		moreLabel: string;
		value: string;
		defaultId: string;
		form?: string;
		name?: string;
		/** 더보기 버튼 · 줄 상자(팝오버 위치용) */
		anchor?: HTMLElement;
		root?: HTMLElement;
		onpick: (id: string, e?: MouseEvent) => void;
		onreset: () => void;
		onclose: (restoreFocus?: boolean) => void;
	}
</script>

<script lang="ts">
	/**
	 * §29-4 OverflowChips의 패널(지연 로드) — <640 바닥 시트(기존 Sheet, X 없음·손잡이=닫기), ≥640 더보기 아래 팝오버.
	 * 고르면 바로 적용하고 닫는다(취소/적용 없음). 시트·팝오버 둘 다 `필터 초기화`는 기본값이 아닐 때만.
	 */
	import { tick } from 'svelte';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { focusableIn, trapTab } from '$lib/actions/focusTrap';
	import Sheet from './Sheet.svelte';
	import FilterChip from './FilterChip.svelte';

	let {
		mode,
		open,
		id,
		items,
		label,
		moreLabel,
		value,
		defaultId,
		form,
		name,
		anchor,
		root,
		onpick,
		onreset,
		onclose
	}: PanelProps = $props();

	let pop = $state<HTMLDivElement>();
	let left = $state(0);
	let up = $state(false);
	const dirty = $derived(value !== defaultId);
	// 닫힘 전환 중(고른 직후 줄이 바뀌어 items가 비어도)에 칩이 사라지지 않게 마지막 목록을 붙들어 둔다
	let kept: ChipItem[] = [];
	const shown = $derived.by(() => {
		if (items.length) kept = items;
		return kept;
	});

	function place() {
		if (!pop || !root || !anchor) return;
		const r = root.getBoundingClientRect();
		const a = anchor.getBoundingClientRect();
		const w = Math.min(440, r.width);
		left = Math.max(0, Math.min(a.right - r.left - w, r.width - w));
		const below = window.innerHeight - a.bottom;
		up = below < pop.offsetHeight + 16 && a.top > below;
	}
	function focusFirst() {
		const el =
			mode === 'pop' ? pop : document.querySelector<HTMLElement>(`[data-oc-sheet="${id}"]`);
		const first = el?.querySelector<HTMLElement>('.oc-p-chips button') ?? el;
		first?.focus({ preventScroll: true });
	}
	$effect(() => {
		if (!open) return;
		void tick().then(() => {
			if (mode === 'pop') place();
			// Sheet이 먼저 머리의 초기화 버튼에 포커스를 줄 수 있어, 한 박자 뒤에 첫 칩으로 옮긴다
			setTimeout(focusFirst, 30);
		});
	});
	// 열려 있는 동안 640 경계를 넘거나 창 크기가 바뀌면: 넘으면 닫고, 같은 쪽이면 위치만 다시 잡는다
	$effect(() => {
		if (!open) return;
		const mq = matchMedia('(min-width: 640px)');
		const onmq = () => {
			if (mq.matches !== (mode === 'pop')) onclose(false);
			else if (mode === 'pop') place();
		};
		mq.addEventListener('change', onmq);
		window.addEventListener('resize', onmq);
		return () => {
			mq.removeEventListener('change', onmq);
			window.removeEventListener('resize', onmq);
		};
	});
	function onwindowkey(e: KeyboardEvent) {
		if (!open || mode !== 'pop') return;
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			onclose();
		} else if (pop && pop.contains(document.activeElement)) trapTab(e, pop);
	}
	function onwindowdown(e: Event) {
		if (!open || mode !== 'pop') return;
		const t = e.target as Node;
		if (pop?.contains(t) || anchor?.contains(t)) return;
		onclose(false);
	}
</script>

<svelte:window onkeydowncapture={onwindowkey} onpointerdowncapture={onwindowdown} />

{#snippet reset()}
	{#if dirty}
		<button type="button" class="oc-p-reset" onclick={onreset}>
			<RotateCcw size={16} strokeWidth={1.8} aria-hidden="true" />필터 초기화
		</button>
	{/if}
{/snippet}

{#snippet chips()}
	<div class="oc-p-chips">
		{#each shown as it (it.id)}
			<FilterChip
				pressed={false}
				count={it.count}
				title={it.label}
				{form}
				{name}
				value={name ? it.id : undefined}
				onclick={(e) => onpick(it.id, e)}>{it.label}</FilterChip
			>
		{/each}
	</div>
{/snippet}

{#if mode === 'sheet'}
	<Sheet {open} onclose={() => onclose()} title={label} headEnd={reset}>
		<div class="oc-p-sheet" data-oc-sheet={id}>
			<p class="oc-p-sub">더 보기 · {shown.length}개</p>
			{@render chips()}
		</div>
	</Sheet>
{:else}
	<div
		bind:this={pop}
		{id}
		class="oc-p-pop"
		class:open
		class:up
		style:left="{left}px"
		role="dialog"
		aria-label={moreLabel}
		tabindex="-1"
		inert={!open}
	>
		<div class="oc-p-head">
			<span class="oc-p-title">{label} · 더 보기 {shown.length}개</span>
			{@render reset()}
		</div>
		<div class="oc-p-body">{@render chips()}</div>
	</div>
{/if}

<style>
	.oc-p-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	/* 시트·팝오버 안 칩: 칩 안은 여전히 한 줄(길어도 칸 폭까지 전부 보임) */
	.oc-p-chips :global(.chip) {
		max-width: 100%;
	}
	.oc-p-sheet :global(.chip) {
		min-height: 44px;
		padding-inline: 16px;
		font-size: var(--text-base);
	}
	.oc-p-sub {
		margin: 0 0 10px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.oc-p-reset {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 44px;
		padding: 0 8px;
		margin-right: -8px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}
	.oc-p-reset:hover {
		background: var(--color-accent-soft);
	}
	.oc-p-reset:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	/* ≥640 팝오버: 더보기 버튼 아래(아래가 모자라면 위로). 160ms 페이드 + 4px */
	.oc-p-pop {
		position: absolute;
		z-index: 40;
		top: calc(100% + 8px);
		width: min(440px, 100%);
		max-height: min(360px, 60dvh);
		display: flex;
		flex-direction: column;
		background: var(--color-surface);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-pop);
		opacity: 0;
		visibility: hidden;
		transform: translateY(-4px);
		transition:
			opacity 160ms var(--mw-ease-out),
			transform 160ms var(--mw-ease-out),
			visibility 0s 160ms;
		outline: none;
	}
	.oc-p-pop.up {
		top: auto;
		bottom: calc(100% + 8px);
		transform: translateY(4px);
	}
	.oc-p-pop.open {
		opacity: 1;
		visibility: visible;
		transform: none;
		transition-delay: 0s;
	}
	.oc-p-head {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 44px;
		padding: 0 12px 0 16px;
	}
	.oc-p-title {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
	}
	.oc-p-body {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 4px 16px 16px;
		scrollbar-width: none;
	}
	.oc-p-body::-webkit-scrollbar {
		display: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.oc-p-pop {
			transition-duration: 0.01ms;
			transition-delay: 0s;
		}
	}
</style>
