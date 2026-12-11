<script lang="ts">
	/** 처음부터 열린 채 붙는 시트({#if}) — 지도 정보 시트(MapTab)와 같은 방식. 닫기 전환 횟수 측정용 */
	import Sheet from '$lib/components/ui/Sheet.svelte';

	/** ignoreClose: 닫기 요청을 받아도 부모가 바로 닫지 않는다(B18 L3 — 낡은 닫힘 위치 시험) */
	let { ignoreClose = false }: { ignoreClose?: boolean } = $props();
	let on = $state(false);
</script>

<button type="button" data-testid="if-opener" onclick={() => (on = true)}>열기</button>
<button type="button" data-testid="if-remove" onclick={() => (on = false)}>바깥에서 제거</button>
{#if on}
	<Sheet open onclose={() => (on = ignoreClose ? on : false)} title="정보" variant="bottom">
		<p>본문</p>
	</Sheet>
{/if}
