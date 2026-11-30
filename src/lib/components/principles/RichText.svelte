<script lang="ts">
	/** `**굵게**`만 살려 글자로 그린다(HTML 해석 없음). 요약·계획서 정리 문장용 */
	import { boldParts } from '$lib/principles/doc';

	let { text }: { text: string } = $props();
</script>

{#each boldParts(text) as p, i (i)}{#if p.b}<strong>{p.t}</strong>{:else}{p.t}{/if}{/each}
