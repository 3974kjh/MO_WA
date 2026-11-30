<script lang="ts">
	/** B-4 근거(접힘): <details> 기본 접힘, 요약 줄 44. 평문 문단만(줄바꿈 보존) — 마크다운·HTML 렌더 없음. */
	import type { StockProfilePayload } from '$lib/stocks/profile';

	let { rationale }: { rationale: StockProfilePayload['rationale'] } = $props();
	let count = $derived(rationale.reduce((n, r) => n + r.paragraphs.length, 0));
</script>

<details class="rz">
	<summary>근거 보기 · {count}개 항목</summary>
	{#if rationale.length === 0}
		<p class="empty text-sm">이번 리포트에는 근거가 없어요</p>
	{/if}
	{#each rationale as r, i (i)}
		<h3 class="text-md">{r.heading}</h3>
		{#each r.paragraphs as p, j (j)}<p class="para">{p}</p>{/each}
	{/each}
</details>

<style>
	.rz summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
		font-weight: 600;
	}
	h3 {
		margin: 12px 0 4px;
		font-weight: 600;
	}
	.para {
		margin: 0 0 8px;
		white-space: pre-line;
		line-height: 1.6;
	}
	.empty {
		color: var(--color-muted);
	}
</style>
