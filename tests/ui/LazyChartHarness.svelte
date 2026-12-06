<script lang="ts">
	/** LazyChart.svelte.spec.ts 전용: 칸 폭을 정해 두고 LazyChart를 그린다. */
	import LazyChart from '$lib/components/charts/LazyChart.svelte';

	let {
		load,
		width = 600,
		onretry
	}: {
		load: () => Promise<{ default: import('svelte').Component<any> }>; // eslint-disable-line @typescript-eslint/no-explicit-any
		width?: number;
		onretry?: () => void;
	} = $props();
</script>

<div data-testid="host" style="width:{width}px">
	<LazyChart {load} {onretry} height={260} props={{ labels: ['a'], series: [] }} />
</div>
