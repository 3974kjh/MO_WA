<script lang="ts">
	/** B-4 출처·면책: 카드 아님, 회색 13px 문단. 대시보드 링크는 앱 고정 주소 + 검증된 코드(송신 값 아님). */
	import { dashboardHref, kstStamp, type StockProfilePayload } from '$lib/stocks/profile';

	let {
		sources,
		generatedAt,
		ticker
	}: { sources: StockProfilePayload['sources']; generatedAt: string; ticker: string } = $props();
	let href = $derived(dashboardHref(ticker));
</script>

<footer class="src">
	<p>
		출처: finance-manager 대시보드 · {kstStamp(generatedAt) ?? '—'} 갱신
		{#if href}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 외부 고정 주소 -->
			· <a {href} target="_blank" rel="noopener noreferrer">대시보드에서 보기 ›</a>
		{/if}
	</p>
	{#if sources.length}
		<ul>
			{#each sources as s, i (i)}
				<li>
					{#if s.url}
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 외부 https 링크(서버 검증) -->
						<a href={s.url} target="_blank" rel="noopener noreferrer nofollow">{s.label}</a>
					{:else}{s.label}{/if}{#if s.publisher}
						· {s.publisher}{/if}
				</li>
			{/each}
		</ul>
	{/if}
	<p>투자 판단의 참고 자료이며 수익을 보장하지 않아요.</p>
</footer>

<style>
	.src {
		color: var(--color-subtle);
		font-size: var(--text-xs);
		line-height: 1.6;
	}
	p {
		margin: 4px 0;
	}
	ul {
		margin: 4px 0;
		padding-left: 18px;
	}
	a {
		color: var(--color-muted);
	}
</style>
