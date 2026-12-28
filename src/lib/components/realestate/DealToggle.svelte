<script lang="ts">
	/**
	 * re-deal-type: 관심 단지·지도 탭의 '매매 / 전세' 전환. 링크라서 주소(?deal=jeonse)·새로고침·뒤로 가기에 그대로 남는다.
	 * 기본은 매매(주소에 deal 없음).
	 */
	import type { RealestateDeal } from '$lib/realestate/view';

	let {
		deal,
		saleHref,
		jeonseHref
	}: {
		deal: RealestateDeal;
		saleHref: string;
		jeonseHref: string;
	} = $props();
</script>

<nav class="deal" aria-label="거래유형" data-testid="deal-toggle">
	<!-- eslint-disable svelte/no-navigation-without-resolve -- 주소는 호출한 쪽이 resolve()로 만든 부동산 주소에 쿼리만 붙인 것 -->
	<a href={saleHref} aria-current={deal === 'sale' ? 'true' : undefined} data-sveltekit-noscroll
		>매매</a
	>
	<a href={jeonseHref} aria-current={deal === 'jeonse' ? 'true' : undefined} data-sveltekit-noscroll
		>전세</a
	>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
</nav>

<style>
	.deal {
		display: inline-flex;
		gap: 2px;
		padding: 3px;
		margin-bottom: 12px;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
	}
	a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		min-width: 72px;
		padding: 0 16px;
		border-radius: calc(var(--radius-sm) - 1px);
		color: var(--color-muted);
		font-weight: 500;
		font-size: var(--text-sm);
		text-decoration: none;
	}
	a[aria-current='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	a[aria-current='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	a:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
</style>
