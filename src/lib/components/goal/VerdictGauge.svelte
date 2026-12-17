<script lang="ts">
	/**
	 * 판정 막대(현실적·도전적·비현실적). 과거 데이터가 없으면 어느 칸도 켜지 않고 회색으로 이유만 말한다(근거 없는 등급 금지).
	 * 색 없이 글자·굵기·윤곽으로 구분한다(빨강·파랑은 오름·내림 전용).
	 */
	import type { Verdict } from '$lib/goal/verdict';
	import { VERDICT_HOLD_REASON, VERDICT_LABEL, VERDICT_PENDING_TEXT } from './copy';

	let { verdict }: { verdict: Verdict | null } = $props();

	const STEPS = ['realistic', 'challenging', 'unrealistic'] as const;
	const kind = $derived(verdict?.kind ?? 'pending');
	const active = $derived(STEPS.find((s) => s === kind) ?? null);
	const headline = $derived(
		kind === 'pending'
			? VERDICT_PENDING_TEXT
			: kind === 'hold'
				? '판단 보류 · ' +
					((verdict?.reasons ?? []).map((r) => VERDICT_HOLD_REASON[r] ?? null).filter(Boolean)[0] ??
						'과거 데이터 조건을 채우지 못했어요')
				: VERDICT_LABEL[kind]
	);
</script>

<div class="verdict" data-testid="goal-verdict" data-kind={kind}>
	<div class="track" role="img" aria-label="판정: {headline}">
		{#each STEPS as s (s)}
			<span class="seg" class:on={active === s}>{VERDICT_LABEL[s]}</span>
		{/each}
	</div>
	<p class="head" class:gray={active === null}>{headline}</p>
	{#if verdict && active && !verdict.costsIncluded}
		<p class="foot">수수료·세금 전 수익률로 비교한 값이에요.</p>
	{/if}
	{#if verdict && active && verdict.thresholds}
		<p class="foot">과거 같은 길이 구간 기준이에요. 보장은 아니에요.</p>
	{/if}
</div>

<style>
	.verdict {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.track {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}
	.seg {
		padding: 8px 6px;
		text-align: center;
		font-size: var(--text-sm);
		color: var(--color-subtle);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
	}
	.seg.on {
		color: var(--color-text);
		font-weight: 700;
		border-color: var(--color-accent);
		box-shadow: inset 0 0 0 1px var(--color-accent);
		background: var(--color-accent-soft);
	}
	.head {
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-text);
	}
	.head.gray {
		color: var(--color-subtle);
	}
	.foot {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
</style>
