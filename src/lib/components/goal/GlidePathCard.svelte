<script lang="ts">
	/**
	 * G12 글라이드 패스(목표일까지 주식 비중 감소) + 조기 달성 이익 실현 카드.
	 * GoalExtras.svelte 지연 청크 안에 포함되어 app.js/홈 번들에 0B를 더한다.
	 */
	import type { GlideMode, GlidePoint, ProtectionConfig } from '$lib/goal/glidePath';

	let {
		ready,
		config,
		summary,
		probabilityText,
		worstText,
		onchange
	}: {
		ready: boolean;
		config: ProtectionConfig;
		summary: {
			active: boolean;
			schedule: GlidePoint[];
			missing: string[];
			earlyTriggerShare: number | null;
		};
		probabilityText: string;
		worstText: string;
		onchange: (next: ProtectionConfig) => void;
	} = $props();

	function parseNullable(raw: string): number | null {
		const t = raw.trim();
		if (!t) return null;
		const n = Number(t);
		return Number.isFinite(n) ? n : null;
	}

	function setMode(mode: GlideMode) {
		onchange({
			glide: {
				...config.glide,
				mode,
				...(mode === 'step' ? { steps: config.glide.steps ?? 4 } : {})
			},
			earlyProfit: { ...config.earlyProfit }
		});
	}

	function setGlideNum(key: 'startStockPct' | 'endStockPct' | 'safeAnnualRatePct', raw: string) {
		onchange({
			glide: { ...config.glide, [key]: parseNullable(raw) },
			earlyProfit: { ...config.earlyProfit }
		});
	}

	function setSteps(raw: string) {
		const n = parseNullable(raw);
		const clamped = n === null ? undefined : Math.max(2, Math.min(10, Math.round(n)));
		onchange({
			glide: { ...config.glide, steps: clamped },
			earlyProfit: { ...config.earlyProfit }
		});
	}

	function setEarlyEnabled(enabled: boolean) {
		onchange({
			glide: { ...config.glide },
			earlyProfit: { ...config.earlyProfit, enabled }
		});
	}

	function setEarlyNum(key: 'triggerPct' | 'shiftPct', raw: string) {
		onchange({
			glide: { ...config.glide },
			earlyProfit: { ...config.earlyProfit, [key]: parseNullable(raw) }
		});
	}

	/** 표시용 주요 시점(최대 6개, 시작·목표일 포함) */
	const checkpoints = $derived.by(() => {
		const s = summary.schedule;
		if (s.length === 0) return [];
		if (s.length <= 6) return s;
		const out: GlidePoint[] = [];
		const last = s.length - 1;
		for (let i = 0; i < 6; i++) {
			const idx = Math.round((last * i) / 5);
			if (out.length === 0 || out[out.length - 1].month !== s[idx].month) out.push(s[idx]);
		}
		return out;
	});

	function monthLabel(m: number, lastMonth: number): string {
		if (m === 0) return '시작';
		if (m === lastMonth) return '목표일';
		return `${m}개월`;
	}

	function pctStr(v: number): string {
		return `${(v * 100).toFixed(0)}%`;
	}
</script>

{#if !ready}
	<div class="slot" data-testid="glide-empty">
		<p class="slot-state">입력 필요</p>
		<p class="muted">
			목표 금액과 기간을 먼저 입력하면 글라이드 패스와 조기 달성 이익 실현을 설정할 수 있어요.
		</p>
	</div>
{:else}
	<div class="gp" data-testid="glide-card">
		<div class="block">
			<div class="row-head">
				<span class="label">글라이드 패스</span>
				<div class="seg" role="group" aria-label="글라이드 패스 방식">
					<button
						type="button"
						class="seg-btn"
						class:on={config.glide.mode === 'off'}
						aria-pressed={config.glide.mode === 'off'}
						data-testid="glide-mode-off"
						onclick={() => setMode('off')}>끄기</button
					>
					<button
						type="button"
						class="seg-btn"
						class:on={config.glide.mode === 'linear'}
						aria-pressed={config.glide.mode === 'linear'}
						data-testid="glide-mode-linear"
						onclick={() => setMode('linear')}>선형</button
					>
					<button
						type="button"
						class="seg-btn"
						class:on={config.glide.mode === 'step'}
						aria-pressed={config.glide.mode === 'step'}
						data-testid="glide-mode-step"
						onclick={() => setMode('step')}>계단</button
					>
				</div>
			</div>

			{#if config.glide.mode !== 'off'}
				<div class="grid">
					<label class="field">
						<span>시작 주식 비중 (%)</span>
						<input
							type="number"
							inputmode="decimal"
							min="0"
							max="100"
							step="1"
							placeholder="예: 80"
							data-testid="glide-start"
							value={config.glide.startStockPct ?? ''}
							oninput={(e) => setGlideNum('startStockPct', e.currentTarget.value)}
						/>
					</label>
					<label class="field">
						<span>종료 주식 비중 (%)</span>
						<input
							type="number"
							inputmode="decimal"
							min="0"
							max="100"
							step="1"
							placeholder="예: 30"
							data-testid="glide-end"
							value={config.glide.endStockPct ?? ''}
							oninput={(e) => setGlideNum('endStockPct', e.currentTarget.value)}
						/>
					</label>
					<label class="field">
						<span>안전자산 연수익률 (%)</span>
						<input
							type="number"
							inputmode="decimal"
							min="-5"
							max="15"
							step="0.1"
							placeholder="예: 3.0"
							data-testid="glide-safe-rate"
							value={config.glide.safeAnnualRatePct ?? ''}
							oninput={(e) => setGlideNum('safeAnnualRatePct', e.currentTarget.value)}
						/>
					</label>
					{#if config.glide.mode === 'step'}
						<label class="field">
							<span>계단 수 (2~10)</span>
							<input
								type="number"
								inputmode="numeric"
								min="2"
								max="10"
								step="1"
								placeholder="4"
								data-testid="glide-steps"
								value={config.glide.steps ?? 4}
								oninput={(e) => setSteps(e.currentTarget.value)}
							/>
						</label>
					{/if}
				</div>

				{#if checkpoints.length > 0}
					{@const lastM = checkpoints[checkpoints.length - 1].month}
					<div class="sched" data-testid="glide-schedule">
						<div class="sched-head">
							<span>비중 경로 (주식 + 안전자산 = 100%)</span>
						</div>
						{#each checkpoints as pt (pt.month)}
							<div class="sched-row">
								<span class="sched-m">{monthLabel(pt.month, lastM)}</span>
								<div class="bar" aria-hidden="true">
									<div class="bar-stock" style="width: {(pt.stockWeight * 100).toFixed(1)}%"></div>
									<div class="bar-safe" style="width: {(pt.safeWeight * 100).toFixed(1)}%"></div>
								</div>
								<span class="sched-v"
									>주식 {pctStr(pt.stockWeight)} · 안전 {pctStr(pt.safeWeight)}</span
								>
							</div>
						{/each}
					</div>
				{/if}
			{/if}
		</div>

		<div class="divider"></div>

		<div class="block">
			<div class="row-head">
				<span class="label">조기 달성 이익 실현</span>
				<div class="seg" role="group" aria-label="조기 달성 이익 실현 사용 여부">
					<button
						type="button"
						class="seg-btn"
						class:on={!config.earlyProfit.enabled}
						aria-pressed={!config.earlyProfit.enabled}
						data-testid="early-off"
						onclick={() => setEarlyEnabled(false)}>끄기</button
					>
					<button
						type="button"
						class="seg-btn"
						class:on={config.earlyProfit.enabled}
						aria-pressed={config.earlyProfit.enabled}
						data-testid="early-on"
						onclick={() => setEarlyEnabled(true)}>켜기</button
					>
				</div>
			</div>

			{#if config.earlyProfit.enabled}
				<div class="grid">
					<label class="field">
						<span>발동 기준 (목표 대비 %)</span>
						<input
							type="number"
							inputmode="decimal"
							min="50"
							max="200"
							step="5"
							placeholder="예: 100"
							data-testid="early-trigger"
							value={config.earlyProfit.triggerPct ?? ''}
							oninput={(e) => setEarlyNum('triggerPct', e.currentTarget.value)}
						/>
					</label>
					<label class="field">
						<span>안전자산 전환 비중 (%)</span>
						<input
							type="number"
							inputmode="decimal"
							min="1"
							max="100"
							step="5"
							placeholder="예: 50"
							data-testid="early-shift"
							value={config.earlyProfit.shiftPct ?? ''}
							oninput={(e) => setEarlyNum('shiftPct', e.currentTarget.value)}
						/>
					</label>
					{#if config.glide.mode === 'off'}
						<label class="field">
							<span>안전자산 연수익률 (%)</span>
							<input
								type="number"
								inputmode="decimal"
								min="-5"
								max="15"
								step="0.1"
								placeholder="예: 3.0"
								data-testid="early-safe-rate"
								value={config.glide.safeAnnualRatePct ?? ''}
								oninput={(e) => setGlideNum('safeAnnualRatePct', e.currentTarget.value)}
							/>
						</label>
					{/if}
				</div>
				<p class="hint">
					경로당 최대 1회 발동하며, 이후 목표를 다시 돌파해도 중복 전환하지 않아요.
				</p>
			{/if}
		</div>

		{#if summary.missing.length > 0}
			<div class="missing" data-testid="glide-missing">
				{#each summary.missing as msg (msg)}
					<p>{msg}</p>
				{/each}
			</div>
		{/if}

		{#if summary.active}
			<div class="impact" data-testid="glide-impact">
				<div class="metric">
					<span class="m-label">적용 후 달성 확률</span>
					<strong class="m-val up">{probabilityText}</strong>
				</div>
				<div class="metric">
					<span class="m-label">적용 후 최악 (하위 5%)</span>
					<strong class="m-val down">{worstText}</strong>
				</div>
				{#if summary.earlyTriggerShare !== null}
					<div class="metric">
						<span class="m-label">조기 이익 실현 발동</span>
						<strong class="m-val" data-testid="early-trigger-share"
							>{(summary.earlyTriggerShare * 100).toFixed(1)}%</strong
						>
					</div>
				{/if}
			</div>
		{/if}
	</div>
{/if}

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
	.gp {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.block {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.divider {
		height: 1px;
		background: var(--color-line);
	}
	.row-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.label {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-ink);
	}
	.seg {
		display: inline-flex;
		gap: 4px;
		background: var(--color-surface-2, rgba(255, 255, 255, 0.03));
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		padding: 2px;
	}
	.seg-btn {
		min-width: 48px;
		min-height: 44px;
		padding: 0 12px;
		border: 0;
		border-radius: calc(var(--radius-sm) - 2px);
		background: transparent;
		color: var(--color-muted);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
		transition:
			background-color 140ms ease,
			color 140ms ease;
	}
	.seg-btn.on {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.seg-btn.on:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
		gap: 10px;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.field span {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.field input {
		width: 100%;
		min-height: 44px;
		padding: 8px 10px;
		box-sizing: border-box;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-ink);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	.sched {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 10px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
	}
	.sched-head {
		font-size: var(--text-xs);
		color: var(--color-muted);
		margin-bottom: 2px;
	}
	.sched-row {
		display: grid;
		grid-template-columns: 48px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}
	.sched-m {
		color: var(--color-muted);
	}
	.bar {
		display: flex;
		height: 8px;
		border-radius: 999px;
		overflow: hidden;
		background: var(--color-line);
	}
	.bar-stock {
		background: var(--color-accent);
		transition: width 160ms ease;
	}
	.bar-safe {
		background: var(--color-muted);
		opacity: 0.35;
		transition: width 160ms ease;
	}
	.sched-v {
		color: var(--color-subtle);
		white-space: nowrap;
	}
	.hint {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
		line-height: 1.5;
	}
	.missing {
		padding: 10px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.missing p {
		margin: 2px 0;
	}
	.impact {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
		gap: 8px;
	}
	.metric {
		padding: 10px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.m-label {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.m-val {
		font-size: var(--text-base);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
	}
	.m-val.up {
		color: var(--color-up);
	}
	.m-val.down {
		color: var(--color-down);
	}
</style>
