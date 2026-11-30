<script lang="ts">
	/** B-3(2) ETF·상품: 실적 대신 '상품 정보' 라벨/값 목록 + 설명 줄. 막대 없음. */
	import type { StockProfilePayload } from '$lib/stocks/profile';

	let { product }: { product: NonNullable<StockProfilePayload['product']> } = $props();
</script>

{#if product.fields.length === 0 && product.lines.length === 0}
	<p class="empty text-sm">이번 리포트에는 상품 정보가 없어요</p>
{:else}
	{#if product.fields.length}
		<dl class="kv text-sm">
			{#each product.fields as f, i (i)}<div>
					<dt>{f.label}</dt>
					<dd>{f.value}</dd>
				</div>{/each}
		</dl>
	{/if}
	{#each product.lines as l, i (i)}<p class="ln text-sm">{l}</p>{/each}
{/if}

<style>
	.kv {
		margin: 0;
	}
	.kv div {
		display: flex;
		gap: 8px;
		padding: 6px 0;
		border-top: 1px solid var(--color-line);
	}
	.kv div:first-child {
		border-top: 0;
	}
	.kv dt {
		flex: 0 0 96px;
		color: var(--color-muted);
	}
	.kv dd {
		margin: 0;
	}
	.ln {
		margin: 8px 0 0;
		color: var(--color-muted);
	}
	.empty {
		margin: 0;
		color: var(--color-muted);
	}
</style>
