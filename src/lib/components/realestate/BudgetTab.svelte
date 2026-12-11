<script lang="ts">
	/**
	 * B6 내 집 마련 예산 계산기. 부동산 탭의 지연 청크(처음 번들에 넣지 않음).
	 * - 자기자금·월 저축은 가계 요약에서 가져오되 직접 넣을 수 있다. 대출·금리·기간·세율은 사용자가 넣는다(기본 빈칸).
	 * - 입력값은 이 기기(localStorage)에만 저장한다. 서버·DB로 보내지 않는다.
	 * - 모든 숫자는 '가정 기반 · 예상'(저축은 매달 같고, 단지 가격은 지금 그대로).
	 */
	import { tick, untrack } from 'svelte';
	import { revealListTop } from '$lib/nav/listTop';
	import Card from '$lib/components/ui/Card.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import type { BudgetPageData } from '$lib/realestate/budgetData';
	import { packCanInputs } from '$lib/realestate/budgetFlag';
	import {
		BUDGET_STORAGE_KEY,
		CAN_STORAGE_KEY,
		DEFAULT_FORM,
		HORIZON_MONTHS,
		canInputsOf,
		evaluateCandidates,
		fmtMan,
		fmtMonths,
		hhOwnMan,
		hhSavingMan,
		limitOf,
		loadForm,
		resolveParams,
		saveForm,
		type BudgetForm,
		type CandidateView
	} from '$lib/realestate/budget';

	let {
		data,
		onretry
	}: {
		data: BudgetPageData | null;
		onretry?: () => void;
	} = $props();

	const store = typeof localStorage === 'undefined' ? null : localStorage;
	const hadSaved = !!store?.getItem(BUDGET_STORAGE_KEY);

	let form = $state<BudgetForm>(untrack(() => loadForm(store)));
	let open = $state(!hadSaved);
	let showAll = $state(false);
	let saveFailed = $state(false);

	const hh = $derived(data?.hh ?? null);
	const resolved = $derived(resolveParams(form, hh));
	const params = $derived(resolved.params);
	const limit = $derived(params ? limitOf(params) : null);
	const views = $derived<CandidateView[]>(
		params && data ? evaluateCandidates(data.candidates, params, form) : []
	);
	const shown = $derived(form.onlyMatch ? views.filter((v) => v.match) : views);
	const matchCount = $derived(views.filter((v) => v.match).length);
	const LIMIT_ROWS = 40;
	const rows = $derived(showAll ? shown : shown.slice(0, LIMIT_ROWS));
	// B16(t575): 후보는 '내 기준 먼저'로 정렬되고 40곳까지만 그려서, 기준 밖 단지가 40번째 뒤에만 있으면
	// 체크해도 보이는 목록이 그대로였다(필터는 됐지만 티가 안 남). 기준 밖이 시작되는 줄에 구분 머리를 달고,
	// 체크를 바꾸면 '더 보기'를 접고 목록 시작으로 돌아가며, 머리 문구에 숨긴 수를 적는다.
	const outCount = $derived(views.length - matchCount);
	const firstOut = $derived(form.onlyMatch ? -1 : rows.findIndex((v) => !v.match));
	const hiddenOut = $derived(showAll ? 0 : shown.slice(LIMIT_ROWS).filter((v) => !v.match).length);
	let candsEl = $state<HTMLElement>();
	async function toggleOnlyMatch(on: boolean) {
		set('onlyMatch', on);
		showAll = false;
		await tick();
		if (candsEl) revealListTop(candsEl);
	}

	const stockOn = $derived(form.withStock ?? hh?.stockDefaultOn ?? false);

	// 입력이 바뀌면 이 기기에만 저장한다(저장 못 해도 계산은 계속).
	$effect(() => {
		// 값만 얕게 복사한다(전부 문자열·불리언). $state.snapshot은 모든 화면이 나눠 쓰는 런타임 묶음에 코드를 더해 쓰지 않는다.
		const snapshot: BudgetForm = { ...form };
		saveFailed = !saveForm(store, snapshot);
	});

	// 관심 단지 카드의 '가능' 표시용(7일 안에서만 쓴다). B10: 가능 여부를 가르는 입력(p)을 남겨 관심 단지 탭이 지금 가격으로
	// 직접 다시 가르게 하고, 옛 방식 id 목록도 함께 남긴다(입력을 못 읽는 경우의 대비).
	$effect(() => {
		if (!store || !data || data.candError) return;
		try {
			const ids = params
				? untrack(() => evaluateCandidates(data.candidates, params, form))
						.filter((v) => v.status.kind === 'now')
						.map((v) => v.c.id)
				: [];
			store.setItem(
				CAN_STORAGE_KEY,
				JSON.stringify({
					at: Date.now(),
					ids,
					p: params ? packCanInputs(canInputsOf(params)) : null
				})
			);
		} catch {
			/* 저장 불가(사생활 보호 모드 등)면 표시만 건너뛴다 */
		}
	});

	function set<K extends keyof BudgetForm>(k: K, v: BudgetForm[K]) {
		form[k] = v;
	}
	function reset() {
		form = { ...DEFAULT_FORM };
	}
	const onText = (k: keyof BudgetForm) => (e: Event) =>
		set(k, (e.currentTarget as HTMLInputElement).value as never);

	const BASIS = [
		{ value: 'med' as const, label: '실거래 중앙값' },
		{ value: 'ask' as const, label: '호가 하단' }
	];
	const MODE = [
		{ value: 'ltv' as const, label: '비율(%)' },
		{ value: 'amount' as const, label: '금액' }
	];
	const basisLabel = $derived(form.basis === 'ask' ? '호가 하단' : '실거래 중앙값');

	const MISS = { region: '지역', price: '가격', households: '세대수' } as const;

	function statusText(v: CandidateView): string {
		const s = v.status;
		if (s.kind === 'now') return '지금 가능';
		if (s.kind === 'later') return `${fmtMonths(s.months)} 뒤 가능`;
		if (s.kind === 'hard')
			return s.why === 'no_saving'
				? '어려움 · 저축이 0'
				: `어려움 · ${HORIZON_MONTHS / 12}년 안에 못 모음`;
		return '가격 자료 없음';
	}
</script>

{#if !data}
	<Card>
		<ErrorState
			title="예산 자료를 불러오지 못했어요"
			desc="잠시 뒤 다시 시도해 주세요."
			{onretry}
		/>
	</Card>
{:else}
	<div class="bt" data-testid="budget-tab">
		<Card title="내 집 마련 예산" sub="가정 기반 · 예상">
			<p class="lead">
				가계의 자산·저축과 직접 넣은 대출 조건으로, 지금 살 수 있는 가격과 후보 단지를 어림해 봐요.
				입력값은 <strong>이 기기에만</strong> 저장돼요.
			</p>

			<div class="limit" data-testid="budget-limit" aria-live="polite">
				{#if resolved.issues.length}
					<ul class="issues" role="alert">
						{#each resolved.issues as t (t)}<li>{t}</li>{/each}
					</ul>
				{:else if limit}
					<span class="k">지금 살 수 있는 가격(한도)</span>
					<strong class="big" data-testid="budget-max">
						{Number.isFinite(limit.price) ? `최대 ${fmtMan(limit.price)}` : '제한 없음'}
					</strong>
					{#if Number.isFinite(limit.price)}
						<dl class="parts">
							<div>
								<dt>자기자금</dt>
								<dd>{fmtMan(limit.own)}</dd>
							</div>
							<div>
								<dt>+ 대출</dt>
								<dd>{fmtMan(limit.loan)}</dd>
							</div>
							<div>
								<dt>− 취득세·중개비</dt>
								<dd>{fmtMan(limit.costs)}</dd>
							</div>
							{#if limit.payment !== null}
								<div>
									<dt>월 상환액</dt>
									<dd>{fmtMan(limit.payment)}</dd>
								</div>
							{/if}
						</dl>
					{/if}
				{/if}
			</div>

			{#if resolved.notes.length}
				<ul class="notes">
					{#each resolved.notes as t (t)}<li>{t}</li>{/each}
				</ul>
			{/if}

			<button
				type="button"
				class="tgl"
				aria-expanded={open}
				aria-controls="budget-form"
				data-testid="budget-toggle"
				onclick={() => (open = !open)}
			>
				<span>{open ? '가정 값 접기' : '가정 값 바꾸기'}</span>
				<svg class="chev" class:open viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
					><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
				>
			</button>
			<div id="budget-form" class="fold" class:open>
				<div class="fold-in" inert={!open}>
					<form class="form" onsubmit={(e) => e.preventDefault()}>
						<fieldset>
							<legend>자기자금</legend>
							{#if hh}
								<p class="hint">
									가계 {hh.month} 기준 · 순자산 {fmtMan(hh.netKrw / 1e4)}
									{#if hh.missing}· 잔액 없는 계좌 {hh.missing}개{/if}
									{#if hh.oldest && hh.oldest < hh.month}· 가장 오래된 잔액 {hh.oldest}{/if}
								</p>
								<label class="chk">
									<input
										type="checkbox"
										checked={stockOn}
										disabled={hh.stockKrw === null}
										onchange={(e) => set('withStock', e.currentTarget.checked)}
									/>
									<span>주식 평가금액 포함{hh.stockKrw === null ? ' (자료 없음)' : ''}</span>
								</label>
								<label class="chk">
									<input
										type="checkbox"
										checked={form.withHome}
										onchange={(e) => set('withHome', e.currentTarget.checked)}
									/>
									<span>가계에 적은 부동산 자산 포함</span>
								</label>
							{:else}
								<p class="hint">
									{data.hhState === 'error'
										? '가계 자료를 읽지 못했어요. 직접 넣어 주세요.'
										: '가계 자료가 없어요. 직접 넣어 주세요.'}
								</p>
							{/if}
							<label class="f">
								<span class="lt">직접 입력 (만 원)</span>
								<input
									class="input"
									inputmode="decimal"
									placeholder={hh
										? `비우면 가계 값 ${Math.round(hhOwnMan(hh, stockOn, form.withHome)).toLocaleString('ko-KR')}`
										: '예: 15000'}
									value={form.ownMan}
									oninput={onText('ownMan')}
								/>
							</label>
							<label class="f">
								<span class="lt">월 저축 직접 입력 (만 원)</span>
								<input
									class="input"
									inputmode="decimal"
									placeholder={hh
										? `비우면 가계 값 ${Math.round(hhSavingMan(hh)).toLocaleString('ko-KR')}`
										: '예: 150'}
									value={form.savingMan}
									oninput={onText('savingMan')}
								/>
							</label>
						</fieldset>

						<fieldset>
							<legend>대출 (비우면 대출 없음)</legend>
							<div class="f">
								<span class="lt">대출 한도 방식</span>
								<SegmentedControl
									ariaLabel="대출 한도 방식"
									options={MODE}
									value={form.loanMode}
									onchange={(v) => set('loanMode', v)}
								/>
							</div>
							{#if form.loanMode === 'ltv'}
								<label class="f">
									<span class="lt">대출 비율 LTV (%)</span>
									<input
										class="input"
										inputmode="decimal"
										value={form.ltvPct}
										oninput={onText('ltvPct')}
									/>
								</label>
							{:else}
								<label class="f">
									<span class="lt">대출 금액 (만 원)</span>
									<input
										class="input"
										inputmode="decimal"
										value={form.loanMan}
										oninput={onText('loanMan')}
									/>
								</label>
							{/if}
							<label class="f">
								<span class="lt">연 금리 (%)</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.ratePct}
									oninput={onText('ratePct')}
								/>
							</label>
							<label class="f">
								<span class="lt">상환 기간 (년)</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.years}
									oninput={onText('years')}
								/>
							</label>
							<label class="f">
								<span class="lt">월 상환 한도 (만 원, 비우면 한도 없음)</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.payMan}
									oninput={onText('payMan')}
								/>
							</label>
						</fieldset>

						<fieldset>
							<legend>부대비용 (비우면 0%)</legend>
							<label class="f">
								<span class="lt">취득세율 (%)</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.acqPct}
									oninput={onText('acqPct')}
								/>
							</label>
							<label class="f">
								<span class="lt">중개 수수료율 (%)</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.brokerPct}
									oninput={onText('brokerPct')}
								/>
							</label>
						</fieldset>

						<fieldset>
							<legend>가격 기준</legend>
							<SegmentedControl
								ariaLabel="가격 기준"
								options={BASIS}
								value={form.basis}
								onchange={(v) => set('basis', v)}
							/>
						</fieldset>

						<fieldset>
							<legend>내 매수 기준</legend>
							<label class="f">
								<span class="lt">지역 (쉼표로 구분, 비우면 전체)</span>
								<input class="input" value={form.regions} oninput={onText('regions')} />
							</label>
							<label class="f">
								<span class="lt">가격 상한 (만 원)</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.maxPriceMan}
									oninput={onText('maxPriceMan')}
								/>
							</label>
							<label class="f">
								<span class="lt">최소 세대수</span>
								<input
									class="input"
									inputmode="decimal"
									value={form.minHouseholds}
									oninput={onText('minHouseholds')}
								/>
							</label>
						</fieldset>

						<div class="actions">
							<button type="button" class="ghost" onclick={reset}>처음 값으로</button>
							{#if saveFailed}<span class="hint">이 기기에 저장하지 못했어요. 계산은 계속돼요.</span
								>{/if}
						</div>
					</form>
				</div>
			</div>
		</Card>

		<Card title="후보 단지" sub={data.priceAsOf ? `가격 기준일 ${data.priceAsOf}` : undefined}>
			{#if data.candError}
				<ErrorState title="후보 단지를 불러오지 못했어요" desc={data.candError} {onretry} />
			{:else if !params}
				<p class="empty">위 입력을 먼저 바로잡아 주세요.</p>
			{:else if data.candidates.length === 0}
				<p class="empty">후보 단지가 없어요. 관심 단지를 먼저 추가해 주세요.</p>
			{:else}
				<div class="cand-head">
					<p class="hint" data-testid="budget-count" aria-live="polite">
						{basisLabel} 기준 · 전체 {views.length}곳 중 내 기준 {matchCount}곳{form.onlyMatch &&
						outCount > 0
							? ` · 기준 밖 ${outCount}곳 숨김`
							: outCount === 0
								? ' · 모두 기준 안'
								: ''}
					</p>
					<label class="chk">
						<input
							type="checkbox"
							checked={form.onlyMatch}
							onchange={(e) => toggleOnlyMatch(e.currentTarget.checked)}
						/>
						<span>내 기준만 보기</span>
					</label>
				</div>
				{#if shown.length === 0}
					<p class="empty">조건에 맞는 단지가 없어요.</p>
				{:else}
					<ul class="cands" data-testid="budget-cands" tabindex="-1" bind:this={candsEl}>
						{#each rows as v, i (v.c.id)}
							{#if i === firstOut}
								<li class="out-head" data-testid="budget-out-head">
									기준 밖 {outCount}곳
								</li>
							{/if}
							<li class="cand" data-status={v.status.kind} data-match={v.match}>
								<div class="c-main">
									<strong class="c-name">{v.c.name}</strong>
									<span class="c-meta">
										{v.c.region}{v.c.households !== null
											? ` · ${v.c.households.toLocaleString('ko-KR')}세대`
											: ''}
									</span>
									<span class="c-meta">
										{v.price !== null ? fmtMan(v.price) : '가격 없음'}
										{#if v.price !== null}({basisLabel}{v.c.priceAsOf && form.basis === 'med'
												? ` · ${v.c.priceAsOf}`
												: ''}){/if}
									</span>
								</div>
								<div class="c-side">
									<span class="st st-{v.status.kind}">{statusText(v)}</span>
									{#if v.status.kind !== 'noprice' && v.loan > 0}
										<span class="c-meta">
											대출 {fmtMan(v.loan)}{v.payment !== null ? ` · 월 ${fmtMan(v.payment)}` : ''}
										</span>
									{/if}
									<span class="c-meta">
										{v.match ? '내 기준 맞음' : `기준 밖: ${v.miss.map((m) => MISS[m]).join('·')}`}
									</span>
								</div>
							</li>
						{/each}
					</ul>
					{#if !showAll && shown.length > LIMIT_ROWS}
						<button type="button" class="ghost more" onclick={() => (showAll = true)}>
							{shown.length - LIMIT_ROWS}곳 더 보기{#if !form.onlyMatch && hiddenOut > 0}
								· 기준 밖 {hiddenOut}곳 포함{/if}
						</button>
					{/if}
				{/if}
			{/if}
		</Card>

		<p class="foot">
			가정 기반 · 예상이에요. 월 저축은 매달 같다고 보고, 단지 가격은 지금 그대로, 투자 수익은 넣지
			않았어요. 세금·대출 규제는 코드에 넣지 않았으니 직접 확인해서 넣어 주세요. 투자 조언이
			아니에요.
		</p>
	</div>
{/if}

<style>
	.bt {
		display: grid;
		gap: 16px;
		min-width: 0;
		animation: bt-in var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out);
	}
	@keyframes bt-in {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	.lead,
	.hint,
	.notes,
	.foot,
	.empty {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.lead {
		margin-bottom: 12px;
	}
	.lead strong {
		color: var(--color-text);
		font-weight: 600;
	}
	.limit {
		display: grid;
		gap: 4px;
		padding: 12px 0;
		border-top: 1px solid var(--color-line);
		border-bottom: 1px solid var(--color-line);
	}
	.k {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.big {
		font-size: var(--text-2xl, 1.5rem);
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--color-accent);
		font-variant-numeric: tabular-nums;
	}
	.parts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		gap: 8px 16px;
		margin-top: 8px;
	}
	.parts div {
		display: grid;
		gap: 2px;
	}
	.parts dt {
		font-size: var(--text-xs, 0.75rem);
		color: var(--color-muted);
	}
	.parts dd {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.issues {
		margin: 0;
		padding-left: 18px;
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	.notes {
		margin: 8px 0 0;
		padding-left: 18px;
	}
	.tgl {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		margin-top: 12px;
		padding: 0 12px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.tgl:hover {
		background: var(--color-surface-2);
	}
	.chev {
		transition: transform var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out);
	}
	.chev.open {
		transform: rotate(180deg);
	}
	.fold {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out);
	}
	.fold.open {
		grid-template-rows: 1fr;
	}
	.fold-in {
		overflow: hidden;
		min-height: 0;
	}
	.form {
		display: grid;
		gap: 16px;
		padding-top: 14px;
	}
	fieldset {
		display: grid;
		gap: 10px;
		min-width: 0;
		border: 0;
		padding: 0;
		margin: 0;
	}
	legend {
		font-weight: 600;
		margin-bottom: 6px;
	}
	.f {
		display: grid;
		gap: 4px;
	}
	.lt {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.chk {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--size-touch, 44px);
		font-size: var(--text-sm);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.ghost {
		min-height: 40px;
		padding: 0 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.ghost:hover {
		background: var(--color-surface-2);
	}
	.cand-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 4px 12px;
		margin-bottom: 8px;
	}
	.cands {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.cand {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 4px 12px;
		padding: 12px 0;
		border-top: 1px solid var(--color-line);
	}
	.cands:focus {
		outline: none;
	}
	.out-head {
		padding: 16px 0 8px;
		border-top: 1px solid var(--color-line);
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-muted);
	}
	.cand[data-match='false'] .c-name {
		color: var(--color-muted);
	}
	.c-main,
	.c-side {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.c-side {
		text-align: right;
		justify-items: end;
	}
	.c-name {
		overflow-wrap: anywhere;
	}
	.c-meta {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.st {
		font-weight: 600;
		font-size: var(--text-sm);
	}
	.st-now {
		color: var(--color-accent);
	}
	.st-hard,
	.st-noprice {
		color: var(--color-muted);
	}
	.more {
		margin-top: 8px;
	}
	.foot {
		padding: 0 4px;
	}
	@media (max-width: 480px) {
		.cand {
			grid-template-columns: minmax(0, 1fr);
		}
		.c-side {
			text-align: left;
			justify-items: start;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bt,
		.fold,
		.chev {
			animation: none;
			transition: none;
		}
	}
</style>
