<script lang="ts">
	/**
	 * §35-3-1 1단계 기본 입력 카드: 5개 기본 입력(만 원/년) + 투자 성향 3종.
	 * D1 유지: 수수료·세금 기본값은 채우지 않고 빈칸 유지.
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import { addYearsIso, type FieldErrors, type GoalFormRaw } from '$lib/goal/form';
	import { PLAN_TITLE_MAX } from '$lib/goal/savedPlan';
	import {
		applyRiskProfile,
		approxYearsBetween,
		detectRiskProfile,
		formatWonReadout,
		isManWonClean,
		manWonToWon,
		RISK_PROFILES,
		wonToManWon,
		type RiskProfileId
	} from '$lib/goal/uxPresets';
	import type { HoldingChoice } from '$lib/goal/view';

	let {
		title = $bindable(),
		form = $bindable(),
		today,
		isExisting = false,
		holdings = [],
		errors = {},
		initialYears = '',
		onprofileannounce
	}: {
		title: string;
		form: GoalFormRaw;
		today: string;
		isExisting?: boolean;
		holdings?: readonly HoldingChoice[];
		errors?: FieldErrors;
		initialYears?: string;
		onprofileannounce?: (msg: string) => void;
	} = $props();

	const TARGET_CHIPS = [
		{ label: '3천만', man: '3000', won: '30000000' },
		{ label: '5천만', man: '5000', won: '50000000' },
		{ label: '1억', man: '10000', won: '100000000' },
		{ label: '3억', man: '30000', won: '300000000' },
		{ label: '5억', man: '50000', won: '500000000' }
	] as const;

	const MONTHLY_CHIPS = [
		{ label: '0', man: '0', won: '0' },
		{ label: '50만', man: '50', won: '500000' },
		{ label: '100만', man: '100', won: '1000000' },
		{ label: '200만', man: '200', won: '2000000' }
	] as const;

	const YEAR_CHIPS = [3, 5, 10, 15] as const;

	const targetUseWon = $derived(!isManWonClean(form.targetValue));
	const startUseWon = $derived(!isManWonClean(form.start));
	const monthlyUseWon = $derived(!isManWonClean(form.monthly));

	let targetInput = $state('');
	let startInput = $state('');
	let monthlyInput = $state('');
	let yearsInput = $state('');

	let targetInputErr = $state<string | null>(null);
	let startInputErr = $state<string | null>(null);
	let monthlyInputErr = $state<string | null>(null);
	let yearsInputErr = $state<string | null>(null);

	// 외부에서 form이 바뀔 때(프리셋·409 재채움·고급 설정 변경) 입력칸 동기화
	$effect(() => {
		const nextTarget = targetUseWon ? form.targetValue : wonToManWon(form.targetValue);
		if (!targetInputErr && targetInput !== nextTarget) targetInput = nextTarget;
	});
	$effect(() => {
		const nextStart = startUseWon ? form.start : wonToManWon(form.start);
		if (!startInputErr && startInput !== nextStart) startInput = nextStart;
	});
	$effect(() => {
		const nextMonthly = monthlyUseWon ? form.monthly : wonToManWon(form.monthly);
		if (!monthlyInputErr && monthlyInput !== nextMonthly) monthlyInput = nextMonthly;
	});
	$effect(() => {
		if (!isExisting && initialYears && !yearsInput && !yearsInputErr) {
			yearsInput = initialYears;
		}
	});

	const holdingsSum = $derived.by(() => {
		let sum = 0;
		let has = false;
		for (const h of holdings) {
			if (typeof h.valueKrw === 'number' && Number.isFinite(h.valueKrw) && h.valueKrw > 0) {
				sum += h.valueKrw;
				has = true;
			}
		}
		return has ? Math.round(sum) : null;
	});

	const approxYears = $derived(approxYearsBetween(today, form.targetDate));
	const activeProfile = $derived(detectRiskProfile(form));

	function onMoneyInput(field: 'targetValue' | 'start' | 'monthly', raw: string, useWon: boolean) {
		if (field === 'targetValue') targetInput = raw;
		else if (field === 'start') startInput = raw;
		else monthlyInput = raw;

		if (useWon) {
			const cleaned = raw.trim().replace(/[,\s]/g, '');
			if (cleaned && !/^\d+$/.test(cleaned)) {
				const err = '숫자만 넣어 주세요.';
				if (field === 'targetValue') targetInputErr = err;
				else if (field === 'start') startInputErr = err;
				else monthlyInputErr = err;
				return;
			}
			if (field === 'targetValue') {
				targetInputErr = null;
				form.targetValue = cleaned;
			} else if (field === 'start') {
				startInputErr = null;
				form.start = cleaned;
			} else {
				monthlyInputErr = null;
				form.monthly = cleaned;
			}
			return;
		}

		const conv = manWonToWon(raw);
		if (!conv.ok) {
			if (field === 'targetValue') targetInputErr = conv.error;
			else if (field === 'start') startInputErr = conv.error;
			else monthlyInputErr = conv.error;
			return;
		}
		if (field === 'targetValue') {
			targetInputErr = null;
			form.targetValue = conv.won;
		} else if (field === 'start') {
			startInputErr = null;
			form.start = conv.won;
		} else {
			monthlyInputErr = null;
			form.monthly = conv.won;
		}
	}

	function pickTargetChip(man: string, won: string) {
		targetInputErr = null;
		targetInput = man;
		form.targetValue = won;
	}

	function pickMonthlyChip(man: string, won: string) {
		monthlyInputErr = null;
		monthlyInput = man;
		form.monthly = won;
	}

	function fillHoldingsSum() {
		if (holdingsSum === null) return;
		startInputErr = null;
		form.start = String(holdingsSum);
		startInput = isManWonClean(String(holdingsSum))
			? wonToManWon(String(holdingsSum))
			: String(holdingsSum);
	}

	function onYearsInput(raw: string) {
		yearsInput = raw;
		const cleaned = raw.trim();
		if (!cleaned) {
			yearsInputErr = null;
			return;
		}
		if (!/^\d+$/.test(cleaned)) {
			yearsInputErr = '1에서 50 사이의 정수를 넣어 주세요.';
			return;
		}
		const y = Number(cleaned);
		if (y < 1 || y > 50) {
			yearsInputErr = '투자 기간은 1년에서 50년 사이로 넣어 주세요.';
			return;
		}
		yearsInputErr = null;
		form.targetDate = addYearsIso(today, y);
	}

	function pickYearChip(y: number) {
		yearsInputErr = null;
		yearsInput = String(y);
		form.targetDate = addYearsIso(today, y);
	}

	function pickProfile(id: RiskProfileId) {
		form = applyRiskProfile(form, id);
		const p = RISK_PROFILES.find((x) => x.id === id);
		if (p && onprofileannounce) {
			onprofileannounce('투자 성향을 ' + p.label + '으로 바꿨어요.');
		}
	}

	function targetKindSummary(): string {
		const v = form.targetValue.trim();
		if (form.targetKind === 'annualReturn') return v ? '연 ' + v + '%' : '연 수익률 목표';
		return v ? '총 ' + v + '%' : '총 수익률 목표';
	}
</script>

<Card>
	<div class="bf" data-testid="goal-basic-form">
		<div class="bf-field bf-full">
			<label class="bf-label" for="gb-title">목표 이름</label>
			<input
				id="gb-title"
				type="text"
				class="bf-input"
				class:bf-invalid={false}
				maxlength={PLAN_TITLE_MAX}
				placeholder="예: 5년 뒤 내 집 마련 자금"
				bind:value={title}
				data-testid="goal-input-title"
			/>
		</div>

		<div class="bf-field">
			<label class="bf-label" for="gb-target">목표 금액</label>
			{#if form.targetKind === 'amount'}
				<div class="bf-unit-wrap" class:bf-invalid={Boolean(targetInputErr || errors.targetValue)}>
					<input
						id="gb-target"
						type="text"
						inputmode="numeric"
						class="bf-input-inner"
						value={targetInput}
						oninput={(e) => onMoneyInput('targetValue', e.currentTarget.value, targetUseWon)}
						placeholder="예: 10000"
						data-testid="goal-input-target"
					/>
					<span class="bf-unit">{targetUseWon ? '원' : '만 원'}</span>
				</div>
				{#if targetInputErr || errors.targetValue}
					<p class="bf-err" role="alert">{targetInputErr || errors.targetValue}</p>
				{:else if formatWonReadout(form.targetValue)}
					<p class="bf-readout" data-testid="goal-readout-target">
						{formatWonReadout(form.targetValue)}
					</p>
				{/if}
				<div class="chip-row" aria-label="목표 금액 빠른 선택">
					{#each TARGET_CHIPS as c (c.won)}
						<button
							type="button"
							class="chip"
							aria-pressed={form.targetValue === c.won}
							onclick={() => pickTargetChip(c.man, c.won)}
						>
							{c.label}
						</button>
					{/each}
				</div>
			{:else}
				<p class="bf-readonly" id="gb-target">{targetKindSummary()}</p>
				<p class="bf-readout">목표 종류는 고급 설정에서 바꿔요.</p>
			{/if}
		</div>

		<div class="bf-field">
			<label class="bf-label" for="gb-start">시작 자금</label>
			<div class="bf-unit-wrap" class:bf-invalid={Boolean(startInputErr || errors.start)}>
				<input
					id="gb-start"
					type="text"
					inputmode="numeric"
					class="bf-input-inner"
					value={startInput}
					oninput={(e) => onMoneyInput('start', e.currentTarget.value, startUseWon)}
					placeholder="예: 1000"
					data-testid="goal-input-start"
				/>
				<span class="bf-unit">{startUseWon ? '원' : '만 원'}</span>
			</div>
			{#if startInputErr || errors.start}
				<p class="bf-err" role="alert">{startInputErr || errors.start}</p>
			{:else if formatWonReadout(form.start)}
				<p class="bf-readout" data-testid="goal-readout-start">{formatWonReadout(form.start)}</p>
			{/if}
			{#if holdingsSum !== null}
				<div class="chip-row">
					<button type="button" class="chip" onclick={fillHoldingsSum}> 보유 합계로 채우기 </button>
				</div>
			{/if}
		</div>

		<div class="bf-field">
			<label class="bf-label" for="gb-monthly">월 적립액</label>
			<div class="bf-unit-wrap" class:bf-invalid={Boolean(monthlyInputErr || errors.monthly)}>
				<input
					id="gb-monthly"
					type="text"
					inputmode="numeric"
					class="bf-input-inner"
					value={monthlyInput}
					oninput={(e) => onMoneyInput('monthly', e.currentTarget.value, monthlyUseWon)}
					placeholder="예: 100"
					data-testid="goal-input-monthly"
				/>
				<span class="bf-unit">{monthlyUseWon ? '원' : '만 원'}</span>
			</div>
			{#if monthlyInputErr || errors.monthly}
				<p class="bf-err" role="alert">{monthlyInputErr || errors.monthly}</p>
			{:else if formatWonReadout(form.monthly, '월 적립 없음')}
				<p class="bf-readout" data-testid="goal-readout-monthly">
					{formatWonReadout(form.monthly, '월 적립 없음')}
				</p>
			{/if}
			<div class="chip-row" aria-label="월 적립액 빠른 선택">
				{#each MONTHLY_CHIPS as c (c.won)}
					<button
						type="button"
						class="chip"
						aria-pressed={form.monthly === c.won}
						onclick={() => pickMonthlyChip(c.man, c.won)}
					>
						{c.label}
					</button>
				{/each}
			</div>
		</div>

		<div class="bf-field">
			<label class="bf-label" for="gb-years">투자 기간</label>
			<div class="bf-unit-wrap" class:bf-invalid={Boolean(yearsInputErr || errors.targetDate)}>
				<input
					id="gb-years"
					type="text"
					inputmode="numeric"
					class="bf-input-inner"
					value={yearsInput}
					oninput={(e) => onYearsInput(e.currentTarget.value)}
					placeholder={isExisting && approxYears !== null ? String(approxYears) : '예: 5'}
					data-testid="goal-input-years"
				/>
				<span class="bf-unit">년</span>
			</div>
			{#if yearsInputErr || errors.targetDate}
				<p class="bf-err" role="alert">{yearsInputErr || errors.targetDate}</p>
			{:else if form.targetDate}
				<p class="bf-readout" data-testid="goal-readout-date">
					{#if isExisting && !yearsInput && approxYears !== null}
						목표일 {form.targetDate} · 남은 기간 약 {approxYears}년
					{:else}
						목표일 {form.targetDate}
					{/if}
				</p>
			{/if}
			<div class="chip-row" aria-label="투자 기간 빠른 선택">
				{#each YEAR_CHIPS as y (y)}
					<button
						type="button"
						class="chip"
						aria-pressed={yearsInput === String(y)}
						onclick={() => pickYearChip(y)}
					>
						{y}년
					</button>
				{/each}
			</div>
		</div>

		<div class="bf-field bf-full">
			<span class="bf-label" id="gb-risk-label">투자 성향</span>
			<div
				class="risk-group"
				role="group"
				aria-labelledby="gb-risk-label"
				data-testid="goal-risk-group"
			>
				{#each RISK_PROFILES as rp (rp.id)}
					{@const sel = activeProfile === rp.id}
					<button
						type="button"
						class="risk-btn"
						aria-pressed={sel}
						data-testid="goal-risk-{rp.id}"
						onclick={() => pickProfile(rp.id)}
					>
						<span class="risk-name">
							{#if sel}<span aria-hidden="true">✓ </span>{/if}{rp.label}
						</span>
						<span class="risk-desc">{rp.desc}</span>
					</button>
				{/each}
			</div>
			<p class="bf-readout">
				세금은 법정 세율로 자동 계산돼요. 증권사 수수료는 고급 설정에서 필요할 때만 넣어요.
			</p>
		</div>
	</div>
</Card>

<style>
	.bf {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
	}
	@media (min-width: 768px) {
		.bf {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 16px 20px;
		}
		.bf-full {
			grid-column: 1 / -1;
		}
	}
	.bf-field {
		display: grid;
		gap: 6px;
		align-content: start;
		min-width: 0;
	}
	.bf-label {
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--color-text);
	}
	.bf-input {
		width: 100%;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-md);
	}
	.bf-input:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.bf-unit-wrap {
		display: flex;
		align-items: center;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}
	.bf-unit-wrap:focus-within {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.bf-invalid {
		border-color: var(--color-warn);
	}
	.bf-input-inner {
		flex: 1 1 auto;
		width: 100%;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-md);
		font-variant-numeric: tabular-nums;
		padding: 0;
	}
	.bf-input-inner:focus {
		outline: none;
	}
	.bf-unit {
		flex: 0 0 auto;
		margin-left: 8px;
		font-size: var(--text-base);
		color: var(--color-muted);
		white-space: nowrap;
	}
	.bf-readonly {
		margin: 0;
		min-height: 48px;
		display: flex;
		align-items: center;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--color-text);
	}
	.bf-readout {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
		word-break: keep-all;
	}
	.bf-err {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-warn);
		word-break: keep-all;
	}
	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 2px;
	}
	.chip {
		min-height: 44px;
		min-width: 44px;
		padding: 0 12px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 500;
		cursor: pointer;
	}
	.chip[aria-pressed='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip[aria-pressed='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.chip:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.risk-group {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
	}
	@media (min-width: 640px) {
		.risk-group {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.risk-btn {
		display: grid;
		gap: 3px;
		align-content: center;
		text-align: left;
		min-height: 56px;
		padding: 10px 12px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		cursor: pointer;
		word-break: keep-all;
	}
	.risk-btn[aria-pressed='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.risk-btn[aria-pressed='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.risk-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.risk-name {
		font-size: var(--text-md);
		font-weight: 600;
	}
	.risk-desc {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.risk-btn[aria-pressed='true'] .risk-desc {
		color: var(--mw-stone-ink);
	}
</style>
