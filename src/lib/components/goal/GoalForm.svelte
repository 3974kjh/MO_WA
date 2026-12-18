<script lang="ts">
	/**
	 * 목표 입력 폼(G4 · G14a).
	 * - 신규 미저장 목표는 수정·비우기 가능한 기본 추천 초안과 빠른 프리셋(5천만·3년 / 1억·5년 / 3억·10년)을 제공한다.
	 * - 사용자가 칸을 비우면 빈 칸 그대로 유지한다(0으로 임의 변환 금지).
	 * - 비보유 종목도 종목코드·이름 검색 또는 직접 코드 입력으로 추가할 수 있다.
	 * - <details class="group"> 자체에 display:grid를 쓰지 않고 내부 .group-body에만 grid를 두어
	 *   모바일 크로미움에서 접힌/열린 목록 하단에 불필요한 빈 여백 스크롤이 생기는 버그를 막는다.
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import {
		defaultGoalForm,
		EMPTY_FORM,
		GOAL_PRESETS,
		type FieldErrors,
		type GoalFormRaw,
		type GoalPreset,
		type TargetKind
	} from '$lib/goal/form';
	import { parseManualTicker, type TickerCandidate } from '$lib/goal/tickerSearch';
	import { krwText, type GoalView, type HoldingChoice } from '$lib/goal/view';
	import { GOAL_FORM } from './copy';

	let {
		form = $bindable(),
		holdings,
		today,
		view,
		isDefaultDraft = false,
		selectedHasSeries = false,
		onpreset,
		onclear,
		onaddholding
	}: {
		form: GoalFormRaw;
		holdings: readonly HoldingChoice[];
		today: string;
		view: GoalView;
		isDefaultDraft?: boolean;
		selectedHasSeries?: boolean;
		onpreset?: (preset: GoalPreset) => void;
		onclear?: () => void;
		onaddholding?: (c: TickerCandidate) => void;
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

	function applyPreset(preset: GoalPreset) {
		if (onpreset) {
			onpreset(preset);
			return;
		}
		const next = defaultGoalForm(today, preset);
		Object.assign(form, next);
	}

	function clearAll() {
		if (onclear) {
			onclear();
			return;
		}
		Object.assign(form, EMPTY_FORM);
	}

	// G14a: 비보유 종목 검색 · 직접 코드 추가
	let searchQuery = $state('');
	let searching = $state(false);
	let searchNotice = $state<string | null>(null);
	let searchResults = $state<TickerCandidate[]>([]);
	const manualCandidate = $derived(parseManualTicker(searchQuery));
	const showManualDirect = $derived(
		manualCandidate !== null &&
			!searchResults.some(
				(r) => r.ticker === manualCandidate.ticker && r.currency === manualCandidate.currency
			)
	);

	async function runSearch() {
		const q = searchQuery.trim();
		if (!q) {
			searchResults = [];
			searchNotice = null;
			return;
		}
		searching = true;
		searchNotice = null;
		try {
			const res = await fetch(`/goal/instruments/search?q=${encodeURIComponent(q)}`, {
				headers: { accept: 'application/json' }
			});
			if (!res.ok) throw new Error('search_failed');
			const body = (await res.json()) as { items?: TickerCandidate[]; degraded?: boolean };
			searchResults = body.items ?? [];
			if (searchResults.length === 0) {
				searchNotice =
					'일치하는 종목을 찾지 못했어요. 티커 코드(예: NVDA, 005930)로 직접 추가할 수 있어요.';
			} else if (body.degraded) {
				searchNotice = '외부 검색이 지연되어 등록 종목·직접 코드 후보만 먼저 보여드려요.';
			}
		} catch {
			const m = parseManualTicker(q);
			searchResults = m ? [m] : [];
			searchNotice = m
				? '검색 연결이 지연되어 코드 직접 추가 후보를 준비했어요.'
				: '검색 연결이 지연됐어요. 종목코드(예: NVDA, 005930)를 입력하면 바로 추가할 수 있어요.';
		} finally {
			searching = false;
		}
	}

	function pickCandidate(c: TickerCandidate) {
		onaddholding?.(c);
		form.holdingId = c.id;
		form.assetClass = c.currency === 'KRW' ? 'domestic_stock' : 'overseas_stock';
		searchQuery = '';
		searchResults = [];
		searchNotice = null;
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
		<div class="quickbar" data-testid="goal-quickbar">
			{#if isDefaultDraft}
				<p class="draft-note" data-testid="goal-default-badge">
					기본 추천 초안 (미저장) — 아래 값을 내 계획에 맞게 고치거나 비울 수 있어요.
				</p>
			{/if}
			<div class="btns">
				{#each GOAL_PRESETS as p (p.id)}
					<button
						type="button"
						class="chip"
						data-testid="goal-preset-{p.id}"
						onclick={() => applyPreset(p)}>{p.label}</button
					>
				{/each}
				<button type="button" class="ghost chip" data-testid="goal-clear-btn" onclick={clearAll}
					>비우기</button
				>
			</div>
		</div>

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
			<legend>내 돈 · 대상 종목</legend>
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
								: '국내(원화)'}{h.valueKrw === null && h.id.startsWith('ext:')
								? ' · 검색 추가'
								: ''}</option
						>
					{/each}
				</select>
				{#if selected && selected.valueKrw === null && !selectedHasSeries}
					<p class="hint" data-testid="ticker-proxy-note">개별 이력 없음 · 지수 대체로 계산해요</p>
				{/if}
			</div>

			<div class="fld span-all" data-testid="ticker-search">
				<label class="label-text" for="gf-ticker-search">다른 종목 검색 추가</label>
				<div class="search-row">
					<input
						id="gf-ticker-search"
						class="input"
						type="text"
						autocomplete="off"
						placeholder="종목코드 또는 이름 (예: NVDA, QQQ, 005930, 삼성전자)"
						data-testid="ticker-search-input"
						bind:value={searchQuery}
						onkeydown={(e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								void runSearch();
							}
						}}
					/>
					<button
						type="button"
						class="chip"
						disabled={searching}
						data-testid="ticker-search-btn"
						onclick={() => void runSearch()}>{searching ? '검색 중' : '검색'}</button
					>
				</div>
				{#if searchNotice}
					<p class="hint" data-testid="ticker-search-notice">{searchNotice}</p>
				{/if}
				{#if searchResults.length > 0 || showManualDirect}
					<div class="search-list" data-testid="ticker-search-results">
						{#each searchResults as item (item.id + ':' + item.ticker)}
							<button
								type="button"
								class="pick-item"
								data-testid="ticker-result-{item.ticker}"
								onclick={() => pickCandidate(item)}
							>
								<span class="pick-name">{item.name}</span>
								<span class="pick-meta"
									>{item.ticker} · {item.currency === 'USD' ? '해외' : '국내'}</span
								>
							</button>
						{/each}
						{#if showManualDirect && manualCandidate}
							<button
								type="button"
								class="pick-item"
								data-testid="ticker-manual-add"
								onclick={() => pickCandidate(manualCandidate)}
							>
								<span class="pick-name">직접 추가: {manualCandidate.ticker}</span>
								<span class="pick-meta"
									>{manualCandidate.currency === 'USD' ? '해외(USD)' : '국내(KRW)'}</span
								>
							</button>
						{/if}
					</div>
				{/if}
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
			<div class="group-body">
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
							<p class="need">
								환율 연 변화를 정하기 전에는 달러 자산의 원화 결과를 만들지 않아요.
							</p>
							<button type="button" class="chip" onclick={() => (form.fxChangePct = '0')}>
								변화 없음(0%)으로 정하기
							</button>
						</div>
					{/if}
				{/if}
				{@render num('inflationPct', '물가 상승률', '%', '한국 물가는 직접 넣어요')}
			</div>
		</details>

		<details class="group">
			<summary>코어·위성 개별 종목 세부 (선택)</summary>
			<div class="group-body">
				{@render num(
					'stockDiscountPct',
					'종목 기대수익률 할인폭',
					'%p',
					'지수 기대수익률에서 이만큼 낮춰 잡아요'
				)}
				{@render num('stockVolPct', '종목 연 변동성', '%')}
				{@render num('satelliteWeightPct', '위성(개별 종목) 비중', '%')}
			</div>
		</details>

		<details class="group">
			<summary>수수료·세금 (직접 입력)</summary>
			<div class="group-body">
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
			</div>
		</details>

		<details class="group">
			<summary>내 상황 (선택)</summary>
			<div class="group-body">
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
			</div>
		</details>
	</form>
</Card>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.quickbar {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--color-line);
	}
	.draft-note {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
		line-height: 1.45;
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
	/* G14a: <details> 자체에 display:grid를 쓰지 않아 접힌/열린 섹션 하단 공백 스크롤 버그 방지 */
	.group {
		display: block;
		border-top: 1px solid var(--color-line);
		padding-top: 8px;
	}
	.group > summary {
		cursor: pointer;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
		min-height: var(--size-touch);
		display: flex;
		align-items: center;
	}
	.group-body {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
		padding-top: 8px;
	}
	.group-body > .lead,
	.group-body > .need,
	.lead2,
	.span-all {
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
	.inwrap,
	.search-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.inwrap .input,
	.search-row .input {
		flex: 1;
		min-width: 0;
	}
	.search-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 4px;
	}
	.pick-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		width: 100%;
		min-height: 44px;
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
	}
	.pick-name {
		font-weight: 600;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pick-meta {
		flex: none;
		font-size: var(--text-xs);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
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
		min-width: 44px;
		min-height: 44px;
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
	.chip.ghost {
		background: transparent;
		color: var(--color-muted);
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
		.group-body {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
