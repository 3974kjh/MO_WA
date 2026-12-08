<script lang="ts">
	/**
	 * t520u 청약 탭: 청약 공고 카드 목록. 맨 위 'n월 n일 기준'(봇이 그날 전체 목록을 올린 날).
	 * 그날 기준 없어진 공고는 회색·취소선·흐리게 하고 정렬과 무관하게 맨 아래 '없어진 공고' 묶음으로 내린다(날짜는 작게).
	 * 색은 회색과 강조색 하나만, 카드는 전역 .card.
	 */
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { asOfLabel } from '$lib/realestate/stale';
	import type { SubsModel } from '$lib/realestate/subs';

	let { model }: { model: SubsModel } = $props();
	const nf = new Intl.NumberFormat('ko-KR');
	let live = $derived(model.items.filter((i) => !i.gone));
	let gone = $derived(model.items.filter((i) => i.gone));
	let asOf = $derived(asOfLabel(model.syncAsOf));
</script>

{#snippet card(it: SubsModel['items'][number])}
	<li>
		<article class="sc card" class:gone={it.gone} data-testid="sub-card" data-gone={it.gone}>
			<div class="top">
				<h3 class="nm">
					{it.name}{#if it.gone}<span class="sr-only"> (없어진 공고)</span>{/if}
				</h3>
				<span class="ph" data-phase={it.gone ? 'gone' : it.phase}
					>{it.gone ? '없어짐' : it.phaseText}</span
				>
			</div>
			<p class="meta">
				{[it.region, it.households != null ? `${nf.format(it.households)}세대` : null]
					.filter(Boolean)
					.join(' · ')}
			</p>
			<dl class="vals">
				{#if it.period}<div>
						<dt>접수</dt>
						<dd class="num">{it.period}</dd>
					</div>{/if}
				{#if it.announce}<div>
						<dt>발표</dt>
						<dd class="num">{it.announce}</dd>
					</div>{/if}
				{#if it.priceRange}<div>
						<dt>분양가</dt>
						<dd class="num">{it.priceRange}</dd>
					</div>{/if}
			</dl>
			{#if it.gone && it.goneNote}<p class="gnote">{it.goneNote}</p>{/if}
			{#if it.link}
				<a class="ext" href={it.link} target="_blank" rel="noopener noreferrer external"
					>공고 보기<ExternalLink size={15} aria-hidden="true" /><span class="sr-only"
						>({it.name}, 새 창)</span
					></a
				>
			{/if}
		</article>
	</li>
{/snippet}

<p class="asof" data-testid="subs-asof">
	{#if asOf}<b>{asOf}</b> ·
	{/if}공고 {live.length}건{#if gone.length}
		· 없어진 공고 {gone.length}건{/if}
</p>
{#if live.length}
	<ul class="grid" data-testid="subs-list">
		{#each live as it (it.id)}{@render card(it)}{/each}
	</ul>
{/if}
{#if gone.length}
	<section class="gsec" aria-labelledby="subs-gone">
		<h2 id="subs-gone">없어진 공고 <span class="n">{gone.length}건</span></h2>
		<ul class="grid" data-testid="subs-gone">
			{#each gone as it (it.id)}{@render card(it)}{/each}
		</ul>
	</section>
{/if}

<style>
	.asof {
		margin: 4px 0 12px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.asof b {
		color: var(--color-text);
		font-weight: 700;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
	}
	@media (min-width: 1280px) {
		.grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (max-width: 639px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.grid > li {
		display: flex;
		min-width: 0;
	}
	.sc {
		flex: 1;
		min-width: 0;
		padding: 20px;
		border-radius: var(--radius-md);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	@media (max-width: 639px) {
		.sc {
			padding: 16px;
		}
	}
	.top {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		justify-content: space-between;
	}
	.nm {
		margin: 0;
		font-size: 17px;
		font-weight: 600;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	.ph {
		flex: none;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
		white-space: nowrap;
	}
	.ph[data-phase='open'],
	.ph[data-phase='soon'] {
		color: var(--color-accent);
	}
	.ph[data-phase='gone'] {
		color: var(--color-subtle);
		font-weight: 500;
	}
	.meta {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.vals {
		margin: 0;
		display: grid;
		gap: 4px;
	}
	.vals > div {
		display: flex;
		gap: 12px;
		justify-content: space-between;
		font-size: var(--text-sm);
	}
	.vals dt {
		color: var(--color-subtle);
	}
	.vals dd {
		margin: 0;
		font-weight: 600;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.ext {
		margin-top: auto;
		padding-top: 4px;
		display: inline-flex;
		gap: 4px;
		align-items: center;
		min-height: 44px;
		font-size: var(--text-sm);
		color: var(--color-muted);
		text-decoration: none;
	}
	.ext:hover {
		color: var(--color-text);
	}
	.gsec {
		margin-top: 32px;
	}
	h2 {
		font-size: var(--text-lg);
		font-weight: 700;
		margin: 0 0 12px;
		color: var(--color-muted);
	}
	.n {
		font-size: var(--text-sm);
		color: var(--color-subtle);
		font-weight: 500;
	}
	/* 없어진 공고: 회색·취소선·흐리게(색만으로 구분하지 않는다 — 취소선 + '없어짐' 글자) */
	.gone {
		opacity: 0.62;
	}
	.gone .nm,
	.gone .meta,
	.gone .vals dd {
		color: var(--color-subtle);
		font-weight: 500;
		text-decoration: line-through;
	}
	.gnote {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	@media (prefers-reduced-motion: no-preference) {
		.gone {
			transition: opacity 0.2s;
		}
	}
</style>
