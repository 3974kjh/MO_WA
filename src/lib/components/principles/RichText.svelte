<script lang="ts">
	/**
	 * `**굵게**`만 살려 글자로 그린다(HTML 해석 없음). 요약·계획서 정리 문장용.
	 * t482: 굵은 글자는 강조색, 글 속 오르내림 값(+1.2%·−5%·▲▼)은 빨강·파랑.
	 */
	import { boldParts } from '$lib/principles/doc';
	import { splitUpDown } from '$lib/format/updown';

	let { text }: { text: string } = $props();
</script>

{#snippet ud(t: string)}{#each splitUpDown(t) as q, j (j)}{#if q.dir}<span class="mw-{q.dir} ud"
				>{q.text}</span
			>{:else}{q.text}{/if}{/each}{/snippet}

{#each boldParts(text) as p, i (i)}{#if p.b}<strong class="rt-b">{@render ud(p.t)}</strong
		>{:else}{@render ud(p.t)}{/if}{/each}

<style>
	.rt-b {
		font-weight: 700;
		color: var(--color-emph);
	}
	.ud {
		font-weight: 700;
	}
</style>
