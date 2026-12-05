<script lang="ts">
	/** t485 일지 상세 이전·다음·위치 줄. 모달·패널 본문 아래 고정 칸(위 1px 구분선)에 둔다 */
	let {
		position,
		prev,
		next,
		onprev,
		onnext
	}: {
		position: string | null;
		prev: string | null;
		next: string | null;
		onprev: () => void;
		onnext: () => void;
	} = $props();
</script>

<div class="jnav" data-testid="journal-nav">
	<button
		type="button"
		class="btn text-muted btn-sm hover:preset-tonal"
		disabled={!prev}
		aria-label="이전 일지"
		onclick={onprev}>‹ 이전</button
	>
	{#if position}<span class="pos num" data-testid="journal-position">{position}</span>{/if}
	<button
		type="button"
		class="btn text-muted btn-sm hover:preset-tonal"
		disabled={!next}
		aria-label="다음 일지"
		onclick={onnext}>다음 ›</button
	>
</div>

<style>
	.jnav {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		width: 100%;
	}
	.pos {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-label);
	}
</style>
