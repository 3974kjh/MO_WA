<script lang="ts">
	/** 핵심 숫자 3칸. 값이 없으면 이유(입력 필요·과거 데이터 준비 중)를 그대로 보여 준다. */
	import ExplainOverlay from '$lib/components/ui/ExplainOverlay.svelte';
	import type { GoalView } from '$lib/goal/view';
	import { GOAL_KPIS } from './copy';

	let { kpi }: { kpi: GoalView['kpi'] } = $props();
</script>

{#snippet lines(items: readonly string[])}
	{#each items as t, i (i)}<p>{t}</p>{/each}
{/snippet}

<ul class="kpis" aria-label="핵심 숫자">
	{#each GOAL_KPIS as k (k.key)}
		{@const c = kpi[k.key]}
		<li data-testid="goal-kpi-{k.key}" data-state={c.state}>
			<ExplainOverlay title={k.explainTitle} label="{k.label} 설명 보기">
				{#snippet explain()}{@render lines(k.explain)}{/snippet}
				<div class="kpi">
					<div class="kpi-label">{k.label}</div>
					<div
						class="kpi-value"
						class:muted={c.state !== 'value'}
						class:down={c.tone === 'down'}
						class:up={c.tone === 'up'}
						data-testid="goal-kpi-value"
					>
						{c.text}
					</div>
					<div class="kpi-foot">{c.foot || k.foot}</div>
				</div>
			</ExplainOverlay>
		</li>
	{/each}
</ul>

<style>
	.kpis {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.kpi {
		height: 100%;
		box-sizing: border-box;
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		padding: 14px 48px 14px 16px;
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.kpis li,
	.kpis li > :global(.explain-host) {
		height: 100%;
	}
	.kpi-label {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--mw-title);
	}
	.kpi-value {
		margin-top: 6px;
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--color-text);
		letter-spacing: -0.01em;
		font-variant-numeric: tabular-nums;
	}
	.kpi-value.muted {
		font-size: var(--text-base);
		color: var(--color-subtle);
	}
	.kpi-value.down {
		color: var(--color-down);
	}
	.kpi-value.up {
		color: var(--color-up);
	}
	.kpi-foot {
		margin-top: 6px;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-subtle);
	}
	@media (max-width: 639px) {
		.kpis {
			grid-template-columns: minmax(0, 1fr);
			gap: 8px;
		}
		.kpi {
			padding: 12px 48px 12px 14px;
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: 'label value' 'foot foot';
			align-items: center;
			column-gap: 8px;
		}
		.kpi-label {
			grid-area: label;
		}
		.kpi-value {
			grid-area: value;
			margin-top: 0;
			font-size: var(--text-base);
			text-align: right;
		}
		.kpi-foot {
			grid-area: foot;
			margin-top: 4px;
		}
	}
</style>
