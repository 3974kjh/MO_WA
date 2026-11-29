<script lang="ts">
	/**
	 * 스트리밍 카드 하나가 실패했을 때 그 자리 안의 안내: 'OOO을(를) 불러오지 못했어요.'(15px) + [다시 시도](보조 버튼).
	 * 자리 높이는 부모(스켈레톤과 같은 높이)가 잡는다.
	 */
	import RetryButton from './RetryButton.svelte';

	let { message, onretry }: { message: string; onretry: () => void } = $props();
</script>

<div class="block-fail" role="alert">
	<p class="msg">{message}</p>
	<RetryButton {onretry} />
</div>

<style>
	.block-fail {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		flex: 1;
		width: 100%;
		text-align: center;
	}
	.msg {
		margin: 0;
		font-size: var(--text-base);
		line-height: var(--text-base--line-height);
		color: var(--color-text);
	}
</style>
