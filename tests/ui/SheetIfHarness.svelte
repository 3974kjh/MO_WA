<script lang="ts">
	/** 처음부터 열린 채 붙는 시트({#if}) — 지도 정보 시트(MapTab)와 같은 방식. 닫기 전환 횟수 측정용 */
	import Sheet from '$lib/components/ui/Sheet.svelte';

	let on = $state(false);
</script>

<button type="button" data-testid="if-opener" onclick={() => (on = true)}>열기</button>
{#if on}
	<Sheet open onclose={() => (on = false)} title="정보" variant="bottom">
		<p>본문</p>
	</Sheet>
{/if}
