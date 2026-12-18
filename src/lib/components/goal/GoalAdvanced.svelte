<script lang="ts">
	/**
	 * §35-3-3 2단계 고급 설정 안쪽(지연 청크):
	 * 기존 GoalForm · RulesEditor · 자세한 결과(FanChart/HistorySource/StrategyTable/CostWaterfall) · 추가 분석 6종(GoalExtras).
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import ExplainOverlay from '$lib/components/ui/ExplainOverlay.svelte';
	import type { GoalFormRaw, GoalPreset } from '$lib/goal/form';
	import type { ProtectionConfig } from '$lib/goal/glidePath';
	import type { GoalRules, RulesRaw } from '$lib/goal/rules';
	import type { GoalSeriesState } from '$lib/goal/sim/plan';
	import type { ThesisState } from '$lib/goal/thesis';
	import type { TickerCandidate } from '$lib/goal/tickerSearch';
	import type { GoalView, HoldingChoice } from '$lib/goal/view';
	import type { WeightConfig, WeightRegistry } from '$lib/goal/weights';
	import CostWaterfall from './CostWaterfall.svelte';
	import FanChart from './FanChart.svelte';
	import GoalExtras from './GoalExtras.svelte';
	import GoalForm from './GoalForm.svelte';
	import HistorySource from './HistorySource.svelte';
	import RulesEditor from './RulesEditor.svelte';
	import StrategyTable from './StrategyTable.svelte';
	import VerdictGauge from './VerdictGauge.svelte';
	import { GOAL_SECTIONS } from './copy';

	let {
		form = $bindable(),
		rules = $bindable(),
		aiIds = $bindable(),
		holdings,
		allHoldings,
		today,
		view,
		isDefaultDraft,
		selectedHasSeries,
		merged,
		wantKey,
		start,
		monthly,
		lossLimit,
		parsedRules,
		weights,
		weightRegistry,
		thesis,
		protection,
		onpreset,
		onclear,
		onaddholding,
		onconfig,
		onregistry,
		onprotection
	}: {
		form: GoalFormRaw;
		rules: RulesRaw;
		aiIds: string[];
		holdings: readonly HoldingChoice[];
		allHoldings: readonly HoldingChoice[];
		today: string;
		view: GoalView;
		isDefaultDraft: boolean;
		selectedHasSeries: boolean;
		merged: GoalSeriesState;
		wantKey: string | null;
		start: number | null;
		monthly: number | null;
		lossLimit: number | null;
		parsedRules: GoalRules;
		weights: WeightConfig;
		weightRegistry: WeightRegistry;
		thesis: ThesisState;
		protection: ProtectionConfig;
		onpreset: (preset: GoalPreset) => void;
		onclear: () => void;
		onaddholding: (c: TickerCandidate) => void;
		onconfig: (c: WeightConfig) => void;
		onregistry: (r: WeightRegistry) => void;
		onprotection: (p: ProtectionConfig) => void;
	} = $props();
</script>

{#snippet lines(items: readonly string[])}
	{#each items as t, i (i)}<p>{t}</p>{/each}
{/snippet}

<div class="adv-inner" data-testid="goal-advanced-inner">
	<GoalForm
		bind:form
		holdings={allHoldings}
		{today}
		{view}
		{isDefaultDraft}
		{selectedHasSeries}
		{onpreset}
		{onclear}
		{onaddholding}
	/>

	<Card title="적립 규칙">
		<RulesEditor bind:rules bind:aiIds {holdings} holdingId={form.holdingId} {monthly} />
	</Card>

	<Card title="이 목표는 현실적일까요?">
		<VerdictGauge verdict={view.verdict} />
		{#if view.status === 'ok' && view.monthlyNeed}
			<p class="need" data-testid="goal-monthly-need">
				<span>필요 월 적립</span>
				<strong>{view.monthlyNeed.text}</strong>
				<small>{view.monthlyNeed.foot}</small>
			</p>
		{/if}
	</Card>

	<ExplainOverlay
		title={GOAL_SECTIONS.fan.explainTitle}
		label="{GOAL_SECTIONS.fan.title} 설명 보기"
	>
		{#snippet explain()}{@render lines(GOAL_SECTIONS.fan.explain)}{/snippet}
		<Card title={GOAL_SECTIONS.fan.title}>
			{#if view.fan}
				<FanChart model={view.fan} />
			{:else}
				<div class="slot">
					<p class="slot-state">{view.fanNeed ?? '입력 필요'}</p>
					<p class="muted">{GOAL_SECTIONS.fan.desc}</p>
				</div>
			{/if}
		</Card>
	</ExplainOverlay>

	<HistorySource plan={view.history} />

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

	<GoalExtras
		viewOk={view.status === 'ok'}
		assetClass={view.assetClass}
		series={merged}
		preferKey={wantKey}
		{start}
		{monthly}
		months={view.months}
		waterfall={view.waterfall}
		fanMedianEnd={view.fan ? (view.fan.points[view.fan.points.length - 1]?.p50 ?? null) : null}
		{lossLimit}
		rules={parsedRules}
		{weights}
		{weightRegistry}
		weightAdjustment={view.weights}
		{thesis}
		{protection}
		protectionSummary={view.protection}
		probabilityText={view.kpi.probability.text}
		worstText={view.kpi.worst.text}
		{onconfig}
		{onregistry}
		{onprotection}
	/>
</div>

<style>
	.adv-inner {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding-top: 12px;
		min-width: 0;
	}
	.adv-inner :global(.explain-host .card-head) {
		padding-right: 40px;
	}
	.muted {
		margin-top: 6px;
		font-size: var(--text-sm);
		line-height: 1.6;
		color: var(--color-muted);
	}
	.need {
		margin: 0;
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
</style>
