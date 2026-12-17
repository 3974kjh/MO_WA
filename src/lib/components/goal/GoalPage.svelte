<script lang="ts">
	/**
	 * 목표 전략(/goal) 화면 — G4 입력 폼 + 결과(가정 기준).
	 * 계산은 모두 브라우저에서 한다(buildGoalView). 서버는 보유 종목(읽기)만 준다.
	 * G8: 과거 시계열(props.series)이 준비되면 확률·경로를 웹 워커로 계산해 바꾼다(sim/client.ts). 없거나 비면 '과거 데이터 준비 중' 그대로.
	 * dev 확인 경로(/dev/goal)와 같은 컴포넌트를 쓴다(props 없이도 열린다).
	 */
	import Banner from '$lib/components/ui/Banner.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import ExplainOverlay from '$lib/components/ui/ExplainOverlay.svelte';
	import { EMPTY_FORM, type GoalFormRaw } from '$lib/goal/form';
	import { kstDateOf } from '$lib/goal/math';
	import { buildGoalView, type GoalSeriesState, type HoldingChoice } from '$lib/goal/view';
	import { computeHistory } from '$lib/goal/sim/client';
	import type { HistoryRun } from '$lib/goal/sim/engine';
	import HistorySource from './HistorySource.svelte';
	import CostWaterfall from './CostWaterfall.svelte';
	import FanChart from './FanChart.svelte';
	import GoalForm from './GoalForm.svelte';
	import KpiRow from './KpiRow.svelte';
	import StrategyTable from './StrategyTable.svelte';
	import VerdictGauge from './VerdictGauge.svelte';
	import { GOAL_DISCLAIMER, GOAL_SECTIONS } from './copy';

	let {
		holdings = [],
		holdingsError = null,
		series = { status: 'unavailable' },
		today = kstDateOf(new Date())
	}: {
		holdings?: readonly HoldingChoice[];
		holdingsError?: string | null;
		series?: GoalSeriesState;
		today?: string;
	} = $props();

	let form = $state<GoalFormRaw>({ ...EMPTY_FORM });
	/** 입력이 멈춘 뒤에 계산한다(칸마다 계산하면 폰에서 입력이 끊긴다) */
	let committed = $state<GoalFormRaw>({ ...EMPTY_FORM });
	$effect(() => {
		// 값만 얕게 복사한다(칸은 모두 문자열·불리언). $state.snapshot은 홈까지 나눠 쓰는 런타임 묶음을 키운다.
		const snap: GoalFormRaw = { ...form };
		const t = setTimeout(() => (committed = snap), 200);
		return () => clearTimeout(t);
	});

	/** 워커 결과(큰 배열이라 깊은 반응형으로 감싸지 않는다) */
	let run = $state.raw<HistoryRun | null>(null);
	const view = $derived(buildGoalView({ raw: committed, today, holdings, series, run }));
	$effect(() => {
		const req = view.historyRequest;
		if (!req || run?.key === req.key) return;
		let live = true;
		computeHistory(req).then((r) => {
			if (live) run = r;
		});
		return () => {
			live = false;
		};
	});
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
			수익률은 시장이 정하고, 손실 한도와 비용은 내가 정해요. 목표와 금액을 넣으면 필요한 수익률을
			계산해요.
		</p>
	</Card>

	{#if holdingsError}<Banner tone="info">{holdingsError} 보유 종목 채움 제안은 쓸 수 없어요.</Banner
		>{/if}

	<GoalForm bind:form {holdings} {today} {view} />

	<KpiRow kpi={view.kpi} />

	{#if view.status === 'ok'}
		<Card title="이 목표는 현실적일까요?">
			<VerdictGauge verdict={view.verdict} />
			{#if view.monthlyNeed}
				<p class="need" data-testid="goal-monthly-need">
					<span>필요 월 적립</span>
					<strong>{view.monthlyNeed.text}</strong>
					<small>{view.monthlyNeed.foot}</small>
				</p>
			{/if}
		</Card>
	{/if}

	{#if view.warnings.length > 0}
		<div class="warns" data-testid="goal-warnings">
			{#each view.warnings as w (w.code)}
				<Banner tone={w.severity === 'block' ? 'err' : w.severity === 'warn' ? 'warn' : 'info'}
					>{w.message}</Banner
				>
			{/each}
		</div>
	{/if}

	{#if view.problem}<Banner tone="warn">{view.problem}</Banner>{/if}

	<ExplainOverlay
		title={GOAL_SECTIONS.fan.explainTitle}
		label="{GOAL_SECTIONS.fan.title} 설명 보기"
	>
		{#snippet explain()}{@render lines(GOAL_SECTIONS.fan.explain)}{/snippet}
		<Card title={GOAL_SECTIONS.fan.title}>
			{#if view.fan}
				<FanChart model={view.fan} />
				<HistorySource plan={view.history} />
			{:else}
				<div class="slot">
					<p class="slot-state">{view.fanNeed ?? '입력 필요'}</p>
					<p class="muted">{GOAL_SECTIONS.fan.desc}</p>
				</div>
			{/if}
		</Card>
	</ExplainOverlay>

	<ExplainOverlay
		title={GOAL_SECTIONS.strategy.explainTitle}
		label="{GOAL_SECTIONS.strategy.title} 설명 보기"
	>
		{#snippet explain()}{@render lines(GOAL_SECTIONS.strategy.explain)}{/snippet}
		<Card title={GOAL_SECTIONS.strategy.title}>
			{#if view.strategies.length > 0}
				<StrategyTable
					rows={view.strategies}
					costsIncluded={view.waterfall !== null}
					basis={view.fan?.basis ?? 'assumed'}
				/>
			{:else}
				<div class="slot">
					<p class="slot-state">입력 필요</p>
					<p class="muted">{GOAL_SECTIONS.strategy.desc}</p>
				</div>
			{/if}
		</Card>
	</ExplainOverlay>

	<ExplainOverlay
		title={GOAL_SECTIONS.waterfall.explainTitle}
		label="{GOAL_SECTIONS.waterfall.title} 설명 보기"
	>
		{#snippet explain()}{@render lines(GOAL_SECTIONS.waterfall.explain)}{/snippet}
		<Card title={GOAL_SECTIONS.waterfall.title}>
			{#if view.waterfall}
				<CostWaterfall result={view.waterfall} />
			{:else}
				<div class="slot">
					<p class="slot-state">입력 필요</p>
					<p class="muted">{GOAL_SECTIONS.waterfall.desc}</p>
				</div>
			{/if}
		</Card>
	</ExplainOverlay>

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
	/* Card 제목 줄이 ? 버튼과 겹치지 않게 */
	.goal :global(.explain-host .card-head) {
		padding-right: 40px;
	}
	.warns {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.need {
		margin-top: 12px;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.need strong {
		font-size: var(--text-md);
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.need small {
		flex-basis: 100%;
		font-size: var(--text-xs);
		color: var(--color-subtle);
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
		.disclaimer {
			/* 하단 탭은 위 테두리 1px을 더 차지한다 → 탭 윗선과 면책 문구 사이가 정확히 8px */
			bottom: calc(var(--size-tabbar) + 1px + var(--inset-b) + 8px);
		}
	}
</style>
