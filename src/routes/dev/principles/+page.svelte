<script lang="ts">
	/** /dev/principles — 투자 원칙 화면을 AppShell 안에서 픽스처로 그린다(운영 404) */
	import AppShell from '$lib/components/layout/AppShell.svelte';
	import PrinciplesPage from '$lib/components/principles/PrinciplesPage.svelte';

	let { data } = $props();
</script>

<svelte:head><title>투자 원칙 (dev)</title></svelte:head>

<AppShell current="rules" pendingCount={2} userEmail="owner@example.com" title="투자 원칙">
	<PrinciplesPage {data} base="/dev/principles" />
</AppShell>
