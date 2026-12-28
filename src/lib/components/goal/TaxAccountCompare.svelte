<script lang="ts">
	/**
	 * G13: 일반 계좌 · 중개형 ISA · 연금저축 · IRP 세후 비교 카드.
	 * GoalExtras.svelte 지연 청크 안에 포함되어 app.js/홈 번들에 0B를 더한다.
	 */
	import type { AssetClass, NetResult } from '$lib/goal/cost';
	import {
		compareTaxAccounts,
		estimateGeneralBaseline,
		TAX_ACCOUNT_RULES_2026,
		type TaxAccountRules
	} from '$lib/goal/taxAccounts';
	import { krwText } from '$lib/goal/view';

	let {
		ready,
		start,
		monthly,
		months,
		assetClass,
		waterfall,
		fanMedianEnd,
		riskyAssetRatio
	}: {
		ready: boolean;
		start: number | null;
		monthly: number | null;
		months: number | null;
		assetClass: AssetClass;
		waterfall: Extract<NetResult, { status: 'ok' }> | null;
		fanMedianEnd: number | null;
		riskyAssetRatio: number;
	} = $props();

	let rules = $state<TaxAccountRules>({ ...TAX_ACCOUNT_RULES_2026 });
	let showLimits = $state(false);

	function parseNullable(raw: string): number | null {
		const t = raw.trim();
		if (!t) return null;
		const n = Number(t);
		return Number.isFinite(n) ? n : null;
	}

	function setIsaCapMan(raw: string) {
		const n = parseNullable(raw);
		rules = { ...rules, isaTaxFreeCap: n === null ? null : Math.max(0, n) * 10_000 };
	}

	function setCreditPct(raw: string) {
		const n = parseNullable(raw);
		rules = {
			...rules,
			pensionTaxCreditRate: n === null ? null : Math.max(0, Math.min(50, n)) / 100
		};
	}

	function setLimitMan(
		key:
			| 'isaAnnualLimit'
			| 'isaTotalLimit'
			| 'pensionAnnualTotalLimit'
			| 'pensionSavingsCreditLimit'
			| 'irpCombinedCreditLimit',
		raw: string
	) {
		const n = parseNullable(raw);
		if (n === null || n < 0) return;
		rules = { ...rules, [key]: Math.round(n * 10_000) };
	}

	const comparison = $derived.by(() => {
		if (!ready || start === null || monthly === null || months === null) return null;
		const grossEnd = waterfall ? waterfall.grossEnd : fanMedianEnd;
		if (grossEnd === null || !Number.isFinite(grossEnd)) return null;

		let generalNetEnd: number;
		let generalTaxPaid: number;
		if (waterfall) {
			generalNetEnd = waterfall.netEnd;
			const taxSum = waterfall.waterfall
				.filter((r) => r.key === 'cgt' || r.key === 'dividend_tax' || r.key === 'tx_tax')
				.reduce((acc, r) => acc + r.amount, 0);
			generalTaxPaid = Math.max(0, -taxSum);
		} else {
			const est = estimateGeneralBaseline({
				totalContribution: start + monthly * months,
				grossEnd,
				assetClass
			});
			generalNetEnd = est.generalNetEnd;
			generalTaxPaid = est.generalTaxPaid;
		}

		return compareTaxAccounts({
			start,
			monthly,
			months,
			grossEnd,
			generalNetEnd,
			generalTaxPaid,
			assetClass,
			riskyAssetRatio,
			rules
		});
	});

	function deltaText(delta: number): string {
		if (Math.abs(delta) < 1) return '기준';
		return delta > 0 ? `+${krwText(delta)}` : `−${krwText(Math.abs(delta))}`;
	}
</script>

{#if !comparison}
	<div class="slot" data-testid="tax-compare-empty">
		<p class="slot-state">입력 필요</p>
		<p class="muted">
			목표 금액과 기간, 적립 계획을 먼저 입력하면 일반 계좌와 절세 계좌의 세후 결과를 비교할 수
			있어요.
		</p>
	</div>
{:else}
	<div class="tc" data-testid="tax-compare">
		<p class="basis">
			기준: {rules.taxYear}년 세법(사용자 확인 · 수정 가능). 개인별 비과세
			한도·세액공제율·연금소득세율은 직접 선택하거나 입력한 값만 반영해요.
		</p>

		<div class="controls">
			<div class="ctrl-row">
				<span class="c-label">ISA 비과세 한도</span>
				<div class="chip-row" role="group" aria-label="ISA 유형 선택">
					<button
						type="button"
						class="chip"
						class:on={rules.isaTaxFreeCap === 2_000_000}
						aria-pressed={rules.isaTaxFreeCap === 2_000_000}
						data-testid="isa-type-general"
						onclick={() => (rules = { ...rules, isaTaxFreeCap: 2_000_000 })}>일반형 200만</button
					>
					<button
						type="button"
						class="chip"
						class:on={rules.isaTaxFreeCap === 4_000_000}
						aria-pressed={rules.isaTaxFreeCap === 4_000_000}
						data-testid="isa-type-common"
						onclick={() => (rules = { ...rules, isaTaxFreeCap: 4_000_000 })}>서민형 400만</button
					>
				</div>
				<label class="inline-field">
					<span>직접 입력 (만 원)</span>
					<input
						type="number"
						inputmode="numeric"
						min="0"
						step="50"
						placeholder="예: 200"
						data-testid="isa-cap-input"
						value={rules.isaTaxFreeCap === null ? '' : Math.round(rules.isaTaxFreeCap / 10_000)}
						oninput={(e) => setIsaCapMan(e.currentTarget.value)}
					/>
				</label>
			</div>

			<div class="ctrl-row">
				<span class="c-label">연금 세액공제율</span>
				<div class="chip-row" role="group" aria-label="세액공제율 선택">
					<button
						type="button"
						class="chip"
						class:on={rules.pensionTaxCreditRate === 0.165}
						aria-pressed={rules.pensionTaxCreditRate === 0.165}
						data-testid="pension-credit-165"
						onclick={() => (rules = { ...rules, pensionTaxCreditRate: 0.165 })}
						>16.5% (5,500만 이하)</button
					>
					<button
						type="button"
						class="chip"
						class:on={rules.pensionTaxCreditRate === 0.132}
						aria-pressed={rules.pensionTaxCreditRate === 0.132}
						data-testid="pension-credit-132"
						onclick={() => (rules = { ...rules, pensionTaxCreditRate: 0.132 })}
						>13.2% (5,500만 초과)</button
					>
				</div>
				<label class="inline-field">
					<span>직접 입력 (%)</span>
					<input
						type="number"
						inputmode="decimal"
						min="0"
						max="50"
						step="0.1"
						placeholder="예: 16.5"
						data-testid="pension-credit-input"
						value={rules.pensionTaxCreditRate === null
							? ''
							: Number((rules.pensionTaxCreditRate * 100).toFixed(2))}
						oninput={(e) => setCreditPct(e.currentTarget.value)}
					/>
				</label>
			</div>

			<div class="ctrl-row">
				<span class="c-label">연금 수령 세율</span>
				<div class="chip-row" role="group" aria-label="연금소득세율 선택">
					<button
						type="button"
						class="chip"
						class:on={rules.pensionReceiptTaxRate === 0.055}
						aria-pressed={rules.pensionReceiptTaxRate === 0.055}
						data-testid="pension-receipt-55"
						onclick={() => (rules = { ...rules, pensionReceiptTaxRate: 0.055 })}
						>5.5% (55~69세)</button
					>
					<button
						type="button"
						class="chip"
						class:on={rules.pensionReceiptTaxRate === 0.044}
						aria-pressed={rules.pensionReceiptTaxRate === 0.044}
						data-testid="pension-receipt-44"
						onclick={() => (rules = { ...rules, pensionReceiptTaxRate: 0.044 })}
						>4.4% (70~79세)</button
					>
					<button
						type="button"
						class="chip"
						class:on={rules.pensionReceiptTaxRate === 0.033}
						aria-pressed={rules.pensionReceiptTaxRate === 0.033}
						data-testid="pension-receipt-33"
						onclick={() => (rules = { ...rules, pensionReceiptTaxRate: 0.033 })}
						>3.3% (80세 이상)</button
					>
				</div>
			</div>

			<button
				type="button"
				class="toggle-limits"
				aria-expanded={showLimits}
				data-testid="tax-limits-toggle"
				onclick={() => (showLimits = !showLimits)}
			>
				{showLimits ? '법정 한도 상세 접기' : '법정 납입·공제 한도 수정'}
			</button>

			{#if showLimits}
				<div class="limit-grid">
					<label class="inline-field">
						<span>ISA 연 한도 (만 원)</span>
						<input
							type="number"
							inputmode="numeric"
							min="0"
							value={Math.round(rules.isaAnnualLimit / 10_000)}
							oninput={(e) => setLimitMan('isaAnnualLimit', e.currentTarget.value)}
						/>
					</label>
					<label class="inline-field">
						<span>ISA 누적 한도 (만 원)</span>
						<input
							type="number"
							inputmode="numeric"
							min="0"
							value={Math.round(rules.isaTotalLimit / 10_000)}
							oninput={(e) => setLimitMan('isaTotalLimit', e.currentTarget.value)}
						/>
					</label>
					<label class="inline-field">
						<span>연금 합산 연 한도 (만 원)</span>
						<input
							type="number"
							inputmode="numeric"
							min="0"
							value={Math.round(rules.pensionAnnualTotalLimit / 10_000)}
							oninput={(e) => setLimitMan('pensionAnnualTotalLimit', e.currentTarget.value)}
						/>
					</label>
					<label class="inline-field">
						<span>연금저축 공제 한도 (만 원)</span>
						<input
							type="number"
							inputmode="numeric"
							min="0"
							value={Math.round(rules.pensionSavingsCreditLimit / 10_000)}
							oninput={(e) => setLimitMan('pensionSavingsCreditLimit', e.currentTarget.value)}
						/>
					</label>
					<label class="inline-field">
						<span>IRP 합산 공제 한도 (만 원)</span>
						<input
							type="number"
							inputmode="numeric"
							min="0"
							value={Math.round(rules.irpCombinedCreditLimit / 10_000)}
							oninput={(e) => setLimitMan('irpCombinedCreditLimit', e.currentTarget.value)}
						/>
					</label>
				</div>
			{/if}
		</div>

		<div class="cards">
			{#each comparison.accounts as acc (acc.id)}
				<div class="acc" data-testid="tax-account-{acc.id}">
					<div class="acc-head">
						<strong class="acc-title">{acc.label}</strong>
						<span class="acc-limit">{acc.limitSummary}</span>
					</div>

					{#if acc.status === 'ready' && acc.netEnd !== null && acc.deltaVsGeneral !== null}
						<div class="acc-nums">
							<div class="num-col">
								<span class="n-lbl">세후 예상 금액</span>
								<strong class="n-val">{krwText(acc.netEnd)}</strong>
							</div>
							<div class="num-col">
								<span class="n-lbl">일반 계좌 대비</span>
								<strong
									class="n-val"
									class:up={acc.deltaVsGeneral > 0}
									class:down={acc.deltaVsGeneral < 0}
									data-testid="tax-delta-{acc.id}">{deltaText(acc.deltaVsGeneral)}</strong
								>
							</div>
						</div>
						<p class="sub-nums">
							적용 세금 {krwText(acc.taxPaid ?? 0)}
							{#if (acc.taxCreditTotal ?? 0) > 0}
								· 세액공제 환급 +{krwText(acc.taxCreditTotal ?? 0)}
							{/if}
							{#if acc.overflowPrincipal > 0}
								· 한도 초과 일반 전환 {krwText(acc.overflowPrincipal)}
							{/if}
						</p>
					{:else}
						<div class="need-box" data-testid="tax-need-{acc.id}">
							<p class="need-title">확인 필요</p>
							{#each acc.missing as msg (msg)}
								<p class="need-msg">{msg}</p>
							{/each}
						</div>
					{/if}

					{#if acc.warnings.length > 0}
						<div class="warns" data-testid="tax-warn-{acc.id}">
							{#each acc.warnings as w (w.code)}
								<p class="warn-item">{w.message}</p>
							{/each}
						</div>
					{/if}

					<ul class="cons">
						{#each acc.constraints as c (c)}
							<li>{c}</li>
						{/each}
					</ul>
				</div>
			{/each}
		</div>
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
	.tc {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.basis {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
	.controls {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
	}
	.ctrl-row {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.c-label {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-ink);
	}
	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		min-width: 44px;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-subtle);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
		transition:
			background-color 140ms ease,
			color 140ms ease,
			border-color 140ms ease;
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
	.inline-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.inline-field span {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.inline-field input {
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
	.toggle-limits {
		align-self: flex-start;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-subtle);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.limit-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(136px, 1fr));
		gap: 8px;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 10px;
	}
	.acc {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		min-width: 0;
	}
	.acc-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.acc-title {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-ink);
	}
	.acc-limit {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.acc-nums {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
		padding: 8px 0;
		border-top: 1px solid var(--color-line);
		border-bottom: 1px solid var(--color-line);
	}
	.num-col {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.n-lbl {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.n-val {
		font-size: var(--text-base);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
		word-break: break-word;
	}
	.n-val.up {
		color: var(--color-up);
	}
	.n-val.down {
		color: var(--color-down);
	}
	.sub-nums {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		line-height: 1.45;
		font-variant-numeric: tabular-nums;
	}
	.need-box {
		padding: 8px 10px;
		border: 1px dashed var(--color-line);
		border-radius: var(--radius-sm);
	}
	.need-title {
		margin: 0;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-subtle);
	}
	.need-msg {
		margin: 4px 0 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
		line-height: 1.45;
	}
	.warns {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 10px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
	}
	.warn-item {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		line-height: 1.45;
	}
	.cons {
		margin: 0;
		padding-left: 16px;
		display: flex;
		flex-direction: column;
		gap: 3px;
		font-size: var(--text-xs);
		color: var(--color-muted);
		line-height: 1.45;
	}
</style>
