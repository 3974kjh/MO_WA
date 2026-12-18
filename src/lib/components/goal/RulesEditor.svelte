<script lang="ts">
	/**
	 * 적립 규칙(G5). 월 적립 = 기본 매수. 기준가 아래 구간별 추가 매수, 추가 월 상한, 현금 버퍼, 비중·AI 노출 상한.
	 * 모든 칸은 빈 채로 시작한다(빈 칸 = 규칙 없음). 현재가는 저장하지 않는 참고 칸이고, 넣으면 '이번 달 매수'를 보여 준다.
	 * 비중은 보유 종목 평가금액(최신가 × 수량)으로만 계산하고, 하나라도 평가금액이 없으면 '모름'(보수적으로 추가 매수 중지).
	 * AI 관련 여부는 계획 안에서 종목마다 직접 체크한다(D8 — 종목 표는 바꾸지 않는다).
	 */
	import {
		decideMonth,
		MAX_TIERS,
		parseRules,
		type RuleNote,
		type RulesRaw
	} from '$lib/goal/rules';
	import { krwText, type HoldingChoice } from '$lib/goal/view';
	import { RULE_NOTE } from './copy';

	let {
		rules = $bindable(),
		aiIds = $bindable(),
		holdings,
		holdingId,
		monthly
	}: {
		rules: RulesRaw;
		aiIds: string[];
		holdings: readonly HoldingChoice[];
		holdingId: string;
		/** 계획의 월 적립(원). 모르면 null */
		monthly: number | null;
	} = $props();

	let price = $state('');
	const parsed = $derived(parseRules(rules));
	const errors = $derived(parsed.errors);
	const target = $derived(holdings.find((h) => h.id === holdingId) ?? null);
	const allPriced = $derived(holdings.length > 0 && holdings.every((h) => h.valueKrw !== null));
	const total = $derived(holdings.reduce((s, h) => s + (h.valueKrw ?? 0), 0));
	const weight = $derived(
		target && allPriced && total > 0 ? (target.valueKrw as number) / total : null
	);
	const aiShare = $derived(
		allPriced && total > 0
			? holdings
					.filter((h) => aiIds.includes(h.id))
					.reduce((s, h) => s + (h.valueKrw as number), 0) / total
			: null
	);
	const priceNum = $derived.by(() => {
		const t = price.replace(/[,\s]/g, '');
		return /^(\d+\.?\d*|\.\d+)$/.test(t) && Number(t) > 0 ? Number(t) : null;
	});
	const decision = $derived(
		parsed.rules && monthly !== null
			? decideMonth(parsed.rules, {
					monthly,
					price: priceNum,
					weight,
					aiShare,
					targetAi: target ? aiIds.includes(target.id) : false
				})
			: null
	);
	const pct = (x: number) => Math.round(x * 1000) / 10 + '%';
	const noteText = (n: RuleNote) => RULE_NOTE[n];

	function addTier() {
		if (rules.tiers.length < MAX_TIERS) rules.tiers = [...rules.tiers, { drop: '', extra: '' }];
	}
	function removeTier(i: number) {
		rules.tiers = rules.tiers.filter((_, j) => j !== i);
	}
	function toggleAi(id: string, on: boolean) {
		aiIds = on ? [...aiIds.filter((x) => x !== id), id] : aiIds.filter((x) => x !== id);
	}
</script>

{#snippet field(
	key: 'refPrice' | 'extraCap' | 'bufferTarget' | 'buffer' | 'maxWeight' | 'maxAi',
	label: string,
	unit: string
)}
	<div class="fld">
		<label class="label-text" for="gr-{key}">{label}</label>
		<div class="inwrap">
			<input
				id="gr-{key}"
				class="input"
				type="text"
				inputmode="decimal"
				autocomplete="off"
				bind:value={rules[key]}
				aria-invalid={errors[key] ? 'true' : undefined}
				aria-describedby={errors[key] ? `gr-${key}-e` : undefined}
			/>
			<span class="unit">{unit}</span>
		</div>
		{#if errors[key]}<p class="err" id="gr-{key}-e">{errors[key]}</p>{/if}
	</div>
{/snippet}

<div class="rules" data-testid="goal-rules">
	<p class="lead">
		월 적립({monthly === null ? '먼저 넣어 주세요' : krwText(monthly)})이 매달 기본 매수예요. 아래
		칸은 비워 두면 그 규칙을 쓰지 않아요.
	</p>
	<div class="grid">
		{@render field('refPrice', '기준가', target?.currency === 'USD' ? '달러' : '원')}
		<div class="fld">
			<label class="label-text" for="gr-price">현재가(저장 안 함)</label>
			<div class="inwrap">
				<input
					id="gr-price"
					class="input"
					type="text"
					inputmode="decimal"
					autocomplete="off"
					bind:value={price}
				/>
				<span class="unit">{target?.currency === 'USD' ? '달러' : '원'}</span>
			</div>
		</div>
	</div>

	<fieldset class="tiers" aria-describedby={errors.tiers ? 'gr-tiers-e' : undefined}>
		<legend>기준가 아래 추가 매수 구간</legend>
		<!-- 목록 전체 오류(같은 구간·개수)는 특정 줄 탓이 아니라 목록 위에 한 번(G6 리뷰 L-3) -->
		{#if errors.tiers}<p
				class="err"
				id="gr-tiers-e"
				role="alert"
				data-testid="goal-rule-tiers-error"
			>
				{errors.tiers}
			</p>{/if}
		{#each rules.tiers as t, i (i)}
			{@const err = errors[`tier${i}`]}
			<!-- 좁은 폭(360·390)에서는 '하락' 묶음과 '추가 + 빼기' 묶음이 각각 한 줄(G5 N-2) -->
			<div class="tier" data-testid="goal-rule-tier">
				<span class="seg">
					<label class="sr-only" for="gr-drop-{i}">{i + 1}구간 하락</label>
					<input
						id="gr-drop-{i}"
						class="input"
						inputmode="decimal"
						autocomplete="off"
						bind:value={t.drop}
						aria-invalid={err ? 'true' : undefined}
						aria-describedby={err ? `gr-tier-${i}-e` : undefined}
					/>
					<span class="unit">% 내리면 월 적립의</span>
				</span>
				<span class="seg">
					<label class="sr-only" for="gr-extra-{i}">{i + 1}구간 추가</label>
					<input
						id="gr-extra-{i}"
						class="input"
						inputmode="decimal"
						autocomplete="off"
						bind:value={t.extra}
						aria-invalid={err ? 'true' : undefined}
						aria-describedby={err ? `gr-tier-${i}-e` : undefined}
					/>
					<span class="unit">% 추가</span>
					<button
						type="button"
						class="link"
						aria-label="{i + 1}구간 빼기"
						onclick={() => removeTier(i)}>빼기</button
					>
				</span>
			</div>
			{#if err}<p class="err" id="gr-tier-{i}-e">{i + 1}구간: {err}</p>{/if}
		{/each}
		{#if rules.tiers.length < MAX_TIERS}
			<button type="button" class="chip" onclick={addTier} data-testid="goal-rule-add"
				>구간 더하기</button
			>
		{/if}
	</fieldset>

	<div class="grid">
		{@render field('extraCap', '추가 매수 월 상한', '원')}
		{@render field('buffer', '현금 버퍼 잔액', '원')}
		{@render field('bufferTarget', '현금 버퍼 목표', '원')}
		{@render field('maxWeight', '한 종목 비중 상한', '%')}
		{@render field('maxAi', 'AI 노출 상한', '%')}
	</div>

	{#if holdings.length > 0}
		<fieldset class="ai">
			<legend>AI 관련 종목(직접 체크)</legend>
			{#each holdings as h (h.id)}
				<label class="check">
					<input
						type="checkbox"
						checked={aiIds.includes(h.id)}
						onchange={(e) => toggleAi(h.id, e.currentTarget.checked)}
					/>
					{h.name}
				</label>
			{/each}
		</fieldset>
	{/if}

	<div class="now" data-testid="goal-rule-decision">
		{#if !target}
			<p class="muted">대상 종목을 고르면 이번 달 매수를 계산해요.</p>
		{:else if !decision}
			<p class="muted">월 적립과 규칙 칸의 오류를 먼저 고쳐 주세요.</p>
		{:else}
			<p class="sum">
				<span>이번 달 매수</span>
				<strong>{krwText(decision.total)}</strong>
				<small
					>기본 {krwText(decision.base)}{decision.extra > 0
						? ' + 추가 ' + krwText(decision.extra)
						: ''}{#if decision.drop !== null}&nbsp;· 기준가 대비 <span
							class="dv"
							class:mw-down={decision.drop > 0}
							class:mw-up={decision.drop < 0}
							>{(decision.drop >= 0 ? '−' : '+') + pct(Math.abs(decision.drop))}</span
						>{/if}</small
				>
			</p>
			<p class="muted">
				비중 {weight === null ? '모름' : pct(weight)} · AI 관련 {aiShare === null
					? '모름'
					: pct(aiShare)}
			</p>
			{#each decision.notes as n (n)}<p class="note">{noteText(n)}</p>{/each}
		{/if}
	</div>
</div>

<style>
	.rules {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.lead,
	.muted,
	.note {
		margin: 0;
		font-size: var(--text-sm);
		line-height: 1.6;
		color: var(--color-muted);
	}
	.note {
		color: var(--color-text);
		font-weight: 600;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	.fld {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.inwrap,
	.tier {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.inwrap .input {
		flex: 1;
		min-width: 0;
	}
	.tier {
		gap: 8px 12px;
	}
	.seg {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		white-space: nowrap;
	}
	.tier .input {
		width: 5em;
		min-width: 0;
	}
	.unit {
		flex: none;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.err {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-text);
		font-weight: 600;
	}
	fieldset {
		margin: 0;
		padding: 12px 0 0;
		border: 0;
		border-top: 1px solid var(--color-line);
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	legend {
		padding: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--size-touch);
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.chip,
	.link {
		align-self: flex-start;
		min-height: var(--size-touch);
		padding: 0 14px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.link {
		/* 터치 영역 44×44 이상(G5 N-2, 모바일 주요 동작 기준 44) */
		min-width: 44px;
		min-height: 44px;
		align-self: center;
		padding: 0 10px;
		border-color: transparent;
		background: transparent;
		color: var(--color-muted);
	}
	.now {
		border-top: 1px solid var(--color-line);
		padding-top: 12px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.sum {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sum strong {
		font-size: var(--text-md);
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.sum small {
		flex-basis: 100%;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	@media (max-width: 639px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
