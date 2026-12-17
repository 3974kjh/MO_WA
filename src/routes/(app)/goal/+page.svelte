<script lang="ts">
	/** 목표 전략(G4). 화면은 GoalPage가 그린다(dev 확인 경로와 공유). 서버는 보유 종목만 준다. */
	import GoalPage from '$lib/components/goal/GoalPage.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>목표 전략 · MO_WA</title></svelte:head>

<GoalPage holdings={data.holdings} holdingsError={data.holdingsError} returns={data.returns} />
