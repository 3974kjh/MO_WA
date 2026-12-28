<script lang="ts">
	import ScrollBox from '$lib/components/ui/ScrollBox.svelte';
	import { stickyCol } from '$lib/actions/stickyCol';
	/**
	 * 시세 동향 탭: 출처(부동산원·KB) · 주기(주간·월간) · 지표(매매·전세·매수우위)를 링크로 바꿔 가며 본다(주소 `?src&cad&metric`).
	 * 위 칸: 서울·경기·인천 최근 값(크게) + 직전 값. 아래 표: 지역 × 최근 기준일(최신 먼저). 색은 회색과 강조색 하나만.
	 */
	import { resolve } from '$app/paths';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import type { ChipGroup } from '$lib/components/ui/ContextChip.svelte';
	import { upDownClass } from '$lib/format/updown';
	import { createTabNav, isPlainClick } from '$lib/nav/tabNav.svelte';
	/** t482: 변동률은 오르면 빨강·내리면 파랑·보합 회색(매수우위지수는 방향 값이 아니라 색 없음) */
	const ud = (v: number | null) => (query.metric === 'buyer_dominance' ? '' : upDownClass(v));
	import {
		TREND_CADENCES,
		TREND_METRICS,
		TREND_SOURCES,
		formatTrendValue,
		metricsFor,
		normalizeTrendQuery,
		publishedDay,
		shortDay,
		trendHref,
		type TrendModel,
		type TrendQuery
	} from '$lib/realestate/trend';

	let {
		trend,
		query,
		error,
		onretry,
		onchips,
		ctlEl = $bindable()
	}: {
		/** t487: 부모의 컨텍스트 칩이 쓸 선택지(같은 pick 동작)를 알린다 */
		onchips?: (groups: ChipGroup[]) => void;
		/** t487: 선택 줄(칩이 사라짐을 지켜본다) */
		ctlEl?: HTMLElement;
		trend: TrendModel | null;
		query: TrendQuery;
		error: string | null;
		onretry?: () => void;
	} = $props();

	const base = resolve('/(app)/realestate');
	/** t484: 고르면 버튼은 바로 바뀌고, 표는 도착하면 한 번만 바뀐다(t527: 기다리는 동안 로딩 표시는 NavStage 카드 하나, 캐시 먼저 그리기 없음) */
	let pq = $state<TrendQuery | null>(null);
	const nav = createTabNav<TrendModel | null>({
		key: () => trendHref(base, query),
		data: () => trend,
		id: 'trend',
		// t514: 시세 동향 조합은 부모 탭(얕은 이동일 수 있음) 안이라 받은 주소를 믿을 수 없어 늘 서버에서 받는다(캐시 안 씀)
		freshMs: 0
	});
	let aq = $derived(nav.pending || nav.failed ? (pq ?? query) : query);
	let vtrend = $derived(trend);
	const href = (o: Partial<TrendQuery>) => trendHref(base, { ...aq, ...o });
	function pick(e: MouseEvent, o: Partial<TrendQuery>) {
		if (!isPlainClick(e)) return;
		e.preventDefault();
		choose(o);
	}
	function choose(o: Partial<TrendQuery>) {
		const q = normalizeTrendQuery({ ...aq, ...o });
		pq = q;
		const h = trendHref(base, q);
		void nav.go(h, h);
	}
	let metrics = $derived(TREND_METRICS.filter((m) => metricsFor(aq.src, aq.cad).includes(m.id)));
	let weekly = $derived(query.cad === 'weekly');
	let prevWord = $derived(weekly ? '전주' : '전월');
	let unitNote = $derived(
		query.metric === 'buyer_dominance'
			? '지수 · 100 미만이면 매도자 우위(KB 정의)'
			: `${prevWord} 대비 변동률(%)`
	);
	$effect(() => {
		onchips?.([
			{
				label: '출처',
				options: TREND_SOURCES.map((x) => ({
					id: x.id,
					label: x.label,
					active: aq.src === x.id,
					onpick: () => choose({ src: x.id })
				}))
			},
			{
				label: '주기',
				options: TREND_CADENCES.map((x) => ({
					id: x.id,
					label: x.label,
					active: aq.cad === x.id,
					onpick: () => choose({ cad: x.id })
				}))
			},
			{
				label: '지표',
				options: metrics.map((x) => ({
					id: x.id,
					label: x.label,
					active: aq.metric === x.id,
					onpick: () => choose({ metric: x.id })
				}))
			}
		]);
	});
</script>

<div class="wrap" data-testid="re-trend-tab">
	<div class="ctl" bind:this={ctlEl}>
		<nav class="seg" aria-label="출처">
			{#each TREND_SOURCES as s (s.id)}
				<!-- eslint-disable svelte/no-navigation-without-resolve -- resolve('/(app)/realestate')에 쿼리만 붙인 주소 -->
				<a
					href={href({ src: s.id })}
					aria-current={aq.src === s.id ? 'true' : undefined}
					onclick={(e) => pick(e, { src: s.id })}>{s.label}</a
				>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/each}
		</nav>
		<nav class="seg" aria-label="주기">
			{#each TREND_CADENCES as c (c.id)}
				<!-- eslint-disable svelte/no-navigation-without-resolve -- 위와 같음 -->
				<a
					href={href({ cad: c.id })}
					aria-current={aq.cad === c.id ? 'true' : undefined}
					onclick={(e) => pick(e, { cad: c.id })}>{c.label}</a
				>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/each}
		</nav>
		<nav class="seg" aria-label="지표">
			{#each metrics as m (m.id)}
				<!-- eslint-disable svelte/no-navigation-without-resolve -- 위와 같음 -->
				<a
					href={href({ metric: m.id })}
					aria-current={aq.metric === m.id ? 'true' : undefined}
					onclick={(e) => pick(e, { metric: m.id })}>{m.label}</a
				>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/each}
		</nav>
	</div>

	{#if nav.failed}
		<Card>
			<ErrorState
				title="시세 자료를 불러오지 못했어요"
				desc="네트워크 상태를 확인하고 다시 시도해 주세요."
				onretry={() => nav.retry()}
			/>
		</Card>
	{:else if error}
		<Card>
			<ErrorState
				title="시세 자료를 불러오지 못했어요"
				desc="잠시 후 다시 시도해 주세요."
				{onretry}
			/>
		</Card>
	{:else if !vtrend || vtrend.rows.length === 0}
		<Card>
			<EmptyState
				icon="🗂"
				title="시세 동향 자료가 아직 없어요"
				desc="이 출처·주기·지표에는 들어온 자료가 아직 없어요. 다른 조합을 골라 보세요."
			/>
		</Card>
	{:else}
		<p class="meta text-sm" data-testid="re-trend-meta">
			<span class="num">기준일 {shortDay(vtrend.asOf)}</span>
			{#if vtrend.publishedAt}<span class="num">
					· 발표 {publishedDay(vtrend.publishedAt)}</span
				>{/if}
			<span> · {unitNote}</span>
		</p>

		{#if vtrend.tiles.length}
			<div class="tiles" data-testid="re-trend-tiles">
				{#each vtrend.tiles as t (t.region)}
					<div class="tile">
						<div class="tl">{t.region}</div>
						<div class="tv num {ud(t.value)}">{formatTrendValue(query.metric, t.value)}</div>
						<div class="tp num">
							{prevWord}
							<span class="pv {ud(t.prev)}">{formatTrendValue(query.metric, t.prev)}</span>
						</div>
					</div>
				{/each}
			</div>
		{/if}

		<Card flush>
			<div class="sc-host" use:stickyCol>
				<ScrollBox label="시세 추이 표">
					<table data-testid="re-trend-table">
						<caption class="sr-only">지역별 {unitNote}, 최근 기준일부터</caption>
						<thead>
							<tr>
								<th scope="col" class="rg">지역</th>
								{#each vtrend.columns as c, i (c.asOf)}
									<th scope="col" class="num" class:cur={i === 0}>{shortDay(c.asOf)}</th>
								{/each}
							</tr>
						</thead>
						<tbody>
							{#each vtrend.rows as r (r.region)}
								<tr class:sido={r.sido}>
									<th scope="row" class="rg">{r.region}</th>
									{#each r.cells as v, i (i)}
										<td class="num {ud(v)}" class:cur={i === 0}
											>{formatTrendValue(query.metric, v)}</td
										>
									{/each}
								</tr>
							{/each}
						</tbody>
					</table>
				</ScrollBox>
			</div>
		</Card>

		{#if vtrend.links.length}
			<p class="src text-xs" data-testid="re-trend-links">
				출처(기사 인용 포함):
				{#each vtrend.links as l, i (l.href)}
					{#if i > 0},
					{/if}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 외부 기사 주소: vtrend.ts safeHttpUrl이 http(s)만 통과시킨 값 --><a
						href={l.href}
						target="_blank"
						rel="noopener noreferrer">{l.host}</a
					>
				{/each}
			</p>
		{/if}
	{/if}
</div>

<style>
	.wrap {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.ctl {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.seg {
		display: inline-flex;
		max-width: 100%;
		overflow-x: auto;
		scrollbar-width: none;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
		padding: 3px;
		gap: 2px;
	}
	.seg::-webkit-scrollbar {
		display: none;
	}
	.seg a {
		flex: none;
		white-space: nowrap;
		display: inline-flex;
		align-items: center;
		min-height: var(--size-touch);
		padding: 0 14px;
		border-radius: calc(var(--radius-sm) - 1px);
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 500;
		text-decoration: none;
	}
	.seg a[aria-current='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.seg a[aria-current='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.seg a:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.meta {
		color: var(--color-muted);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}
	.tile {
		background: var(--color-surface);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		padding: 14px 12px;
		min-width: 0;
	}
	.tl {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.tv {
		font-size: var(--text-xl);
		line-height: var(--text-xl--line-height);
		font-weight: 700;
		color: var(--color-accent);
		margin-top: 4px;
	}
	.tp {
		font-size: var(--text-xs);
		color: var(--color-subtle);
		margin-top: 2px;
	}
	/* §31 B-1: 전주/전월 글자는 회색, 값만 상승 빨강·하락 파랑(보합·없음·매수우위는 회색 유지) */
	.pv.mw-up {
		color: var(--color-up);
	}
	.pv.mw-down {
		color: var(--color-down);
	}
	@media (min-width: 640px) {
		.tile {
			padding: 16px;
		}
		.tv {
			font-size: var(--text-2xl);
			line-height: var(--text-2xl--line-height);
		}
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-table);
		line-height: var(--text-table--line-height);
	}
	th,
	td {
		padding: 10px 12px;
		text-align: right;
		white-space: nowrap;
		border-bottom: 1px solid var(--color-line);
	}
	thead th {
		background: var(--color-surface-2);
		color: var(--color-muted);
		font-weight: 600;
	}
	th.rg {
		text-align: left;
		position: sticky;
		left: 0;
		background: var(--color-surface);
		font-weight: 500;
		min-width: 112px;
		z-index: 1;
		transition: box-shadow 0.15s ease;
	}
	/* t512: 머리 교차 칸(위 sticky + 왼쪽 sticky)이 가장 위 */
	thead th.rg {
		background: var(--color-surface-2);
		z-index: 4;
	}
	/* 옆으로 밀렸을 때만 고정 열 오른쪽 경계 그림자 */
	/* §30 P0-4: 왼쪽 가로 페이드는 고정 첫 열(최소 112px) 오른쪽부터 */
	.sc-host :global(.mw-sbx) {
		--sbx-stick-w: 112px;
	}
	.sc-host :global(.mw-sbx-in[data-scrolled] th.rg) {
		box-shadow:
			inset -1px 0 0 var(--color-line),
			6px 0 10px -6px rgb(0 0 0 / 0.28);
	}
	tbody tr:last-child th,
	tbody tr:last-child td {
		border-bottom: 0;
	}
	td {
		color: var(--color-muted);
	}
	.cur {
		color: var(--color-text);
		font-weight: 700;
	}
	thead th.cur {
		color: var(--color-accent);
	}
	.tv:global(.mw-up),
	td:global(.mw-up) {
		color: var(--color-up);
	}
	.tv:global(.mw-down),
	td:global(.mw-down) {
		color: var(--color-down);
	}
	.tv:global(.mw-flat) {
		color: var(--color-flat);
	}
	tr.sido th.rg {
		font-weight: 700;
	}
	.src {
		color: var(--color-subtle);
	}
	.src a {
		color: var(--color-muted);
		text-decoration: underline;
	}
</style>
