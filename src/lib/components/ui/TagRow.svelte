<script lang="ts">
	/**
	 * §29-5 목록 카드 안 태그 한 줄 + '+N'(누를 수 없는 표시 — 카드 전체가 <a>라 안에 버튼을 둘 수 없다).
	 * 높이 26 고정이라 카드 높이가 들쭉날쭉하지 않다. 폭 측정·+N은 OverflowChips와 같은 지연 액션이 붙인다(승격 없음).
	 * 측정 전(SSR)에는 줄바꿈 + 한 줄 높이로 자른 모양이라 첫 줄에 통째로 들어가는 태그만 보인다.
	 */
	import { overflowFit } from '$lib/actions/overflowFit';
	import Tag from './Tag.svelte';

	let { tags }: { tags: string[] } = $props();
</script>

<span class="tr" use:overflowFit={{ tags }}>
	{#each tags as t (t)}<Tag title={t}>{t}</Tag>{/each}
</span>

<style>
	.tr {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		height: 26px;
		width: 100%;
		min-width: 0;
		overflow: hidden;
	}
</style>
