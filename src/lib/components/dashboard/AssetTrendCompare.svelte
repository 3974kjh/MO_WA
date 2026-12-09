<script lang="ts">
	/**
	 * B5 홈 '전체 자산 추이' 지연 청크: 기본은 기존 추이 차트, '코스피와 비교'를 누르면 같은 자리에서 비교 차트로 바뀐다.
	 * 비교 차트는 또 다른 지연 청크라(처음 누를 때 받음) 홈 첫 번들·첫 응답은 그대로다.
	 */
	import type { Component } from 'svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import PerfFail from './PerfFail.svelte';
	import AssetTrendChart from './AssetTrendChart.svelte';
	import { lazyImport } from '$lib/lazyImport';
	import type { TrendPoint } from '$lib/dashboard/assetTrend';

	let { points }: { points: readonly TrendPoint[] } = $props();

	const benchChunk = lazyImport(() => import('./BenchmarkCompare.svelte'));
	type Mode = 'asset' | 'bench';
	let mode = $state<Mode>('asset');
	let load = $state<() => Promise<{ default: Component }>>(() => benchChunk.load());
	const retry = () => (load = () => benchChunk.load());
	const OPTIONS: { value: Mode; label: string }[] = [
		{ value: 'asset', label: '내 자산' },
		{ value: 'bench', label: '코스피와 비교' }
	];
</script>

<div class="cmp">
	<div class="mode">
		<SegmentedControl
			options={OPTIONS}
			value={mode}
			onchange={(v) => (mode = v)}
			ariaLabel="자산 추이 보기"
		/>
	</div>
	{#key mode}
		<div class="body mw-panel-in">
			{#if mode === 'asset'}
				<AssetTrendChart {points} />
			{:else}
				{#await load()}
					<div class="wait" aria-busy="true"></div>
				{:then { default: Bench }}
					<Bench />
				{:catch}
					<div class="wait">
						<PerfFail message="코스피 비교를 불러오지 못했어요." onretry={retry} />
					</div>
				{/await}
			{/if}
		</div>
	{/key}
</div>

<style>
	.cmp {
		display: block;
		min-width: 0;
	}
	.mode {
		display: flex;
		justify-content: flex-end;
		margin-bottom: 10px;
	}
	.wait {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 276px;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
	}
</style>
