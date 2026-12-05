<script lang="ts">
	/** t482: 글 한 줄 — 글 속 오르내림 값(+1.83%·−5.01%·▲▼)만 빨강·파랑 굵게, 나머지는 그대로(HTML 해석 없음) */
	import { splitUpDown } from '$lib/format/updown';

	let { text }: { text: string } = $props();
	let parts = $derived(splitUpDown(text));
</script>

{#each parts as p, i (i)}{#if p.dir}<span class="mw-{p.dir} ud">{p.text}</span
		>{:else}{p.text}{/if}{/each}

<style>
	.ud {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
</style>
