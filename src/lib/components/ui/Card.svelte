<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		flush = false,
		title,
		sub,
		aside,
		headingLevel = 2,
		class: className = '',
		children
	}: {
		/** 패딩 없음(표·목록을 가장자리까지) */
		flush?: boolean;
		title?: string;
		/** 제목 아래가 아니라 우측 보조 문구(기준 시각 등) */
		sub?: string;
		/** 제목 줄 우측 요소(배지·링크) */
		aside?: Snippet;
		headingLevel?: 2 | 3;
		class?: string;
		children: Snippet;
	} = $props();
</script>

<section class="card {className}" class:flush>
	{#if title || aside || sub}
		<header class="card-head">
			{#if title}
				<svelte:element this={`h${headingLevel}`} class="card-title">{title}</svelte:element>
			{/if}
			{#if aside}{@render aside()}{:else if sub}<span class="card-sub">{sub}</span>{/if}
		</header>
	{/if}
	{@render children()}
</section>

<style>
	/* 면·테두리(card-line)·그림자는 Skeleton card + skeleton-overrides.css. 반경 12·패딩 16은 여기 */
	.card {
		border-radius: var(--radius-md);
		padding: 16px;
		min-width: 0;
	}
	.card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
		padding-bottom: 10px;
	}
	.card-title {
		font-weight: 800;
		color: var(--mw-title);
		font-size: var(--text-lg);
		line-height: var(--text-lg--line-height);
		letter-spacing: -0.02em;
	}
	.card-sub {
		font-size: var(--text-sm);
		font-weight: 400;
		color: var(--color-subtle);
	}
	.card-head :global(a) {
		font-weight: 600;
	}
	.flush {
		padding: 0;
		overflow: hidden;
	}
	.flush .card-head {
		padding: 14px 16px 10px;
	}
</style>
