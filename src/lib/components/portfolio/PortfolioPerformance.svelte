<script lang="ts">
	/**
	 * B5 포트폴리오 '성과' 카드의 지연 청크: 실현손익 ↔ 코스피와 비교. 포트폴리오 첫 응답·첫 번들에 넣지 않고,
	 * 카드가 열릴 때 이 청크를 받고, 고른 탭의 데이터만 한 번 읽는다(탭 바꿀 때마다 다시 읽지 않고 한 번 열면 유지).
	 */
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import RealizedPnl from './RealizedPnl.svelte';
	import BenchmarkCompare from '$lib/components/dashboard/BenchmarkCompare.svelte';

	let { fetchFn = undefined }: { fetchFn?: typeof fetch } = $props();

	type Tab = 'realized' | 'bench';
	let tab = $state<Tab>('realized');
	let benchOpened = $state(false);
	const OPTIONS: { value: Tab; label: string }[] = [
		{ value: 'realized', label: '실현손익' },
		{ value: 'bench', label: '코스피와 비교' }
	];
	function pick(v: Tab) {
		tab = v;
		if (v === 'bench') benchOpened = true;
	}
</script>

<div class="perf">
	<div class="tabs">
		<SegmentedControl options={OPTIONS} value={tab} onchange={pick} ariaLabel="성과 보기" />
	</div>
	<div class="pane mw-panel-in" hidden={tab !== 'realized'}>
		<RealizedPnl {fetchFn} />
	</div>
	{#if benchOpened}
		<div class="pane mw-panel-in" hidden={tab !== 'bench'}>
			<BenchmarkCompare {fetchFn} />
		</div>
	{/if}
</div>

<style>
	.perf {
		display: block;
		min-width: 0;
	}
	.tabs {
		display: flex;
		margin-bottom: 14px;
	}
	.pane[hidden] {
		display: none;
	}
</style>
