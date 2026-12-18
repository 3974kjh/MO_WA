<script lang="ts">
	/** 목표 전략(G4·G8). 화면은 GoalPage가 그린다(dev 확인 경로와 공유). 서버는 보유 종목과 과거 시계열(있을 때만)을 준다. */
	import GoalPage from '$lib/components/goal/GoalPage.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>목표 전략 · MO_WA</title></svelte:head>

<GoalPage
	holdings={data.holdings}
	holdingsError={data.holdingsError}
	series={data.returnSeries}
	savedPlan={data.savedPlan}
	savedPlans={data.savedPlans}
	planError={data.planError}
	thesis={data.thesis}
	today={data.today}
	useDefaults={true}
/>
