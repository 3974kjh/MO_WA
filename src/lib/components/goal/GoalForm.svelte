<script lang="ts">
	/**
	 * 목표 입력 폼(G4). 모든 칸은 빈 채로 시작한다 — 기본값·추천값을 대신 넣지 않는다.
	 * 시작 금액은 보유 종목 평가금액으로 '채움 제안'만 하고, 누르기 전에는 값이 바뀌지 않는다.
	 * 입력 단위: 금액은 원, 비율 칸은 %. 비용·세금은 사용자가 직접 넣는다(프리셋 없음).
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import type { GoalFormRaw, FieldErrors, TargetKind } from '$lib/goal/form';
	import { krwText, type GoalView, type HoldingChoice } from '$lib/goal/view';
	import { GOAL_FORM } from './copy';

	let {
		form = $bindable(),
		holdings,
		today,
		view
	}: {
		form: GoalFormRaw;
		holdings: readonly HoldingChoice[];
		today: string;
		view: GoalView;
	} = $props();

	type TextKey = Exclude<
		keyof GoalFormRaw,
		'targetKind' | 'targetReal' | 'assetClass' | 'holdingId' | 'targetDate'
	>;
	const errors: FieldErrors = $derived(view.errors);

	const overseas = $derived(view.assetClass === 'overseas_stock');

	const selected = $derived(holdings.find((h) => h.id === form.holdingId) ?? null);
	const priced = $derived(holdings.filter((h) => h.valueKrw !== null));
	const totalValue = $derived(priced.reduce((s, h) => s + (h.valueKrw as number), 0));
	const unpriced = $derived(holdings.length - priced.length);

	const KIND: { value: TargetKind; label: string }[] = [
		{ value: 'amount', label: '목표 금액' },
		{ value: 'annualReturn', label: '연 수익률' },
		{ value: 'totalReturn', label: '총 수익률' }
	];
	const targetUnit = $derived(form.targetKind === 'amount' ? '원' : '%');

	function fill(value: number) {
		form.start = String(Math.round(value));
	}
</script>

{#snippet num(key: TextKey, label: string, unit: string, hint?: string)}
	<div class="fld" data-field={key}>
		<label class="label-text" for="gf-{key}">{label}</label>
		<div class="inwrap">
			<input
				id="gf-{key}"
				class="input"
				type="text"
				inputmode="decimal"
				autocomplete="off"
				bind:value={form[key]}
				aria-invalid={errors[key] ? 'true' : undefined}
				aria-describedby={errors[key] ? 'gf-' + key + '-e' : hint ? 'gf-' + key + '-h' : undefined}
			/>
			<span class="unit">{unit}</span>
		</div>
		{#if errors[key]}<p class="err" id="gf-{key}-e">{errors[key]}</p>
		{:else if hint}<p class="hint" id="gf-{key}-h">{hint}</p>{/if}
	</div>
{/snippet}

<Card title="내 목표">
	<form class="form" onsubmit={(e) => e.preventDefault()} novalidate data-testid="goal-form">
		<fieldset>
			<legend>목표</legend>
			<div class="fld">
				<label class="label-text" for="gf-targetDate">목표일</label>
				<input
					id="gf-targetDate"
					class="input"
					type="date"
					min={today}
					bind:value={form.targetDate}
					aria-invalid={errors.targetDate ? 'true' : undefined}
				/>
				{#if errors.targetDate}<p class="err">{errors.targetDate}</p>
				{:else}<p class="hint" data-testid="goal-horizon">
						{#if view.horizonText}오늘부터 {view.horizonText} 뒤예요{:else}오늘(기준일 {today})부터
							보유 기간을 자동으로 세요{/if}
					</p>{/if}
			</div>
			<div class="fld">
				<span class="label-text" id="gf-kind-l">목표 종류</span>
				<SegmentedControl
					options={KIND}
					value={form.targetKind}
					onchange={(v) => (form.targetKind = v)}
					ariaLabel="목표 종류"
				/>
			</div>
			{@render num('targetValue', GOAL_FORM.targetLabel[form.targetKind], targetUnit)}
			<label class="check">
				<input type="checkbox" bind:checked={form.targetReal} />
				<span>오늘 구매력 기준으로 봐요 (물가 상승률이 필요해요)</span>
			</label>
		</fieldset>

		<fieldset>
			<legend>내 돈</legend>
			{@render num('start', '시작 금액', '원')}
			{#if holdings.length > 0}
				<div class="suggest" data-testid="goal-fill">
					{#if priced.length > 0}
						<p class="hint">
							보유 종목 평가금액(최신가 기준)으로 채울 수 있어요. 누르기 전에는 바뀌지 않아요.
						</p>
						<div class="btns">
							<button type="button" class="chip" onclick={() => fill(totalValue)}>
								보유 합계 {krwText(totalValue)}으로 채우기
							</button>
							{#if selected && selected.valueKrw !== null}
								<button
									type="button"
									class="chip"
									onclick={() => fill(selected.valueKrw as number)}
								>
									{selected.name}
									{krwText(selected.valueKrw)}으로 채우기
								</button>
							{/if}
						</div>
						{#if unpriced > 0}<p class="hint">
								가격이나 환율이 없는 {unpriced}개 종목은 합계에서 뺐어요.
							</p>{/if}
					{:else}
						<p class="hint">보유 종목의 가격이나 환율이 없어서 채움 제안을 만들지 못했어요.</p>
					{/if}
				</div>
			{/if}
			{@render num(
				'monthly',
				'월 적립',
				'원',
				'매달 말에 넣는다고 계산해요. 없으면 0을 넣어 주세요'
			)}
			<div class="fld">
				<label class="label-text" for="gf-holding">대상 종목·ETF</label>
				<select id="gf-holding" class="select" bind:value={form.holdingId}>
					<option value="">직접 고르기</option>
					{#each holdings as h (h.id)}
						<option value={h.id}
							>{h.name}{h.ticker ? ' (' + h.ticker + ')' : ''} · {h.currency === 'USD'
								? '해외(달러)'
								: '국내(원화)'}</option
						>
					{/each}
				</select>
			</div>
			{#if !selected}
				<div class="fld">
					<span class="label-text">자산 종류</span>
					<SegmentedControl
						options={[
							{ value: 'overseas_stock', label: '해외주식·ETF' },
							{ value: 'domestic_stock', label: '국내주식·ETF' }
						]}
						value={form.assetClass}
						onchange={(v) => (form.assetClass = v)}
						ariaLabel="자산 종류"
					/>
				</div>
			{/if}
			{@render num(
				'lossLimitPct',
				'최대 손실 한도',
				'%',
				'고점에서 이만큼 떨어지면 못 버틴다고 보는 선이에요'
			)}
		</fieldset>

		<details class="group" open>
			<summary>가정 (내가 정하는 값)</summary>
			<p class="hint lead">
				시장의 미래를 모르기 때문에 직접 정해요. 과거 데이터가 들어오기 전까지 경로·전략 비교는 이
				값으로만 그려요.
			</p>
			{@render num(
				'expectedRatePct',
				'기대 연수익률',
				'%',
				overseas ? '달러 기준 수익률로 넣어요' : '원화 기준 수익률로 넣어요'
			)}
			{@render num(
				'volatilityPct',
				'연 변동성',
				'%',
				overseas ? '환율 변동까지 합친 값으로 넣어요' : '1년 동안 오르내리는 폭의 크기예요'
			)}
			{#if overseas}
				{@render num(
					'fxChangePct',
					'환율 연 변화',
					'%',
					'원·달러 환율이 1년에 몇 % 오르내릴지 직접 정해요. 오르면 +, 내리면 −'
				)}
				{#if form.fxChangePct.trim() === ''}
					<div class="fld fxpick" data-testid="goal-fx-pick">
						<p class="need">환율 연 변화를 정하기 전에는 달러 자산의 원화 결과를 만들지 않아요.</p>
						<button type="button" class="chip" onclick={() => (form.fxChangePct = '0')}>
							변화 없음(0%)으로 정하기
						</button>
					</div>
				{/if}
			{/if}
			{@render num('inflationPct', '물가 상승률', '%', '한국 물가는 직접 넣어요')}
			<p class="sub">개별 종목을 섞는 전략(코어·위성)</p>
			{@render num(
				'stockDiscountPct',
				'종목 기대수익률 할인폭',
				'%p',
				'지수 기대수익률에서 이만큼 낮춰 잡아요'
			)}
			{@render num('stockVolPct', '종목 연 변동성', '%')}
			{@render num('satelliteWeightPct', '위성(개별 종목) 비중', '%')}
		</details>

		<details class="group">
			<summary>수수료·세금 (직접 입력)</summary>
			<p class="hint lead">
				증권사마다 달라서 기본값을 넣어 두지 않았어요. 필요한 칸을 모두 넣으면 수수료·세금을 뺀
				결과를 보여 드려요.
			</p>
			{#if view.costsNeed.length > 0}
				<p class="need" data-testid="goal-costs-need">
					아직 필요한 칸: {view.costsNeed.map((k) => GOAL_FORM.costLabel[k]).join(' · ')}
				</p>
			{/if}
			{@render num('buyFeePct', '매수 수수료율', '%')}
			{@render num('sellFeePct', '매도 수수료율', '%')}
			{#if overseas}
				{@render num('fxSpreadPct', '환전 스프레드(편도)', '%')}
				{@render num('fxPrefPct', '환율 우대율', '%')}
				{@render num(
					'sellExchangePct',
					'매도 거래소 비용',
					'%',
					'미국 매도 시 붙는 SEC 수수료 등을 매도 금액 비율로 넣어요'
				)}
			{:else}
				{@render num('txTaxPct', '증권거래세율(매도)', '%')}
			{/if}
			{@render num(
				'dividendYieldPct',
				'배당수익률(연)',
				'%',
				'위 기대수익률에 이미 들어 있는 몫이에요. 비우면 배당 없음으로 계산해요'
			)}
			{#if overseas && form.dividendYieldPct.trim() !== ''}
				<div class="fld" data-field="dividendOrigin">
					<label class="label-text" for="gf-dividendOrigin">배당 나라(원천징수)</label>
					<select id="gf-dividendOrigin" class="select" bind:value={form.dividendOrigin}>
						<option value="">고르기</option>
						<option value="us">미국 (15%)</option>
						<option value="other">그 밖의 나라 (세율 직접 입력)</option>
					</select>
					<p class="hint">미국 배당은 15%로 떼고 국내에서 더 내지 않아요.</p>
				</div>
				{#if form.dividendOrigin === 'other'}
					{@render num(
						'otherDividendRatePct',
						'배당 원천징수 세율',
						'%',
						'그 나라에서 실제로 떼는 세율을 넣어요'
					)}
				{/if}
			{:else if !overseas && form.dividendYieldPct.trim() !== ''}
				<p class="hint lead2">국내 배당은 15.4%(소득세+지방소득세)로 계산해요.</p>
			{/if}
			{@render num(
				'sellYears',
				'나눠 파는 기간',
				'년',
				'비우면 한 해에 전부 판다고 계산해요. 해마다 양도세 공제를 따로 받아요'
			)}
			{#if overseas}
				{@render num(
					'otherRealized',
					'같은 해 다른 해외주식 실현손익',
					'원',
					'판매 첫 해에만 반영해요. 손실은 앞에 −를 붙여요. 비우면 없음'
				)}
			{/if}
			{@render num(
				'otherFinancialIncome',
				'다른 금융소득(이자·배당, 연)',
				'원',
				'종합과세 경고에만 써요. 비우면 없음'
			)}
		</details>

		<details class="group">
			<summary>내 상황 (선택)</summary>
			<p class="hint lead">비워 두면 해당 경고를 하지 않고 "확인할 값이 없다"고만 알려요.</p>
			{@render num('needsWithin3y', '3년 안에 쓸 돈', '원')}
			{@render num('cash', '비상금(현금·예금)', '원')}
			{@render num('monthlyExpense', '월 지출', '원')}
			{@render num(
				'emergencyMinMonths',
				'비상금 기준',
				'개월',
				'월 지출의 몇 개월치를 비상금으로 두고 싶은지예요. 비우면 3개월로 봐요'
			)}
		</details>
	</form>
</Card>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	legend {
		grid-column: 1 / -1;
		padding: 0;
		margin-bottom: 2px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
	}
	.group {
		border-top: 1px solid var(--color-line);
		padding-top: 12px;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	.group > summary {
		grid-column: 1 / -1;
		cursor: pointer;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
		min-height: var(--size-touch);
		display: flex;
		align-items: center;
	}
	.group > :global(.lead),
	.group > .sub,
	.group > .need {
		grid-column: 1 / -1;
	}
	.lead2 {
		grid-column: 1 / -1;
	}
	.fxpick {
		align-items: flex-start;
	}
	.fld {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.inwrap {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.inwrap .input {
		flex: 1;
		min-width: 0;
	}
	.unit {
		flex: none;
		min-width: 1.5em;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.hint,
	.err,
	.need {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-subtle);
	}
	.err {
		color: var(--color-text);
		font-weight: 600;
	}
	.need {
		color: var(--color-muted);
		font-weight: 600;
	}
	.sub {
		margin: 12px 0 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
	}
	.check {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--size-touch);
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.suggest {
		grid-column: 1 / -1;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.btns {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		min-height: var(--size-touch);
		padding: 0 14px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
		transition:
			background-color 120ms ease,
			transform 120ms ease;
	}
	.chip:active {
		transform: scale(0.98);
	}
	@media (prefers-reduced-motion: reduce) {
		.chip {
			transition: none;
		}
	}
	@media (max-width: 639px) {
		fieldset,
		.group {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
