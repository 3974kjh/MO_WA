<script lang="ts">
	/** IP-1 투자 원칙(읽기 전용, handoff §27). 화면은 PrinciplesPage가 그린다(dev 시안 경로와 공유). */
	import PrinciplesPage from '$lib/components/principles/PrinciplesPage.svelte';

	let { data } = $props();
</script>

<svelte:head><title>투자 원칙 · MO_WA</title></svelte:head>

<PrinciplesPage {data} />
