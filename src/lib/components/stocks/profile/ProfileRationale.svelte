<script lang="ts">
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	/**
	 * B-4 근거(접힘). 평문 문단만(줄바꿈 보존) — 마크다운·HTML 렌더 없음.
	 * R-3(§28-R1): 요약 줄 전체가 버튼(aria-expanded·aria-controls), 오른쪽 chevron-down(1.8, 열리면 180°,
	 * reduced-motion이면 즉시), hover surface-2, 높이 44 이상.
	 */
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { StockProfilePayload } from '$lib/stocks/profile';

	let { rationale }: { rationale: StockProfilePayload['rationale'] } = $props();
	let count = $derived(rationale.reduce((n, r) => n + r.paragraphs.length, 0));
	let open = $state(false);
	const uid = $props.id();
	const id = `rz-${uid}`;
</script>

<div class="rz">
	<button
		type="button"
		class="sum"
		aria-expanded={open}
		aria-controls={id}
		data-testid="rationale-toggle"
		onclick={() => (open = !open)}
	>
		<span>근거 보기 · {count}개 항목</span>
		<span class="chev" class:open><Icon icon={ChevronDown} size={20} /></span>
	</button>
	<div {id} class="body" hidden={!open}>
		{#if rationale.length === 0}
			<p class="empty text-sm">이번 리포트에는 근거가 없어요</p>
		{/if}
		{#each rationale as r, i (i)}
			<h3 class="text-md">{r.heading}</h3>
			{#each r.paragraphs as p, j (j)}<p class="para"><UpDownText text={p} /></p>{/each}
		{/each}
	</div>
</div>

<style>
	.sum {
		display: flex;
		gap: 8px;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		min-height: 44px;
		margin: 0;
		padding: 0 8px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}
	.sum:hover {
		background: var(--color-surface-2);
	}
	.sum:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.chev {
		display: inline-flex;
		color: var(--color-muted);
		transition: transform 0.15s ease;
	}
	.chev.open {
		transform: rotate(180deg);
	}
	@media (prefers-reduced-motion: reduce) {
		.chev {
			transition: none;
		}
	}
	.body {
		padding: 0 8px;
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
