<script lang="ts">
	/** B-4 증권사 리포트 제목: 최근 5건(더 보기 10건). 링크(https만, 서버 검증)가 있으면 행 전체 외부 링크. */
	import { dateWd, safeHref, type StockProfilePayload } from '$lib/stocks/profile';
	import { unitPrice } from '$lib/stocks/view';

	let {
		research,
		currency
	}: { research: StockProfilePayload['research']; currency: 'KRW' | 'USD' } = $props();
	let more = $state(false);
	let items = $derived(
		[...research].sort((a, b) => b.date.localeCompare(a.date)).slice(0, more ? 10 : 5)
	);
</script>

{#if research.length === 0}
	<p class="empty text-sm">이번 리포트에는 증권사 리포트가 없어요</p>
{:else}
	<ul class="rs">
		{#each items as r, i (i)}
			{@const u = safeHref(r.url)}
			<li>
				{#snippet body()}
					<span class="meta num text-xs">{dateWd(r.date)} · {r.broker}</span>
					<span class="title text-sm" title={r.title}>{r.title}</span>
					{#if r.target_price != null || r.opinion}
						<span class="meta text-xs"
							>{r.opinion ?? ''}{r.opinion && r.target_price != null ? ' · ' : ''}{r.target_price !=
							null
								? `목표가 ${unitPrice(r.target_price, currency)}`
								: ''}</span
						>
					{/if}
				{/snippet}
				{#if u}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 외부 https 링크(safeHref로 다시 검사) -->
					<a class="row" href={u} target="_blank" rel="noopener noreferrer nofollow"
						>{@render body()}<span class="ext" aria-label="새 창">↗</span></a
					>
				{:else}
					<div class="row">{@render body()}</div>
				{/if}
			</li>
		{/each}
	</ul>
	{#if research.length > 5}
		<button type="button" class="more text-sm" aria-expanded={more} onclick={() => (more = !more)}
			>{more ? '접기' : '더 보기'}</button
		>
	{/if}
{/if}

<style>
	.rs {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		border-top: 1px solid var(--color-line);
	}
	li:first-child {
		border-top: 0;
	}
	.row {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-height: 44px;
		padding: 8px 24px 8px 0;
		color: inherit;
		text-decoration: none;
	}
	a.row:hover .title {
		text-decoration: underline;
	}
	.title {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-weight: 600;
	}
	.meta {
		color: var(--color-muted);
	}
	.ext {
		position: absolute;
		top: 10px;
		right: 0;
		color: var(--color-muted);
	}
	.more {
		min-height: 40px;
		padding: 0;
		background: none;
		border: 0;
		color: var(--color-accent);
	}
	.empty {
		margin: 0;
		color: var(--color-muted);
	}
</style>
