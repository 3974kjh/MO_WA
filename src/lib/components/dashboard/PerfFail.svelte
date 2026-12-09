<script lang="ts">
	/**
	 * B5 성과 지연 청크 전용 '불러오지 못했어요' + [다시 시도]. BlockFail은 홈이 동기로 쓰므로, 지연 청크가 같이 쓰면
	 * 번들러가 BlockFail을 따로 떼어 홈 첫 로드가 늘어난다(크기 가드). 그래서 지연 청크끼리만 쓰는 작은 조각을 따로 둔다.
	 */
	let { message, onretry }: { message: string; onretry: () => void } = $props();
</script>

<div class="fail" role="alert">
	<p class="msg">{message}</p>
	<button type="button" class="retry btn" onclick={onretry}>다시 시도</button>
</div>

<style>
	.fail {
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
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
		color: var(--color-text);
	}
	.retry:hover {
		background: var(--color-surface-2);
	}
</style>
