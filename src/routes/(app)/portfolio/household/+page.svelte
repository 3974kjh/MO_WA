<script lang="ts">
	/**
	 * 포트폴리오 › 자산·현금흐름 (t502). 예금·적금·보험·연금·현금·부동산·기타 자산과 대출, 수입·고정지출·변동지출·저축,
	 * 구글 시트 같은 월별 입력, 자산 추이·수입 지출·미래 예상 그래프. 주식은 포트폴리오 평가금액을 한 줄로(읽기만).
	 * 무거운 부분(그래프·시트·예상·등록 시트)은 지연 청크. 실제 그래프는 입력한 값만, 예정·예상은 표시해서 구분한다.
	 */
	import { onMount } from 'svelte';
	import { invalidateAll, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Card from '$lib/components/ui/Card.svelte';
	import CashFlow from '$lib/components/flow/CashFlow.svelte';
	import Banner from '$lib/components/ui/Banner.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import ChartPending from '$lib/components/charts/ChartPending.svelte';
	import LazyChart from '$lib/components/charts/LazyChart.svelte';
	import { lazyImport } from '$lib/lazyImport';
	import { slideIndicator } from '$lib/actions/slideIndicator';
	import {
		addMonths,
		ACCOUNT_KINDS,
		CYCLE_LABEL,
		DIR_LABEL,
		FLOW_DIRS,
		HH_DEFAULT_SETTINGS,
		KIND_LABEL,
		isLiability,
		monthLabel,
		monthRange,
		wonShort,
		wonText,
		type FlowDir,
		type HhAccount,
		type HhFlow
	} from '$lib/household/model';
	import {
		assetHistory,
		completeHistory,
		cellMap,
		latestBalances,
		monthCash,
		totals,
		type MonthCash
	} from '$lib/household/calc';
	import type { ItemTarget } from '$lib/components/household/HhItemSheet.svelte';
	import type { BarMonth } from '$lib/components/household/HhBars.svelte';

	let { data } = $props();

	const lineChunk = lazyImport(() => import('$lib/components/household/HhLine.svelte'));
	const barChunk = lazyImport(() => import('$lib/components/household/HhBars.svelte'));
	const gridChunk = lazyImport(() => import('$lib/components/household/HhGrid.svelte'));
	const projChunk = lazyImport(() => import('$lib/components/household/HhProjection.svelte'));
	const sheetChunk = lazyImport(() => import('$lib/components/household/HhItemSheet.svelte'));
	// 홈·포트폴리오와 같은 트리맵 청크(같은 파일이라 한 번 받으면 함께 쓴다)
	const tmChunk = lazyImport(() => import('$lib/components/charts/TreemapChart.svelte'));
	const loadTm = () => tmChunk.load();

	// 좁은 화면: 지금 탭(맨 끝)이 잘리지 않게 탭 줄을 끝으로 민다
	let tabsEl = $state<HTMLElement | null>(null);
	$effect(() => {
		if (tabsEl && tabsEl.scrollWidth > tabsEl.clientWidth) tabsEl.scrollLeft = tabsEl.scrollWidth;
	});

	type View = 'summary' | 'sheet' | 'items' | 'future';
	const VIEWS: { value: View; label: string }[] = [
		{ value: 'summary', label: '요약' },
		{ value: 'sheet', label: '월별 입력' },
		{ value: 'items', label: '항목 관리' },
		{ value: 'future', label: '미래 예상' }
	];
	const fromHash = (h: string): View =>
		(VIEWS.find((v) => `#${v.value}` === h)?.value ?? 'summary') as View;
	// SSR은 해시를 모른다 → 처음엔 요약, 하이드레이션 뒤 해시로 바꾼다(포트폴리오 화면과 같은 방식)
	let view = $state<View>('summary');
	onMount(() => {
		view = fromHash(location.hash);
	});
	function go(v: View) {
		view = v;
		// 얕은 이동(다시 불러오기 없음): 주소의 #만 바꾼다
		const base = resolve('/portfolio/household');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve 결과에 #만 붙인다
		replaceState(v === 'summary' ? base : `${base}#${v}`, page.state);
	}

	const action = resolve('/portfolio/household');
	let month = $derived(data.month);
	let hh = $derived(
		data.hh ?? {
			accounts: [] as HhAccount[],
			flows: [] as HhFlow[],
			settings: { ...HH_DEFAULT_SETTINGS },
			settingsSaved: false,
			balances: [],
			flowValues: [],
			truncated: false
		}
	);
	let ready = $derived(!data.hhMissing && !data.hhError);
	let bal = $derived(cellMap(hh.balances));
	let fv = $derived(cellMap(hh.flowValues));
	let latest = $derived(latestBalances(hh.accounts, bal, month));
	let stockNow = $derived(data.stock.nowKrw);
	let tot = $derived(totals(hh.accounts, latest, stockNow));
	let next = $derived(addMonths(month, 1));
	let cashNow = $derived(monthCash(hh.flows, fv, month, 'mixed'));
	let cashNext = $derived(monthCash(hh.flows, fv, next, 'plan'));
	let stockMonthly = $derived(new Map(data.stock.monthly));
	let histAll = $derived(assetHistory(hh.accounts, bal, stockMonthly));
	// 그래프·증감은 빠진 계좌 없이 적은 달만(앞 달 값으로 채우지 않는다)
	let hist = $derived(completeHistory(histAll));
	let skipped = $derived(histAll.filter((p) => p.entered < p.known));
	let activeAcc = $derived(hh.accounts.filter((a) => !a.archived));
	let activeFlows = $derived(hh.flows.filter((f) => !f.archived));
	let empty = $derived(activeAcc.length === 0 && activeFlows.length === 0);

	let bars = $derived.by((): BarMonth[] => {
		const past = monthRange(addMonths(month, -11), month).map((m) => {
			const c = monthCash(hh.flows, fv, m, m === month ? 'mixed' : 'actual');
			return toBar(c, false, m !== month && c.actual === 0);
		});
		const fut = monthRange(addMonths(month, 1), addMonths(month, 6)).map((m) =>
			toBar(monthCash(hh.flows, fv, m, 'plan'), true, false)
		);
		return [...past, ...fut];
	});
	function toBar(c: MonthCash, planned: boolean, emptyMonth: boolean): BarMonth {
		return {
			label:
				c.month.slice(5) === '01'
					? `${c.month.slice(2, 4)}.1`
					: monthLabel(c.month, 'short').replace('월', ''),
			title: monthLabel(c.month),
			income: c.income,
			out: c.fixed + c.variable,
			saving: c.saving,
			left: c.left,
			fixed: c.fixed,
			variable: c.variable,
			planned,
			empty: emptyMonth
		};
	}
	let hasBars = $derived(bars.some((b) => b.income + b.out + b.saving > 0));

	let sheet = $state<ItemTarget | null>(null);
	let sheetLoaded = $state(false);
	function openItem(t: ItemTarget) {
		sheetLoaded = true;
		sheet = t;
	}
	const refresh = () => invalidateAll();
	let showArchived = $state(false);

	const won = (v: number) => wonText(v);
	const signed = (v: number) => `${v < 0 ? '\u2212' : ''}${wonText(Math.abs(v))}`;
	let histLast = $derived(hist.length ? hist[hist.length - 1] : null);
	let histPrev = $derived(hist.length > 1 ? hist[hist.length - 2] : null);
	let netChange = $derived(histLast && histPrev ? histLast.net - histPrev.net : null);
	let nextFixed = $derived(cashNext.items.filter((i) => i.flow.direction !== 'income').slice(0, 6));
	let monthlyIncome = $derived(cashNext.income);
	let incomeNextYear = $derived(
		hh.flows
			.filter((f) => !f.archived && f.direction === 'income' && f.cycle === 'monthly')
			.reduce(
				(s, f) => s + (f.grows ? f.amount * (1 + hh.settings.income_growth_pct / 100) : f.amount),
				0
			)
	);
	// 트리맵 ① 자산 구성: 계좌마다 가장 최근에 적은 잔액(대출은 칸에 넣지 않고 따로 적는다)
	type AssetBy = 'account' | 'kind';
	const ASSET_BY: { value: AssetBy; label: string }[] = [
		{ value: 'account', label: '계좌별' },
		{ value: 'kind', label: '종류별' }
	];
	let assetBy = $state<AssetBy>('account');
	let stockIn = $derived(
		hh.settings.include_stocks && stockNow != null && stockNow > 0 ? stockNow : 0
	);
	let assetItems = $derived.by(() => {
		const rows = activeAcc
			.filter((a) => !isLiability(a.kind))
			.flatMap((a) => {
				const b = latest.get(a.id);
				return b && b.value > 0 ? [{ a, v: b.value }] : [];
			});
		let out: { label: string; value: number }[];
		if (assetBy === 'kind') {
			const m: Partial<Record<string, number>> = {};
			for (const { a, v } of rows) m[KIND_LABEL[a.kind]] = (m[KIND_LABEL[a.kind]] ?? 0) + v;
			out = Object.entries(m).map(([label, value]) => ({ label, value: value ?? 0 }));
		} else out = rows.map(({ a, v }) => ({ label: a.name, value: v }));
		if (stockIn > 0) out.push({ label: '주식', value: stockIn });
		return out;
	});
	let assetSum = $derived(assetItems.reduce((s, i) => s + i.value, 0));

	// 트리맵 ② 이번 달 현금흐름: 적은 값 우선, 없으면 예정 금액(요약 카드와 같은 값)
	type CashBy = 'out' | 'in';
	const CASH_BY: { value: CashBy; label: string }[] = [
		{ value: 'out', label: '나가는 돈' },
		{ value: 'in', label: '수입' }
	];
	let cashBy = $state<CashBy>('out');
	let cashItems = $derived(
		cashNow.items
			.filter((i) => (cashBy === 'in') === (i.flow.direction === 'income') && i.value > 0)
			.map((i) => ({ label: i.flow.name, value: i.value }))
	);
	let cashSum = $derived(cashItems.reduce((s, i) => s + i.value, 0));

	const PORTFOLIO_TABS = [
		{ href: '/portfolio#holdings', label: '보유·매수 계획' },
		{ href: '/portfolio#weights', label: '자산 비중' },
		{ href: '/portfolio#queue', label: '변경 요청' }
	] as const;
</script>

<svelte:head><title>자산·현금흐름 · MO_WA</title></svelte:head>
<svelte:window onhashchange={() => (view = fromHash(location.hash))} />

{#snippet lazyBlock(
	load: () => Promise<{ default: unknown }>,
	props: Record<string, unknown>,
	h: 180 | 200 | 260 = 260
)}
	{#await load()}
		<ChartPending height={h} />
	{:then { default: Comp }}
		{@const C = Comp as import('svelte').Component<Record<string, unknown>>}
		<C {...props} />
	{:catch}
		<ChartPending height={h} failed onretry={() => location.reload()} />
	{/await}
{/snippet}

{#snippet cashCol(c: MonthCash, plan: boolean)}
	<dl class="cash">
		<div>
			<dt>수입</dt>
			<dd class="num acc">{won(c.income)}<small>원</small></dd>
		</div>
		<div>
			<dt>고정지출</dt>
			<dd class="num">{won(c.fixed)}<small>원</small></dd>
		</div>
		<div>
			<dt>변동지출</dt>
			<dd class="num">{won(c.variable)}<small>원</small></dd>
		</div>
		<div>
			<dt>저축·투자</dt>
			<dd class="num">{won(c.saving)}<small>원</small></dd>
		</div>
		<div class="left">
			<dt>남는 돈</dt>
			<dd class="num" class:mw-down={c.left < 0}>{signed(c.left)}<small>원</small></dd>
		</div>
	</dl>
	<p class="basis">
		{#if plan}등록한 예정 금액 {c.planned}건 기준{:else}입력 {c.actual}건 · 예정 {c.planned}건으로
			계산{/if}
	</p>
{/snippet}

<div class="hh">
	<nav class="tabs" aria-label="포트폴리오 구역" use:slideIndicator={'bar'} bind:this={tabsEl}>
		{#each PORTFOLIO_TABS as t (t.href)}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a href={resolve('/portfolio') + t.href.slice('/portfolio'.length)}>{t.label}</a>
		{/each}
		<a href={action} aria-current="true">자산·현금흐름</a>
	</nav>

	{#if data.hhMissing}
		<Banner tone="info"
			>자산·현금흐름 저장소를 <b>준비하고 있어요</b>. 준비가 끝나면 예금·적금·보험·고정지출 같은
			항목을 여기서 등록할 수 있어요.</Banner
		>
	{:else if data.hhError}
		<ErrorState desc="잠시 후 다시 시도해 주세요." onretry={refresh} />
	{/if}

	<section class="hero" aria-label="내 전체 자산">
		<div class="net">
			<span class="lbl">순자산 <span class="asof">자산 − 부채 · 최근 입력 기준</span></span>
			<b class="big num" title="{won(tot.net)}원">{wonShort(tot.net)}<small>원</small></b>
			{#if netChange != null && histPrev}
				<span class="chg"
					><b class="num" class:mw-up={netChange > 0} class:mw-down={netChange < 0}
						>{netChange > 0 ? '▲ +' : netChange < 0 ? '▼ \u2212' : ''}{wonShort(
							Math.abs(netChange)
						)}원</b
					>
					<span
						>{monthLabel(histLast!.month, 'short')} 잔액 · {monthLabel(histPrev.month, 'short')} 대비</span
					></span
				>
			{/if}
		</div>
		<dl class="tiles">
			<div>
				<dt>총자산</dt>
				<dd class="num">{wonShort(tot.assets)}<small>원</small></dd>
				<span class="ft"
					>{tot.stock != null && tot.stock > 0
						? `주식 ${wonShort(tot.stock)}원 포함`
						: '주식 평가금액 없음'}</span
				>
			</div>
			<div>
				<dt>부채</dt>
				<dd class="num">{wonShort(tot.liabilities)}<small>원</small></dd>
				<span class="ft">대출 남은 원금</span>
			</div>
			<div>
				<dt>{monthLabel(month, 'short')} 남는 돈</dt>
				<dd class="num" class:mw-down={cashNow.left < 0}>
					{cashNow.left < 0 ? '\u2212' : ''}{wonShort(Math.abs(cashNow.left))}<small>원</small>
				</dd>
				<span class="ft">수입 − 지출 − 저축</span>
			</div>
			<div>
				<dt>{monthLabel(next, 'short')} 고정지출 <em>예정</em></dt>
				<dd class="num">{wonShort(cashNext.fixed)}<small>원</small></dd>
				<span class="ft">수입 예정 {wonShort(monthlyIncome)}원</span>
			</div>
		</dl>
		{#if tot.missing > 0}
			<p class="warn">
				잔액을 아직 적지 않은 계좌 {tot.missing}개는 빠져 있어요. ‘월별 입력’에서 적어 주세요.
			</p>
		{/if}
	</section>

	<div class="views">
		<SegmentedControl ariaLabel="자산·현금흐름 보기" options={VIEWS} value={view} onchange={go} />
	</div>

	{#if view === 'summary'}
		{#if empty && ready}
			<Card title="시작하기">
				<div class="start">
					<p>
						예금·적금·보험·연금·대출 같은 <b>자산·부채</b>와 월급·보험료·통신비·구독 같은
						<b>수입·지출</b>을 등록하면, 매달 값을 적어 <b>추이 그래프</b>와 <b>미래 예상 자산</b>을
						볼 수 있어요.
					</p>
					<div class="btns">
						<button
							type="button"
							class="btn-primary-m btn preset-filled-brand"
							onclick={() => openItem({ type: 'account', item: null })}>자산·부채 추가</button
						>
						<button
							type="button"
							class="btn preset-outlined-surface-500"
							onclick={() => openItem({ type: 'flow', item: null, direction: 'income' })}
							>수입·지출 추가</button
						>
					</div>
				</div>
			</Card>
		{/if}
		<div class="grid">
			<Card class="c-12" title="이번 달 · 다음 달">
				<div class="two">
					<div class="col">
						<h3>{monthLabel(month)} <span>이번 달</span></h3>
						{@render cashCol(cashNow, false)}
					</div>
					<div class="col">
						<h3>{monthLabel(next)} <span class="pl">예정</span></h3>
						{@render cashCol(cashNext, true)}
					</div>
					<div class="col">
						<h3>다음 달 나갈 돈 <span>큰 순서</span></h3>
						{#if nextFixed.length === 0}
							<p class="basis">등록한 지출·저축이 없어요.</p>
						{:else}
							<ul class="top">
								{#each nextFixed as it (it.flow.id)}
									<li>
										<span class="n"
											>{it.flow.name}<i>{it.flow.category} · {DIR_LABEL[it.flow.direction]}</i
											></span
										>
										<b class="num">{won(it.value)}</b>
									</li>
								{/each}
							</ul>
						{/if}
						<p class="basis">
							소득 인상률 <b>{hh.settings.income_growth_pct}%</b>/년 가정 → 1년 뒤 월 고정 수입 예상
							<b class="num">{wonShort(incomeNextYear)}원</b>
						</p>
					</div>
				</div>
				{#if cashNow.income || cashNow.fixed || cashNow.variable || cashNow.saving}
					<div class="flow">
						<h3>{monthLabel(month, 'short')} 돈의 흐름</h3>
						<CashFlow
							income={cashNow.income}
							fixed={cashNow.fixed}
							variable={cashNow.variable}
							saving={cashNow.saving}
							left={cashNow.left}
							label="{monthLabel(month)} 돈의 흐름"
						/>
					</div>
				{/if}
			</Card>

			<Card class="c-6" title="자산 구성" sub="계좌마다 가장 최근에 적은 잔액">
				{#snippet aside()}
					<SegmentedControl
						ariaLabel="자산 구성 묶음"
						options={ASSET_BY}
						value={assetBy}
						onchange={(v) => (assetBy = v)}
					/>
				{/snippet}
				{#if assetSum <= 0}
					<div class="ph">
						<b>아직 적은 자산 잔액이 없어요</b>
						<span>‘월별 입력’에서 예금·적금 같은 계좌 잔액을 적으면 비중이 칸으로 보여요.</span>
					</div>
				{:else}
					<LazyChart
						kind="treemap"
						load={loadTm}
						height={200}
						onretry={() => location.reload()}
						props={{
							items: assetItems,
							ariaLabel: assetBy === 'kind' ? '자산 종류별 비중' : '자산 계좌별 비중',
							total: assetSum,
							sub: '총자산',
							valueKind: 'KRW'
						}}
					/>
				{/if}
				{#if tot.liabilities > 0}
					<p class="basis">
						부채(대출) <b class="num">{won(tot.liabilities)}원</b>은 칸에 넣지 않았어요 · 빼면
						순자산
						<b class="num">{signed(assetSum - tot.liabilities)}원</b>
					</p>
				{/if}
				{#if stockNow != null && stockNow > 0 && !hh.settings.include_stocks}
					<p class="basis">주식은 ‘미래 예상’에서 빼도록 설정해 넣지 않았어요.</p>
				{/if}
				{#if tot.missing > 0}
					<p class="basis">잔액을 아직 적지 않은 계좌 {tot.missing}개는 빠져 있어요.</p>
				{/if}
			</Card>

			<Card
				class="c-6"
				title="이번 달 현금흐름"
				sub="{monthLabel(month)} · 적은 값 우선, 없으면 예정"
			>
				{#snippet aside()}
					<SegmentedControl
						ariaLabel="현금흐름 구성 보기"
						options={CASH_BY}
						value={cashBy}
						onchange={(v) => (cashBy = v)}
					/>
				{/snippet}
				{#if cashSum <= 0}
					<div class="ph">
						<b>{cashBy === 'in' ? '이번 달 수입이 없어요' : '이번 달 나가는 돈이 없어요'}</b>
						<span>‘항목 관리’에서 수입·지출을 등록하면 항목별 비중이 칸으로 보여요.</span>
					</div>
				{:else}
					<LazyChart
						kind="treemap"
						load={loadTm}
						height={200}
						onretry={() => location.reload()}
						props={{
							items: cashItems,
							ariaLabel:
								cashBy === 'in' ? '이번 달 수입 항목별 비중' : '이번 달 나가는 돈 항목별 비중',
							total: cashSum,
							sub: cashBy === 'in' ? '이번 달 수입' : '이번 달 나가는 돈',
							valueKind: 'KRW'
						}}
					/>
				{/if}
				{#if cashBy === 'out' && cashSum > 0}
					<p class="basis">
						고정지출 <b class="num">{won(cashNow.fixed)}원</b> · 변동지출
						<b class="num">{won(cashNow.variable)}원</b> · 저축·투자
						<b class="num">{won(cashNow.saving)}원</b>
					</p>
				{/if}
			</Card>

			<Card class="c-6" title="자산 추이" sub="입력한 달만 · 월말 잔액">
				{#if hist.length === 0}
					<div class="ph">
						{#if histAll.length === 0}
							<b>아직 입력한 잔액이 없어요</b>
							<span>‘월별 입력’에서 달마다 잔액을 적으면 그래프가 그려져요.</span>
						{:else}
							<b>모든 계좌를 적은 달이 아직 없어요</b>
							<span>한 달의 잔액을 계좌마다 모두 적으면 그 달부터 그래프에 나와요.</span>
						{/if}
					</div>
				{:else}
					{@render lazyBlock(() => lineChunk.load(), {
						labels: hist.map((p) => monthLabel(p.month, 'dot')),
						series: [
							{ name: '순자산', values: hist.map((p) => p.net), tone: 'accent', area: true },
							{ name: '총자산', values: hist.map((p) => p.assets), tone: 'gray' },
							{
								name: '부채',
								values: hist.map((p) => (p.liabilities > 0 ? p.liabilities : null)),
								tone: 'soft'
							}
						],
						title: (i: number) => monthLabel(hist[i].month),
						rows: (i: number) => {
							const p = hist[i];
							const prev = i > 0 ? hist[i - 1] : null;
							const d = prev ? p.net - prev.net : 0;
							return [
								{ label: '순자산', value: `${signed(p.net)}원`, strong: true },
								...(prev
									? [
											{
												label: '직전 입력 대비',
												value: `${d > 0 ? '▲ +' : d < 0 ? '▼ \u2212' : ''}${won(Math.abs(d))}원`,
												dir: d > 0 ? 'up' : d < 0 ? 'down' : 'flat'
											}
										]
									: []),
								...[...ACCOUNT_KINDS, 'stock' as const]
									.filter((k) => p.byKind[k] != null)
									.map((k) => ({
										label: k === 'stock' ? '주식' : KIND_LABEL[k],
										value: `${won(p.byKind[k]!)}원`
									})),
								...(p.entered < p.known
									? [{ label: '빠진 계좌', value: `${p.known - p.entered}개` }]
									: [])
							];
						},
						ariaLabel: '월별 자산 추이 (입력한 값)'
					})}
				{/if}
				{#if skipped.length > 0}
					{@const last = skipped[skipped.length - 1]}
					<p class="basis">
						빠진 계좌가 있는 달 {skipped.length}개는 그래프에서 뺐어요 · 최근 {monthLabel(
							last.month,
							'dot'
						)}
						{last.known}개 중 {last.entered}개 입력
					</p>
				{/if}
			</Card>

			<Card class="c-6" title="수입 · 지출" sub="지난 12달 입력 · 앞으로 6달 예정">
				{#if !hasBars}
					<div class="ph">
						<b>아직 수입·지출이 없어요</b>
						<span>‘항목 관리’에서 월급·고정지출을 등록하면 달마다 막대로 보여요.</span>
					</div>
				{:else}
					{@render lazyBlock(() => barChunk.load(), {
						months: bars,
						ariaLabel: '월별 수입과 지출'
					})}
				{/if}
			</Card>
		</div>
	{:else if view === 'sheet'}
		<Card title="월별 입력" sub="구글 시트처럼 칸에 적고 저장">
			{#if ready}
				{@render lazyBlock(() => gridChunk.load(), {
					accounts: hh.accounts,
					flows: hh.flows,
					balances: hh.balances,
					flowValues: hh.flowValues,
					month,
					action,
					onsaved: refresh
				})}
			{:else}
				<p class="basis">저장소가 준비되면 입력할 수 있어요.</p>
			{/if}
		</Card>
	{:else if view === 'items'}
		<div class="grid">
			<Card class="c-6" title="자산 · 부채">
				{#snippet aside()}
					<button
						type="button"
						class="add"
						disabled={!ready}
						onclick={() => openItem({ type: 'account', item: null })}>+ 추가</button
					>
				{/snippet}
				<ul class="items">
					<li class="it ro">
						<span class="n">주식<i>포트폴리오 평가금액 · 자동</i></span>
						<span class="v"
							><b class="num">{stockNow != null ? `${won(stockNow)}원` : '—'}</b><a
								href={resolve('/portfolio')}
								class="sub-link">보유 보기</a
							></span
						>
					</li>
					{#each ACCOUNT_KINDS as k (k)}
						{@const list = hh.accounts.filter((a) => a.kind === k && (showArchived || !a.archived))}
						{#if list.length}
							<li class="gh">{KIND_LABEL[k]}{isLiability(k) ? ' (부채)' : ''}</li>
							{#each list as a (a.id)}
								{@const b = latest.get(a.id)}
								<li>
									<button
										type="button"
										class="it"
										class:arch={a.archived}
										onclick={() => openItem({ type: 'account', item: a })}
									>
										<span class="n"
											>{a.name}<i
												>{[
													a.institution,
													a.annual_rate_pct != null ? `연 ${a.annual_rate_pct}%` : null,
													a.maturity_month ? `만기 ${monthLabel(a.maturity_month, 'dot')}` : null,
													a.archived ? '보관' : null
												]
													.filter(Boolean)
													.join(' · ') || KIND_LABEL[a.kind]}</i
											></span
										>
										<span class="v"
											>{#if b}<b class="num">{won(b.value)}원</b><i
													>{monthLabel(b.month, 'dot')} 입력</i
												>{:else}<i>잔액 없음</i>{/if}</span
										>
									</button>
								</li>
							{/each}
						{/if}
					{/each}
				</ul>
			</Card>
			<Card class="c-6" title="수입 · 지출 · 저축">
				{#snippet aside()}
					<button
						type="button"
						class="add"
						disabled={!ready}
						onclick={() => openItem({ type: 'flow', item: null, direction: 'fixed' })}
						>+ 추가</button
					>
				{/snippet}
				<ul class="items">
					{#each FLOW_DIRS as d (d)}
						{@const list = hh.flows.filter(
							(f) => f.direction === d && (showArchived || !f.archived)
						)}
						<li class="gh">
							{DIR_LABEL[d]}
							<button
								type="button"
								class="add sm"
								disabled={!ready}
								onclick={() => openItem({ type: 'flow', item: null, direction: d as FlowDir })}
								>+ {DIR_LABEL[d]}</button
							>
						</li>
						{#each list as f (f.id)}
							<li>
								<button
									type="button"
									class="it"
									class:arch={f.archived}
									onclick={() => openItem({ type: 'flow', item: f })}
								>
									<span class="n"
										>{f.name}<i
											>{f.category} · {CYCLE_LABEL[f.cycle]}{f.cycle === 'yearly'
												? ` ${Number(f.start_month.slice(5))}월`
												: ''} · {monthLabel(f.start_month, 'dot')}~{f.end_month
												? monthLabel(f.end_month, 'dot')
												: ''}{f.archived ? ' · 보관' : ''}</i
										></span
									>
									<span class="v"
										><b class="num" class:acc={d === 'income'}>{won(f.amount)}원</b></span
									>
								</button>
							</li>
						{:else}
							<li class="none">없음</li>
						{/each}
					{/each}
				</ul>
			</Card>
		</div>
		<label class="arch-t"
			><input type="checkbox" bind:checked={showArchived} /> 보관한 항목도 보기</label
		>
	{:else}
		<Card title="미래 예상 자산" sub="가정 기반 · 예상">
			{@render lazyBlock(() => projChunk.load(), {
				accounts: hh.accounts,
				flows: hh.flows,
				latest,
				stockKrw: stockNow,
				settings: hh.settings,
				saved: hh.settingsSaved,
				month,
				action,
				onsaved: refresh
			})}
		</Card>
	{/if}

	{#if hh.truncated}<p class="basis">기록이 많아 최근 것만 불러왔어요.</p>{/if}
</div>

{#if sheetLoaded}
	{#await sheetChunk.load() then { default: ItemSheet }}
		<ItemSheet
			target={sheet}
			accounts={hh.accounts}
			settings={hh.settings}
			{month}
			{action}
			onclose={() => (sheet = null)}
			onsaved={refresh}
		/>
	{/await}
{/if}

<style>
	.hh {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.tabs {
		display: flex;
		gap: 4px;
		border-bottom: 1px solid var(--color-line);
		overflow-x: auto;
		position: sticky;
		top: var(--size-topbar);
		z-index: 6;
		background: var(--color-canvas);
	}
	.tabs a {
		padding: 10px 14px;
		color: var(--color-muted);
		font-weight: 500;
		border-bottom: 3px solid transparent;
		white-space: nowrap;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		text-decoration: none;
	}
	.tabs a:hover {
		color: var(--color-text);
	}
	.tabs a[aria-current='true'] {
		color: var(--color-accent);
		font-weight: 700;
		border-bottom-color: var(--color-accent);
	}
	@media (max-width: 639px) {
		.tabs {
			top: var(--size-topbar-m);
			gap: 0;
		}
		.tabs a {
			padding: 10px 10px;
		}
	}
	.hero {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: 12px 24px;
		align-items: end;
		padding: 18px 20px;
		border-radius: var(--radius-md);
		background: var(--color-surface);
		border: 1px solid var(--color-line);
	}
	.net {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.lbl {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-weight: 600;
	}
	.asof {
		font-weight: 400;
		font-size: 12px;
		color: var(--color-subtle);
		margin-left: 4px;
	}
	.big {
		font-size: 34px;
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 1.15;
		color: var(--color-text);
	}
	.big small,
	dd small {
		font-size: 0.5em;
		font-weight: 600;
		color: var(--color-muted);
		margin-left: 2px;
	}
	.chg {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 10px;
		margin: 0;
	}
	.tiles > div {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 10px 12px;
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
		min-width: 0;
	}
	.tiles dt {
		font-size: 12px;
		color: var(--color-muted);
		font-weight: 600;
	}
	.tiles dt em {
		font-style: normal;
		color: var(--color-accent);
		font-weight: 700;
		margin-left: 2px;
	}
	.tiles dd {
		margin: 0;
		font-size: 20px;
		font-weight: 800;
		color: var(--color-text);
		white-space: nowrap;
	}
	.ft {
		font-size: 11px;
		color: var(--color-subtle);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.warn {
		grid-column: 1 / -1;
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.views {
		display: flex;
	}
	.views :global(.seg) {
		display: flex;
		width: 100%;
		max-width: 560px;
	}
	.views :global(.seg button) {
		flex: 1;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		gap: 16px;
	}
	.grid > :global(*) {
		grid-column: span 12;
		min-width: 0;
	}
	@media (min-width: 1024px) {
		.grid > :global(.c-6) {
			grid-column: span 6;
		}
	}
	.flow {
		margin-top: 20px;
		padding-top: 16px;
		border-top: 1px solid var(--color-line);
	}
	.flow h3 {
		margin-bottom: 10px;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px 24px;
	}
	.col h3 {
		margin: 0 0 8px;
		font-size: var(--text-base, 15px);
		font-weight: 700;
		color: var(--color-text);
	}
	.col h3 span {
		font-size: 12px;
		font-weight: 600;
		color: var(--color-subtle);
		margin-left: 4px;
	}
	.col h3 span.pl {
		color: var(--color-accent);
	}
	.cash {
		margin: 0;
		display: flex;
		flex-direction: column;
	}
	.cash > div {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		padding: 7px 0;
		border-bottom: 1px solid var(--color-line);
	}
	.cash dt {
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.cash dd {
		margin: 0;
		font-weight: 600;
		color: var(--color-text);
	}
	.cash dd.acc {
		color: var(--color-accent);
		font-weight: 700;
	}
	.cash .left {
		border-bottom: 0;
	}
	.cash .left dt {
		color: var(--color-text);
		font-weight: 700;
	}
	.cash .left dd {
		font-size: 20px;
		font-weight: 800;
	}
	.cash .left dd.mw-down {
		color: var(--color-down);
	}
	.basis {
		margin: 6px 0 0;
		font-size: 12px;
		color: var(--color-subtle);
		line-height: 1.6;
	}
	.basis b {
		color: var(--color-text);
	}
	.top {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.top li {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		padding: 7px 0;
		border-bottom: 1px solid var(--color-line);
		font-size: var(--text-sm);
	}
	.n {
		display: flex;
		flex-direction: column;
		min-width: 0;
		font-weight: 600;
		color: var(--color-text);
	}
	.n i {
		font-style: normal;
		font-weight: 400;
		font-size: 12px;
		color: var(--color-subtle);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ph {
		height: 220px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		text-align: center;
		padding: 0 16px;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.ph b {
		color: var(--color-text);
	}
	.start p {
		margin: 0 0 12px;
		color: var(--color-muted);
		line-height: 1.6;
	}
	.start b {
		color: var(--color-text);
	}
	.btns {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.add {
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-accent);
		font-weight: 700;
		font-size: var(--text-sm);
		border-radius: 999px;
		padding: 0 14px;
		min-height: 36px;
		cursor: pointer;
	}
	.add:hover:not(:disabled) {
		background: var(--color-surface-2);
	}
	.add:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.add.sm {
		min-height: 30px;
		padding: 0 10px;
		font-size: 12px;
	}
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.gh {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 12px 0 6px;
		font-size: 12px;
		font-weight: 700;
		color: var(--color-muted);
	}
	.it {
		width: 100%;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		padding: 10px 12px;
		margin: 0 -12px;
		width: calc(100% + 24px);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
		min-height: 52px;
	}
	button.it:hover {
		background: var(--color-surface-2);
	}
	.it.ro {
		cursor: default;
		margin: 0;
		width: 100%;
		padding: 10px 0;
		border-bottom: 1px solid var(--color-line);
	}
	.it.arch .n {
		color: var(--color-muted);
	}
	.v {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		flex-shrink: 0;
	}
	.v b {
		color: var(--color-text);
		font-weight: 700;
	}
	.v b.acc {
		color: var(--color-accent);
	}
	.v i {
		font-style: normal;
		font-size: 11px;
		color: var(--color-subtle);
	}
	.sub-link {
		font-size: 12px;
		color: var(--color-accent);
	}
	.none {
		font-size: var(--text-sm);
		color: var(--color-subtle);
		padding: 4px 0 8px;
	}
	.arch-t {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	@media (max-width: 1023px) {
		.hero {
			grid-template-columns: minmax(0, 1fr);
		}
		.two {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
		.two .col:last-child {
			grid-column: 1 / -1;
		}
	}
	@media (max-width: 639px) {
		.hero {
			padding: 16px;
		}
		.big {
			font-size: 30px;
		}
		.tiles {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
		.tiles dd {
			font-size: 18px;
		}
		.two {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
