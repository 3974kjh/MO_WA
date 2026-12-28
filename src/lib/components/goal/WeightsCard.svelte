<script lang="ts">
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	/**
	 * G9 가중치 조정 레이어 + 기여도 막대(D4).
	 * - 미검증 항목은 기본 0(회색)이며 자동 적용되지 않는다. 사용자가 직접 조정하면 "사용자 조정" 표시.
	 * - 지표가 없으면 "데이터 없음"으로 표시하고 기여도는 0이다.
	 * - 기여도 막대: 중앙 0 기준, 양수(오름) 빨강(--color-up) · 음수(내림) 파랑(--color-down).
	 */
	import { parseWeightRegistry } from '$lib/goal/weightRegistry';
	import {
		EMPTY_WEIGHT_CONFIG,
		WEIGHT_MAX_PP,
		WEIGHT_MIN_PP,
		type FactorContribution,
		type FactorId,
		type ValuationMode,
		type WeightAdjustment,
		type WeightConfig,
		type WeightRegistry
	} from '$lib/goal/weights';

	let {
		config,
		registry,
		adjustment,
		onconfig,
		onregistry
	}: {
		config: WeightConfig;
		registry: WeightRegistry;
		adjustment: WeightAdjustment;
		onconfig: (c: WeightConfig) => void;
		onregistry: (r: WeightRegistry) => void;
	} = $props();

	let showMeta = $state(false);
	let metaLoaded = $state(false);
	async function toggleMeta() {
		showMeta = !showMeta;
		if (showMeta && !metaLoaded && typeof fetch === 'function') {
			metaLoaded = true;
			try {
				const r = await fetch('/data/weights/v1.json');
				if (r.ok) onregistry(parseWeightRegistry(await r.json()));
			} catch {
				// 오프라인이면 기본 레지스트리 유지
			}
		}
	}

	const STEP = 0.5;
	const VAL_MODES: readonly { id: ValuationMode; label: string }[] = [
		{ id: 'off', label: '끄기 (0)' },
		{ id: 'conservative', label: '보수적 (−1%p)' },
		{ id: 'custom', label: '직접 조정' }
	];
	const GROUPS: readonly { id: 'stock' | 'macro'; label: string }[] = [
		{ id: 'stock', label: '종목 지표' },
		{ id: 'macro', label: '경제지표' }
	];

	const maxBar = $derived(
		Math.max(1, ...adjustment.contributions.map((c) => Math.abs(c.returnPp)))
	);

	function setValMode(m: ValuationMode) {
		const next = { ...config.overrides };
		if (m !== 'custom') delete next.valuation;
		onconfig({ valuationMode: m, overrides: next });
	}

	function stepRet(id: FactorId, delta: number) {
		const cur = config.overrides[id]?.retPp ?? 0;
		const v = Math.max(WEIGHT_MIN_PP, Math.min(WEIGHT_MAX_PP, Math.round((cur + delta) * 10) / 10));
		const next = { ...config.overrides };
		const prev = next[id];
		if (v === 0) {
			if (prev?.volPp) next[id] = { volPp: prev.volPp };
			else delete next[id];
		} else {
			next[id] = { ...prev, retPp: v };
		}
		onconfig({
			valuationMode: id === 'valuation' ? 'custom' : config.valuationMode,
			overrides: next
		});
	}

	function resetAll() {
		onconfig({ valuationMode: EMPTY_WEIGHT_CONFIG.valuationMode, overrides: {} });
	}

	const fmtPp = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%p';
	const fmtW = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
	const barPct = (v: number) => Math.min(100, (Math.abs(v) / maxBar) * 100).toFixed(1) + '%';
	const isValLocked = (c: FactorContribution) =>
		c.id === 'valuation' && config.valuationMode !== 'custom';
</script>

<div class="wcard" data-testid="goal-weights">
	<div class="head">
		<p class="muted">
			백테스트 검증(독립 구간 8개 이상)을 통과한 항목만 기본 켜져요. 현재는 모두 미검증이라 기본
			0이며, 직접 조정하면 계획에 함께 저장돼요.
		</p>
		<div class="acts">
			<button
				type="button"
				class="reset"
				aria-expanded={showMeta}
				onclick={toggleMeta}
				data-testid="goal-weights-meta-btn">{showMeta ? '검증 근거 닫기' : '검증 근거 보기'}</button
			>
			{#if adjustment.hasUserOverride}
				<button type="button" class="reset" onclick={resetAll} data-testid="goal-weights-reset"
					>기본값으로 초기화</button
				>
			{/if}
		</div>
	</div>
	{#if showMeta}
		<div class="meta-box" data-testid="goal-weights-meta">
			<p class="muted">
				통과 기준(D4): Brier 개선 {registry.passRule.minBrierImprovementPct}% 이상 · 독립 구간
				{registry.passRule.minIndependentWindows}개 이상 · 학습/검증 부호 일치 ({registry.version})
			</p>
			<ul class="mlist">
				{#each registry.factors as f (f.id)}
					<li>
						<strong>{f.label}</strong>: {f.reason}
						{#if f.source}({f.source}{f.period ? ', ' + f.period : ''}){/if}
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	<div class="vmode" role="group" aria-label="밸류에이션 옵션" data-testid="goal-val-mode">
		<span class="lbl">밸류에이션 옵션</span>
		<div class="chips">
			{#each VAL_MODES as m (m.id)}
				<button
					type="button"
					class="chip"
					class:on={config.valuationMode === m.id}
					aria-pressed={config.valuationMode === m.id}
					data-testid={'goal-val-' + m.id}
					onclick={() => setValMode(m.id)}>{m.label}</button
				>
			{/each}
		</div>
	</div>

	{#each GROUPS as g (g.id)}
		<div class="grp">
			<p class="gtitle">{g.label}</p>
			<ul class="list">
				{#each adjustment.contributions.filter((c) => c.group === g.id) as c (c.id)}
					<li class="item" data-testid={'goal-weight-row-' + c.id}>
						<div class="meta">
							<div class="name-row">
								<strong class="name">{c.label}</strong>
								<span class="tag" class:user={c.userAdjusted}
									>{c.userAdjusted
										? '사용자 조정'
										: c.verified
											? '검증됨'
											: '미검증 · 기본 0'}</span
								>
							</div>
							<span class="src" data-testid={'goal-weight-data-' + c.id}
								><UpDownText text={c.dataDisplay} /></span
							>
						</div>
						<div class="ctrl">
							<button
								type="button"
								class="step"
								aria-label={c.label + ' 가중치 줄이기'}
								disabled={isValLocked(c) || c.retWeightPp <= WEIGHT_MIN_PP}
								data-testid={'goal-weight-dec-' + c.id}
								onclick={() => stepRet(c.id, -STEP)}>−</button
							>
							<span class="wval" data-testid={'goal-weight-val-' + c.id}
								>{fmtW(c.retWeightPp)}%p</span
							>
							<button
								type="button"
								class="step"
								aria-label={c.label + ' 가중치 늘리기'}
								disabled={isValLocked(c) || c.retWeightPp >= WEIGHT_MAX_PP}
								data-testid={'goal-weight-inc-' + c.id}
								onclick={() => stepRet(c.id, STEP)}>+</button
							>
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{/each}

	<div class="bars" aria-label="항목별 기대수익률 기여도" data-testid="goal-contrib-bars">
		<p class="gtitle">기여도 막대 (%p)</p>
		{#each adjustment.contributions as c (c.id)}
			<div class="brow" data-testid={'goal-contrib-' + c.id}>
				<span class="blbl">{c.label}</span>
				<div class="track" aria-hidden="true">
					<div class="half left">
						{#if c.returnPp < 0}
							<span class="fill down" style:width={barPct(c.returnPp)}></span>
						{/if}
					</div>
					<span class="axis"></span>
					<div class="half right">
						{#if c.returnPp > 0}
							<span class="fill up" style:width={barPct(c.returnPp)}></span>
						{/if}
					</div>
				</div>
				<span
					class="bval"
					class:up={c.returnPp > 0}
					class:down={c.returnPp < 0}
					data-testid={'goal-contrib-val-' + c.id}>{fmtPp(c.returnPp)}</span
				>
			</div>
		{/each}
		<div class="total" data-testid="goal-contrib-total">
			<span>합계 조정 (기대수익률)</span>
			<strong class:up={adjustment.totalReturnPp > 0} class:down={adjustment.totalReturnPp < 0}
				>{fmtPp(adjustment.totalReturnPp)}</strong
			>
		</div>
	</div>
</div>

<style>
	.wcard {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.muted {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
		flex: 1 1 220px;
	}
	.reset,
	.chip,
	.step {
		min-height: 44px;
		min-width: 44px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.reset {
		padding: 0 12px;
		border-color: var(--color-line-strong);
	}
	.meta-box {
		padding: 8px 10px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
	}
	.mlist {
		margin: 6px 0 0;
		padding-left: 16px;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
	.vmode {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.lbl,
	.gtitle {
		margin: 0;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-subtle);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		padding: 0 12px;
		color: var(--color-muted);
	}
	.chip.on {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip.on:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.list {
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.item {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 10px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
	}
	.meta {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1 1 150px;
	}
	.name-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.name {
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.tag {
		font-size: 11px;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-line);
		color: var(--color-subtle);
	}
	.tag.user {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.src {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.ctrl {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: none;
	}
	.step {
		font-size: var(--text-base);
		line-height: 1;
	}
	.step:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.wval {
		min-width: 56px;
		text-align: center;
		font-size: var(--text-xs);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-text);
	}
	.bars {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 8px;
		border-top: 1px solid var(--color-line);
	}
	.brow {
		display: grid;
		grid-template-columns: minmax(90px, 120px) 1fr 64px;
		align-items: center;
		gap: 8px;
		font-size: var(--text-xs);
	}
	.blbl {
		color: var(--color-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.track {
		display: grid;
		grid-template-columns: 1fr 1px 1fr;
		align-items: center;
		height: 12px;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}
	.half {
		display: flex;
		height: 100%;
	}
	.half.left {
		justify-content: flex-end;
	}
	.half.right {
		justify-content: flex-start;
	}
	.axis {
		height: 100%;
		background: var(--color-line-strong);
	}
	.fill {
		display: block;
		height: 100%;
	}
	.fill.up {
		background: var(--color-up);
	}
	.fill.down {
		background: var(--color-down);
	}
	.bval {
		text-align: right;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-muted);
	}
	.bval.up,
	.total strong.up {
		color: var(--color-up);
	}
	.bval.down,
	.total strong.down {
		color: var(--color-down);
	}
	.total {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding-top: 8px;
		border-top: 1px solid var(--color-line);
		font-size: var(--text-sm);
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
</style>
