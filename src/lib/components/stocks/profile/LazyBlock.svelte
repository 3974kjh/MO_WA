<script lang="ts">
	/**
	 * 종목 리포트 차트 지연 자리(높이 고정 → 레이아웃 흔들림 0). 실패하면 같은 칸 안에서 안내 + 새로고침.
	 * load는 lazyImport().load 같은 재호출 가능한 로더.
	 */
	import type { Component } from 'svelte';
	import ChartFailBody from '$lib/components/charts/ChartFailBody.svelte';

	let {
		load,
		height,
		props = {}
	}: {
		load: () => Promise<{ default: Component<any> }>; // eslint-disable-line @typescript-eslint/no-explicit-any
		height: number;
		props?: Record<string, unknown>;
	} = $props();
</script>

{#await load()}
	<div class="slot" style:min-height="{height}px" aria-busy="true"></div>
{:then { default: Comp }}
	<Comp {...props} />
{:catch}
	<div class="slot failed" style:min-height="{height}px"><ChartFailBody /></div>
{/await}

<style>
	.slot {
		border-radius: 8px;
		background: var(--color-surface-2);
	}
	.failed {
		display: flex;
		flex-direction: column;
		gap: 8px;
		align-items: center;
		justify-content: center;
	}
</style>
