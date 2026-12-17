<script lang="ts">
	/** /dev/goal — 목표 전략 화면을 AppShell 안에서 그린다(로그인·DB 없음, 운영 빌드 404) */
	import AppShell from '$lib/components/layout/AppShell.svelte';
	import GoalPage from '$lib/components/goal/GoalPage.svelte';
</script>

<svelte:head><title>목표 전략 (dev)</title></svelte:head>

<AppShell current="goal" pendingCount={0} userEmail="owner@example.com" title="목표 전략">
	<GoalPage />
</AppShell>
