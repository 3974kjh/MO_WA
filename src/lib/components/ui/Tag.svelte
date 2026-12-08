<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		href,
		on = false,
		title,
		children
	}: {
		href?: string;
		/** 선택됨(정적 표시) */
		on?: boolean;
		/** 160px 말줄임에 잘린 전체 이름 */
		title?: string;
		children: Snippet;
	} = $props();
</script>

{#if href}
	<!-- href는 호출부에서 resolve()한 값을 받는다 -->
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
	<a class="tag" class:on {href} {title}>{@render children()}</a>
{:else}
	<span class="tag" class:on {title}>{@render children()}</span>
{/if}

<style>
	.tag {
		display: inline-block;
		height: 26px;
		line-height: 24px;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: min(160px, 100%);
		padding: 0 10px;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		font-size: var(--text-sm);
		color: var(--color-muted);
		background: var(--color-surface);
		white-space: nowrap;
		font-weight: 500;
	}
	.on {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-on-accent);
		font-weight: 600;
	}
	a.tag:hover {
		border-color: var(--color-line-strong);
		text-decoration: none;
	}
</style>
