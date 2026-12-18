<script lang="ts">
	/**
	 * /goal 하단 확장 카드 묶음(지연 로드 단일 청크):
	 * G11 스트레스 테스트 + G10 급락 비교 + G9 가중치·기여도 + G10 분기 논지 점검.
	 * 하나의 동적 청크로 묶어 app.js mapDeps 항목 증가 없이 /goal 초기 번들 여유를 확보한다.
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import type { NetResult } from '$lib/goal/cost';
	import type { GlidePoint, ProtectionConfig } from '$lib/goal/glidePath';
	import type { GoalRules } from '$lib/goal/rules';
	import type { ThesisState } from '$lib/goal/thesis';
	import type { GoalSeriesState } from '$lib/goal/view';
	import type { WeightAdjustment, WeightConfig, WeightRegistry } from '$lib/goal/weights';
	import DropCompare from './DropCompare.svelte';
	import GlidePathCard from './GlidePathCard.svelte';
	import StressTest from './StressTest.svelte';
	import TaxAccountCompare from './TaxAccountCompare.svelte';
	import ThesisCheck from './ThesisCheck.svelte';
	import WeightsCard from './WeightsCard.svelte';

	let {
		viewOk,
		assetClass,
		series,
		preferKey,
		start,
		monthly,
		months,
		waterfall,
		fanMedianEnd,
		lossLimit,
		rules,
		weights,
		weightRegistry,
		weightAdjustment,
		thesis,
		protection,
		protectionSummary,
		probabilityText,
		worstText,
		onconfig,
		onregistry,
		onprotection
	}: {
		viewOk: boolean;
		assetClass: 'domestic_stock' | 'overseas_stock';
		series: GoalSeriesState;
		preferKey: string | null;
		start: number | null;
		monthly: number | null;
		months: number | null;
		waterfall: Extract<NetResult, { status: 'ok' }> | null;
		fanMedianEnd: number | null;
		lossLimit: number | null;
		rules: GoalRules | null;
		weights: WeightConfig;
		weightRegistry: WeightRegistry;
		weightAdjustment: WeightAdjustment;
		thesis: ThesisState;
		protection: ProtectionConfig;
		protectionSummary: {
			active: boolean;
			schedule: GlidePoint[];
			missing: string[];
			earlyTriggerShare: number | null;
		};
		probabilityText: string;
		worstText: string;
		onconfig: (c: WeightConfig) => void;
		onregistry: (r: WeightRegistry) => void;
		onprotection: (p: ProtectionConfig) => void;
	} = $props();
</script>

<Card title="글라이드 패스 · 조기 달성 이익 실현">
	<GlidePathCard
		ready={viewOk}
		config={protection}
		summary={protectionSummary}
		{probabilityText}
		{worstText}
		onchange={onprotection}
	/>
</Card>

<Card title="절세 계좌 비교 (일반 · ISA · 연금저축 · IRP)">
	<TaxAccountCompare
		ready={viewOk}
		{start}
		{monthly}
		{months}
		{assetClass}
		{waterfall}
		{fanMedianEnd}
		riskyAssetRatio={protection.glide.mode !== 'off' && protection.glide.startStockPct !== null
			? protection.glide.startStockPct / 100
			: 1}
	/>
</Card>

<Card title="스트레스 테스트 (2000 · 2008 · 2022)">
	<StressTest
		{series}
		holdingKey={preferKey}
		{assetClass}
		{start}
		{monthly}
		{lossLimit}
		ready={viewOk}
	/>
</Card>

<Card title="급락 때 팔았다면 vs 규칙대로 샀다면">
	<DropCompare {series} {preferKey} {start} {monthly} {rules} />
</Card>

<Card title="가중치 조정 · 기여도">
	{#if viewOk || weightAdjustment.hasUserOverride}
		<WeightsCard
			config={weights}
			registry={weightRegistry}
			adjustment={weightAdjustment}
			{onconfig}
			{onregistry}
		/>
	{:else}
		<div class="slot">
			<p class="slot-state">입력 필요</p>
			<p class="muted">
				목표와 금액을 넣으면 종목·경제지표 가중치와 기여도 막대를 조정할 수 있어요. 현재는 모두
				미검증이라 기본 0이에요.
			</p>
		</div>
	{/if}
</Card>

<Card title="분기 논지 점검">
	<ThesisCheck {thesis} />
</Card>

<style>
	.slot {
		border: 1px dashed var(--color-line);
		border-radius: var(--radius-sm);
		padding: 20px 16px;
		text-align: center;
	}
	.slot-state {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-subtle);
	}
	.muted {
		margin: 6px 0 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
</style>
