<script lang="ts">
	/**
	 * 스트리밍 카드 실패 안내의 [다시 시도] — 보조 버튼(1px line-strong 테두리 + surface 배경 + rotate-cw 16).
	 * 높이 40(<640 44), 최소 폭 64. 색은 토큰만(다크는 토큰이 바꾼다).
	 */
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import Icon from '$lib/components/ui/Icon.svelte';

	let { onretry, testid }: { onretry: () => void; testid?: string } = $props();
</script>

<button type="button" class="retry btn" data-testid={testid} onclick={onretry}
	><Icon icon={RotateCw} size={16} />다시 시도</button
>

<style>
	.retry {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 40px;
		min-width: 64px;
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
		color: var(--color-text);
	}
	.retry:hover {
		background: var(--color-surface-2);
	}
	@media (max-width: 639px) {
		.retry {
			min-height: 44px;
		}
	}
</style>
