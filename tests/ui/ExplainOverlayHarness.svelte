<script lang="ts">
	/** ExplainOverlay 확인용: 설명 두 개 + 바깥 버튼. 두 번째 카드 아래 칸으로 겹침(z-index) 확인 */
	import ExplainOverlay from '$lib/components/ui/ExplainOverlay.svelte';
</script>

<div style="display:flex;flex-direction:column;gap:12px;width:360px">
	<ExplainOverlay title="첫 설명" label="첫 카드 설명 보기">
		{#snippet explain()}<p>첫 본문</p>
			<p>둘째 줄</p>
			<p>셋째 줄</p>
			<p>넷째 줄</p>{/snippet}
		<div data-testid="card-a" style="height:60px;padding:12px">카드 A</div>
	</ExplainOverlay>
	<ExplainOverlay title="둘째 설명">
		{#snippet explain()}<p>둘째 본문</p>{/snippet}
		<div data-testid="card-b" style="height:60px;padding:12px">카드 B</div>
	</ExplainOverlay>
	<button type="button" data-testid="outside">바깥</button>
</div>
