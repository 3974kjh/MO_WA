<script lang="ts">
	/** OverflowChips.svelte.spec.ts 전용: 줄 폭을 고정한 상자 안의 필터 줄(+ 고른 값 표시). */
	import OverflowChips from '$lib/components/ui/OverflowChips.svelte';
	import TagRow from '$lib/components/ui/TagRow.svelte';

	let {
		width = 360,
		labels = [
			'전체',
			'daily_brief',
			'수급표',
			'weekly_report',
			'R-FMT-14',
			'증안펀드',
			'48주차',
			'FOMC'
		],
		initial = '',
		tags = null
	}: { width?: number; labels?: string[]; initial?: string; tags?: string[] | null } = $props();

	// svelte-ignore state_referenced_locally
	let value = $state(initial);
	const items = $derived(labels.map((l, i) => ({ id: i === 0 ? '' : l, label: l })));
	let picked = $state<string[]>([]);
</script>

<div class="box" style="width:{width}px">
	{#if tags}
		<TagRow {tags} />
	{:else}
		<OverflowChips
			label="태그 필터"
			{items}
			{value}
			onchange={(id) => {
				value = id;
				picked.push(id);
			}}
		/>
	{/if}
</div>
<output data-testid="value">{value}</output>
<output data-testid="picked">{picked.join('|')}</output>
