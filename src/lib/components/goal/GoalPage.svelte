<script lang="ts">
	/**
	 * 목표 전략(/goal) 화면 — G1 뼈대(계획서 goal-strategy-plan.md §2 G1).
	 * 읽기·쓰기 없음. 큰 숫자 칸 3개와 차트·비교 자리는 '데이터 준비 중'으로만 둔다(근거 없는 숫자 금지).
	 * 각 카드의 ?는 ExplainOverlay(재사용)로 카드 위에 설명을 겹친다. 하단 면책 문구는 고정.
	 * dev 확인 경로(/dev/goal)와 같은 컴포넌트를 쓴다.
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import ExplainOverlay from '$lib/components/ui/ExplainOverlay.svelte';
	import { GOAL_DISCLAIMER, GOAL_KPIS, GOAL_PENDING, GOAL_SECTIONS } from './copy';
</script>

{#snippet lines(items: readonly string[])}
	{#each items as t, i (i)}<p>{t}</p>{/each}
{/snippet}

<section class="goal" data-testid="goal-page">
	<Card>
		<p class="lead">
			잃으면 안 되는 선을 먼저 정하고, 그 안에서 목표에 닿을 가능성이 가장 높은 전략을 찾아요.
		</p>
		<p class="muted">
			수익률은 시장이 정하고, 손실 한도와 비용은 내가 정해요. 목표와 금액을 넣는 계산기는 다음
			단계에서 열려요.
		</p>
	</Card>

	<ul class="kpis" aria-label="핵심 숫자">
		{#each GOAL_KPIS as k (k.key)}
			<li data-testid="goal-kpi-{k.key}">
				<ExplainOverlay title={k.explainTitle} label="{k.label} 설명 보기">
					{#snippet explain()}{@render lines(k.explain)}{/snippet}
					<div class="kpi">
						<div class="kpi-label">{k.label}</div>
						<div class="kpi-value" data-testid="goal-kpi-value">{GOAL_PENDING}</div>
						<div class="kpi-foot">{k.foot}</div>
					</div>
				</ExplainOverlay>
			</li>
		{/each}
	</ul>

	{#each [GOAL_SECTIONS.fan, GOAL_SECTIONS.strategy] as s (s.title)}
		<ExplainOverlay title={s.explainTitle} label="{s.title} 설명 보기">
			{#snippet explain()}{@render lines(s.explain)}{/snippet}
			<Card title={s.title}>
				<div class="slot">
					<p class="slot-state">{GOAL_PENDING}</p>
					<p class="muted">{s.desc}</p>
				</div>
			</Card>
		</ExplainOverlay>
	{/each}

	<p class="disclaimer" data-testid="goal-disclaimer">{GOAL_DISCLAIMER}</p>
</section>

<style>
	.goal {
		display: flex;
		flex-direction: column;
		gap: 12px;
		max-width: var(--size-content);
	}
	.lead {
		font-size: var(--text-md);
		font-weight: 600;
		line-height: 1.55;
		letter-spacing: -0.01em;
	}
	.muted {
		margin-top: 6px;
		font-size: var(--text-sm);
		line-height: 1.6;
		color: var(--color-muted);
	}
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
		background: var(--color-surface);
		border: 1px solid var(--color-card-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-card);
		padding: 14px 48px 14px 16px;
	}
	.kpis li,
	.kpis li > :global(.explain-host) {
		height: 100%;
	}
	.kpi-label {
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--color-muted);
	}
	.kpi-value {
		margin-top: 6px;
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--color-subtle);
		letter-spacing: -0.01em;
	}
	.kpi-foot {
		margin-top: 6px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	/* Card 제목 줄이 ? 버튼과 겹치지 않게 */
	.goal :global(.explain-host .card-head) {
		padding-right: 40px;
	}
	.slot {
		border: 1px dashed var(--color-line);
		border-radius: var(--radius-sm);
		padding: 20px 16px;
		text-align: center;
	}
	.slot-state {
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-subtle);
	}
	/* 면책 문구: 스크롤해도 화면 아래에 붙어 있다(모바일은 하단 탭 위) */
	.disclaimer {
		position: sticky;
		bottom: 8px;
		z-index: 30;
		margin-top: 4px;
		padding: 10px 14px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
		text-align: center;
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
		}
		.kpi-foot {
			grid-area: foot;
			margin-top: 4px;
		}
		.disclaimer {
			/* 하단 탭은 위 테두리 1px을 더 차지한다 → 탭 윗선과 면책 문구 사이가 정확히 8px */
			bottom: calc(var(--size-tabbar) + 1px + var(--inset-b) + 8px);
		}
	}
</style>
