<script lang="ts">
	/**
	 * PPMB-48 필터 요약 버튼: 고른 값을 글로만 보여 준다(네이티브 select·date 모양 없음).
	 * 떠 있는 컨텍스트 칩과 같은 말투(둥근 알약, 글 + 아래 꺾쇠). 누르면 선택 창이 열린다.
	 */
	import type { Snippet } from 'svelte';

	let {
		text,
		set = false,
		label,
		expanded = false,
		busy = false,
		onclick,
		onwarm,
		icon,
		testid,
		el = $bindable()
	}: {
		text: string;
		/** 기본값이 아닌 조건이 걸렸는지(강조) */
		set?: boolean;
		/** 접근성 이름(예: '종목: 모든 종목. 눌러서 바꾸기') */
		label: string;
		expanded?: boolean;
		busy?: boolean;
		onclick: () => void;
		/** 미리 받기(포인터 올림·포커스) */
		onwarm?: () => void;
		icon?: Snippet;
		testid?: string;
		el?: HTMLButtonElement;
	} = $props();
</script>

<button
	bind:this={el}
	type="button"
	class="pt"
	class:set
	aria-haspopup="dialog"
	aria-expanded={expanded}
	aria-label={label}
	aria-busy={busy ? 'true' : undefined}
	data-testid={testid}
	{onclick}
	onpointerenter={onwarm}
	onfocus={onwarm}
	>{#if icon}<span class="ic" aria-hidden="true">{@render icon()}</span>{/if}<span class="tx"
		>{text}</span
	><svg class="chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
		><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
	></button
>

<style>
	.pt {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		min-height: 40px;
		padding: 6px 12px 6px 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.25;
		white-space: nowrap;
		cursor: pointer;
		transition:
			background-color var(--mw-dur-1) var(--mw-ease-std),
			border-color var(--mw-dur-1) var(--mw-ease-std),
			color var(--mw-dur-1) var(--mw-ease-std),
			transform var(--mw-dur-1) var(--mw-ease-std);
	}
	.pt:hover {
		background: var(--color-surface-2);
	}
	.pt:active {
		transform: scale(var(--mw-press-scale, 0.97));
	}
	.pt.set {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.pt:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.ic {
		display: inline-grid;
		place-items: center;
		color: var(--color-muted);
	}
	.set .ic {
		color: inherit;
	}
	.tx {
		flex: 1 1 auto;
		text-align: left;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.chev {
		flex: none;
		color: var(--color-muted);
		transition: transform var(--mw-dur-2) var(--mw-ease-std);
	}
	[aria-expanded='true'] .chev {
		transform: rotate(180deg);
	}
	@media (max-width: 639px) {
		.pt {
			min-height: 44px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pt,
		.chev {
			transition: none;
		}
		.pt:active {
			transform: none;
		}
	}
</style>
