<script lang="ts">
	/**
	 * 스트리밍 카드 하나가 실패했을 때 그 자리 안의 안내: 'OOO을(를) 불러오지 못했어요.'(15px) + [다시 시도] ghost.
	 * 버튼 높이 40(<640 44). 자리 높이는 부모(스켈레톤과 같은 min-height)가 잡는다.
	 */
	let { message, onretry }: { message: string; onretry: () => void } = $props();
</script>

<div class="block-fail" role="alert">
	<p class="msg">{message}</p>
	<button type="button" class="retry btn text-muted hover:preset-tonal" onclick={onretry}
		>다시 시도</button
	>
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
	.retry {
		min-height: 40px;
		min-width: 64px;
	}
	@media (max-width: 639px) {
		.retry {
			min-height: 44px;
		}
	}
</style>
