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
	import {
		defaultGoalForm,
		EMPTY_FORM,
		parseGoalForm,
		type GoalFormRaw,
		type GoalPreset
	} from '$lib/goal/form';
	import type { TickerCandidate } from '$lib/goal/tickerSearch';
	import {
		isDefaultProtectionConfig,
		normalizeProtectionConfig,
		type ProtectionConfig
	} from '$lib/goal/glidePath';
	import { EMPTY_RULES, parseRules, type RulesRaw } from '$lib/goal/rules';
	import type { ThesisState } from '$lib/goal/thesis';
	import {
		DEFAULT_WEIGHT_REGISTRY,
		isDefaultWeightConfig,
		normalizeWeightConfig,
		type FactorInputs,
		type WeightConfig,
		type WeightRegistry
	} from '$lib/goal/weights';
	import {
		PLAN_MAX_INSTRUMENTS,
		type PlanDraft,
		type SavedPlan,
		type SavedPlanState
	} from '$lib/goal/savedPlan';
	import { kstDateOf } from '$lib/goal/math';
	import { buildGoalView, type GoalSeriesState, type HoldingChoice } from '$lib/goal/view';
	import { computeHistory } from '$lib/goal/sim/client';
	import { untrack } from 'svelte';
	import { fetchGoalSeries } from '$lib/goal/sim/fetchSeries';
	import type { GoalSeries } from '$lib/goal/sim/plan';
	import { seriesKeyForHolding } from '$lib/goal/returnSeries';
	import type { HistoryRun } from '$lib/goal/sim/engine';
	import HistorySource from './HistorySource.svelte';
	import CostWaterfall from './CostWaterfall.svelte';
	import type { Component } from 'svelte';
	import FanChart from './FanChart.svelte';
	import GoalForm from './GoalForm.svelte';
	import KpiRow from './KpiRow.svelte';
	import PlanBar from './PlanBar.svelte';
	import RulesEditor from './RulesEditor.svelte';
	import StrategyTable from './StrategyTable.svelte';
	import VerdictGauge from './VerdictGauge.svelte';
	import { GOAL_DISCLAIMER, GOAL_SECTIONS } from './copy';

	let {
		holdings = [],
		holdingsError = null,
		series = { status: 'unavailable' },
		today = kstDateOf(new Date()),
		savedPlan = { status: 'unavailable' },
		savedPlans = [],
		planError = null,
		thesis = { status: 'unavailable' },
		factorInputs,
		useDefaults = false
	}: {
		holdings?: readonly HoldingChoice[];
		holdingsError?: string | null;
		series?: GoalSeriesState;
		today?: string;
		/** G5 저장된 활성 계획(표가 없으면 unavailable) */
		savedPlan?: SavedPlanState;
		/** G14b 저장된 목표 카드 목록 */
		savedPlans?: readonly SavedPlan[];
		planError?: string | null;
		/** G10 논지 점검 기록 */
		thesis?: ThesisState;
		/** G9 지표 입력(선택, 테스트·실데이터 주입용) */
		factorInputs?: FactorInputs;
		/** G14a: 미저장 신규 진입 시 기본 추천 초안으로 시작(운영 /goal true, 빈 폼 테스트는 false) */
		useDefaults?: boolean;
	} = $props();

	// G5·G14a·G14b: 저장된 계획 목록(없으면 savedPlan 단일 폴백) + 현재 편집 중인 카드
	let plans = $state<SavedPlan[]>(
		untrack(() =>
			savedPlans.length > 0 ? [...savedPlans] : savedPlan.status === 'ready' ? [savedPlan.plan] : []
		)
	);
	const initial = untrack(() => plans[0] ?? (savedPlan.status === 'ready' ? savedPlan.plan : null));
	let selectedPlanId = $state<string | null>(untrack(() => initial?.id ?? null));
	const activeSavedPlan = $derived<SavedPlanState>(
		savedPlan.status === 'unavailable'
			? { status: 'unavailable' }
			: selectedPlanId
				? (() => {
						const found = plans.find((x) => x.id === selectedPlanId);
						return found ? { status: 'ready', plan: found } : { status: 'none' };
					})()
				: { status: 'none' }
	);
	const startForm = untrack(() =>
		initial ? { ...initial.form } : useDefaults ? defaultGoalForm(today) : { ...EMPTY_FORM }
	);
	let isDefaultDraft = $state(untrack(() => !initial && useDefaults));
	let form = $state<GoalFormRaw>({ ...startForm });
	/** 입력이 멈춘 뒤에 계산한다(칸마다 계산하면 폰에서 입력이 끊긴다) */
	let committed = $state<GoalFormRaw>({ ...startForm });
	let planTitle = $state(untrack(() => initial?.title ?? (useDefaults ? '내 목표 계획' : '')));
	/** G14a: 비보유 종목 검색·저장 복원으로 추가된 후보 */
	let customHoldings = $state<HoldingChoice[]>(
		untrack(() => {
			if (!initial) return [];
			const heldIds = new Set(holdings.map((h) => h.id));
			return initial.instruments
				.filter((i) => !heldIds.has(i.holdingId))
				.map((i) => ({
					id: i.holdingId,
					name: i.name,
					ticker: i.ticker,
					currency: i.currency,
					valueKrw: null
				}));
		})
	);
	const allHoldings = $derived<HoldingChoice[]>([...holdings, ...customHoldings]);
	let rules = $state<RulesRaw>(copyRules(initial?.rules ?? EMPTY_RULES));
	let aiIds = $state<string[]>(
		initial?.instruments.filter((i) => i.aiExposed).map((i) => i.holdingId) ?? []
	);
	let weights = $state<WeightConfig>(normalizeWeightConfig(initial?.weights));
	let weightRegistry = $state.raw<WeightRegistry>(DEFAULT_WEIGHT_REGISTRY);
	let protection = $state<ProtectionConfig>(normalizeProtectionConfig(initial?.protection));
	/** 하단 확장 카드(G11 스트레스·G10 급락 비교·G9 가중치·G10 논지 점검)를 단일 지연 청크로 로드 */
	let ExtrasComp = $state.raw<Component<Record<string, unknown>> | null>(null);
	let CardsComp = $state.raw<Component<Record<string, unknown>> | null>(null);
	let extrasFailed = $state(false);
	let extrasStarted = false;
	function loadExtras() {
		extrasFailed = false;
		import('./goalExtrasBundle')
			.then((m) => {
				ExtrasComp = m.GoalExtras as Component<Record<string, unknown>>;
				CardsComp = m.GoalPlanCards as Component<Record<string, unknown>>;
			})
			.catch(() => (extrasFailed = true));
	}
	$effect(() => {
		if (!extrasStarted) {
			extrasStarted = true;
			loadExtras();
		}
	});

	function copyRules(r: RulesRaw): RulesRaw {
		return { ...r, tiers: r.tiers.map((t) => ({ ...t })) };
	}
	/** 409 뒤 최신 계획으로 다시 채움(R2 M-1: 내 버전으로 덮어쓰지 않는다) */
	function refill(p: SavedPlan | null) {
		isDefaultDraft = false;
		form = { ...(p?.form ?? EMPTY_FORM) };
		committed = { ...form };
		planTitle = p?.title ?? '';
		rules = copyRules(p?.rules ?? EMPTY_RULES);
		aiIds = p?.instruments.filter((i) => i.aiExposed).map((i) => i.holdingId) ?? [];
		weights = normalizeWeightConfig(p?.weights);
		protection = normalizeProtectionConfig(p?.protection);
		if (p) {
			const heldIds = new Set(holdings.map((h) => h.id));
			customHoldings = p.instruments
				.filter((i) => !heldIds.has(i.holdingId))
				.map((i) => ({
					id: i.holdingId,
					name: i.name,
					ticker: i.ticker,
					currency: i.currency,
					valueKrw: null
				}));
		}
	}
	function handlePreset(preset: GoalPreset) {
		const next = defaultGoalForm(today, preset);
		form = next;
		committed = { ...next };
		if (!planTitle.trim()) planTitle = `${preset.label} 목표`;
		isDefaultDraft = true;
	}
	function handleClear() {
		isDefaultDraft = false;
		form = { ...EMPTY_FORM };
		committed = { ...EMPTY_FORM };
	}
	function selectCard(p: SavedPlan) {
		selectedPlanId = p.id;
		refill(p);
	}
	function startNewCard() {
		selectedPlanId = null;
		const next = useDefaults ? defaultGoalForm(today) : { ...EMPTY_FORM };
		form = next;
		committed = { ...next };
		planTitle = useDefaults ? '새 목표 계획' : '';
		rules = copyRules(EMPTY_RULES);
		aiIds = [];
		weights = normalizeWeightConfig(undefined);
		protection = normalizeProtectionConfig(undefined);
		isDefaultDraft = useDefaults;
	}
	function handleSavedCard(p: SavedPlan) {
		selectedPlanId = p.id;
		isDefaultDraft = false;
		const idx = plans.findIndex((x) => x.id === p.id);
		plans = idx >= 0 ? plans.map((x, i) => (i === idx ? { ...x, ...p } : x)) : [p, ...plans];
	}
	function handleAddHolding(c: TickerCandidate) {
		if (allHoldings.some((h) => h.id === c.id)) return;
		customHoldings = [
			...customHoldings,
			{ id: c.id, name: c.name, ticker: c.ticker, currency: c.currency, valueKrw: null }
		];
	}
	$effect(() => {
		// 값만 얕게 복사한다(칸은 모두 문자열·불리언). $state.snapshot은 홈까지 나눠 쓰는 런타임 묶음을 키운다.
		const snap: GoalFormRaw = { ...form };
		const t = setTimeout(() => (committed = snap), 200);
		return () => clearTimeout(t);
	});

	/** 워커 결과(큰 배열이라 깊은 반응형으로 감싸지 않는다) */
	let run = $state.raw<HistoryRun | null>(null);
	/** 고를 때 받은 보유 종목 시계열(G8 L-3). 못 받은 키는 다시 부르지 않는다(지수로 대체) */
	let extra = $state.raw<GoalSeries[]>([]);
	let failed = $state.raw<string[]>([]);
	let loadingKey = $state<string | null>(null);
	const merged = $derived<GoalSeriesState>(
		series.status === 'ready' && extra.length > 0
			? { ...series, series: [...series.series, ...extra] }
			: series
	);
	const wantKey = $derived.by(() => {
		const h = allHoldings.find((x) => x.id === committed.holdingId);
		return h ? seriesKeyForHolding(h) : null;
	});
	const selectedHasSeries = $derived(
		merged.status === 'ready' &&
			wantKey !== null &&
			(merged.series.some((s) => s.series_key === wantKey) ||
				(merged.onRequest?.includes(wantKey) ?? false))
	);
	$effect(() => {
		const k = wantKey;
		if (!k || series.status !== 'ready' || !series.onRequest?.includes(k)) return;
		if (extra.some((s) => s.series_key === k) || failed.includes(k)) return;
		loadingKey = k;
		fetchGoalSeries(k).then((s) => {
			if (s) extra = [...extra, s];
			else failed = [...failed, k];
			if (loadingKey === k) loadingKey = null;
		});
	});
	const view = $derived(
		buildGoalView({
			raw: committed,
			today,
			holdings: allHoldings,
			series: merged,
			run,
			seriesLoading: loadingKey,
			weights,
			weightRegistry,
			factorInputs,
			protection
		})
	);
	const parsedForm = $derived(parseGoalForm(committed).parsed);
	const monthly = $derived(parsedForm.monthly);
	const parsedRules = $derived(parseRules(rules).rules);
	/** 계획에 싣는 종목: 대상 → AI 체크 → 나머지 순으로 최대 30개(positions는 바꾸지 않는다) */
	const draft = $derived<PlanDraft>({
		title: planTitle,
		form,
		rules,
		instruments: [...allHoldings]
			.sort(
				(a, b) =>
					Number(b.id === form.holdingId) - Number(a.id === form.holdingId) ||
					Number(aiIds.includes(b.id)) - Number(aiIds.includes(a.id))
			)
			.slice(0, PLAN_MAX_INSTRUMENTS)
			.map((h) => ({
				holdingId: h.id,
				name: h.name.slice(0, 80),
				ticker: h.ticker?.slice(0, 20) ?? null,
				currency: h.currency,
				aiExposed: aiIds.includes(h.id)
			})),
		...(isDefaultWeightConfig(weights) ? {} : { weights }),
		...(isDefaultProtectionConfig(protection) ? {} : { protection })
	});
	/** 저장할 때 같이 남기는 결과 요약(글자 그대로, 계산이 다 됐을 때만) */
	const lastResult = $derived<Record<string, string>>(
		view.status === 'ok'
			? {
					required: view.kpi.required.text.slice(0, 80),
					probability: view.kpi.probability.text.slice(0, 80),
					worst: view.kpi.worst.text.slice(0, 80),
					asOf: today
				}
			: {}
	);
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

	{#if plans.length > 0 && CardsComp}
		<Card title="내 목표 카드">
			<CardsComp
				{plans}
				selectedId={selectedPlanId}
				available={savedPlan.status !== 'unavailable'}
				onselect={selectCard}
				onnew={startNewCard}
				onplans={(next: SavedPlan[]) => (plans = next)}
			/>
		</Card>
	{/if}

	<Card title="내 계획">
		{#key selectedPlanId ?? 'new'}
			<PlanBar
				bind:title={planTitle}
				saved={activeSavedPlan}
				{planError}
				{draft}
				{lastResult}
				onrefill={refill}
				onsaved={handleSavedCard}
				{today}
			/>
		{/key}
	</Card>

	<GoalForm
		bind:form
		holdings={allHoldings}
		{today}
		{view}
		{isDefaultDraft}
		{selectedHasSeries}
		onpreset={handlePreset}
		onclear={handleClear}
		onaddholding={handleAddHolding}
	/>

	<Card title="적립 규칙">
		<RulesEditor bind:rules bind:aiIds {holdings} holdingId={committed.holdingId} {monthly} />
	</Card>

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
			{:else}
				<div class="slot">
					<p class="slot-state">{view.fanNeed ?? '입력 필요'}</p>
					<p class="muted">{GOAL_SECTIONS.fan.desc}</p>
				</div>
			{/if}
		</Card>
	</ExplainOverlay>

	<!-- 출처 기록은 경로 차트 밖: 모든 시리즈가 보류이거나 가정 입력이 없어도 보인다(G8 L-2) -->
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

	{#if ExtrasComp}
		<ExtrasComp
			viewOk={view.status === 'ok'}
			assetClass={view.assetClass}
			series={merged}
			preferKey={wantKey}
			start={parsedForm.start}
			{monthly}
			months={view.months}
			waterfall={view.waterfall}
			fanMedianEnd={view.fan ? (view.fan.points[view.fan.points.length - 1]?.p50 ?? null) : null}
			lossLimit={parsedForm.lossLimit}
			rules={parsedRules}
			{weights}
			{weightRegistry}
			weightAdjustment={view.weights}
			{thesis}
			{protection}
			protectionSummary={view.protection}
			probabilityText={view.kpi.probability.text}
			worstText={view.kpi.worst.text}
			onconfig={(c: WeightConfig) => (weights = c)}
			onregistry={(r: WeightRegistry) => (weightRegistry = r)}
			onprotection={(p: ProtectionConfig) => (protection = p)}
		/>
	{:else if extrasFailed}
		<Card title="추가 분석">
			<p class="muted">추가 분석 카드를 불러오지 못했어요.</p>
			<button type="button" class="retry-btn" onclick={loadExtras} data-testid="goal-extras-retry"
				>다시 불러오기</button
			>
		</Card>
	{/if}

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
	.retry-btn {
		margin-top: 8px;
		min-height: 44px;
		min-width: 44px;
		padding: 0 14px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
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
