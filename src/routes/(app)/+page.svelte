<script lang="ts">
	import { TONE_COLOR, trendTone } from '$lib/charts/layout';
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	/**
	 * 홈(`/`) — FE-03(I-8) 대시보드. 시안 `design/screens/dashboard.html`.
	 * - 모바일 DOM 순서: 확인 대기 → 오늘 요약(탭 순서 = 읽는 순서, handoff §13-3). ≥640에서는 요약을 먼저 보인다.
	 * - 태블릿(640~1023) 2열: c-3~c-8·t-6 반폭, t-12 전폭.
	 * - 값이 없거나 못 읽으면 빈/오류 상태만 보인다. 시안 샘플 수치·샘플 안내 문구는 쓰지 않는다.
	 * - 감시 가격·방향은 바꿀 수 없다(표시만). 변경 요청 반영은 포트폴리오에서(FE-07).
	 */
	import { uniqueValues } from '$lib/format/unique';
	import StockNameLink from '$lib/components/stocks/StockNameLink.svelte';
	import { onMount, type Component } from 'svelte';
	import { stickyCol } from '$lib/actions/stickyCol';
	import '$lib/styles/sticky-col.css';
	import { resolve } from '$app/paths';
	import type { PageData } from './$types';
	import Badge from '$lib/components/ui/Badge.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Delta from '$lib/components/ui/Delta.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import MetricTile from '$lib/components/ui/MetricTile.svelte';
	import Money from '$lib/components/ui/Money.svelte';
	import Pill from '$lib/components/ui/Pill.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import Tag from '$lib/components/ui/Tag.svelte';
	import LoadingShimmer from '$lib/components/ui/LoadingShimmer.svelte';
	import ChartPending from '$lib/components/charts/ChartPending.svelte';
	import BlockFail from '$lib/components/dashboard/BlockFail.svelte';
	import RetryButton from '$lib/components/dashboard/RetryButton.svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Icon from '$lib/components/ui/Icon.svelte';
	import { Streamed } from '$lib/stream/streamed.svelte';
	import type { HomeBriefingsBlock, HomeQueueBlock, HomeSeriesBlock } from '$lib/dashboard/home';
	import type { HomeTrendBlock } from '$lib/dashboard/assetTrend';
	import LazyChart from '$lib/components/charts/LazyChart.svelte';
	import { lazyImport } from '$lib/lazyImport';
	const lineChunk = lazyImport(() => import('$lib/components/charts/LineChart.svelte'));
	const tmChunk = lazyImport(() => import('$lib/components/charts/TreemapChart.svelte'));
	// t500 전체 자산 추이: 그래프 청크는 기록이 있을 때만 불러온다
	const trendChunk = lazyImport(() => import('$lib/components/dashboard/AssetTrendCompare.svelte'));
	const loadTrend = () => trendChunk.load();
	let trendLoad = $state(loadTrend);
	const retryTrendChunk = () => (trendLoad = () => trendChunk.load());
	// B2 오늘 데이터 도착 현황판: 홈 번들에 넣지 않는 지연 청크(열린 뒤 받는다). 자리는 미리 잡아 둔다.
	const statusChunk = lazyImport(() => import('$lib/components/dashboard/DataStatus.svelte'));
	let StatusLine = $state<Component | null>(null);
	// 청크가 끝내 안 오면(오프라인 등) 빈 자리를 남기지 않고 접는다(자동 로드라 안내 토스트는 띄우지 않음)
	let statusGone = $state(false);
	onMount(() => {
		void statusChunk
			.load({ silent: true })
			.then((m) => (StatusLine = m.default))
			.catch(() => (statusGone = true));
	});
	const loadLine = () => lineChunk.load();
	const loadTm = () => tmChunk.load();
	import TriggerGauge from '$lib/components/dashboard/TriggerGauge.svelte';
	import {
		CHANGE_FIELD_LABEL,
		changeTypeLabel,
		holdingSummary,
		HOME_QUEUE_SHOWN,
		HOME_TICKERS,
		positionLabel,
		principleLabel,
		returnPct,
		shortDate,
		weightItems,
		type HomeQueueChange
	} from '$lib/dashboard/home';
	import {
		compareTrigger,
		DIRECTION_BADGE,
		distanceLabel,
		triggerState
	} from '$lib/dashboard/trigger';
	import { formatAsOf } from '$lib/format/datetime';
	import { formatMoney } from '$lib/format/money';
	import { formatQty } from '$lib/format/number';
	import {
		DAILY_BRIEF_KIND,
		WEEKLY_REPORT_KIND,
		briefingDetailPath,
		dateParts,
		formatBriefingPeriod,
		headlineText,
		shortBriefingDate
	} from '$lib/routing/briefings';
	import { homeDate, pickHomeLead, metricAsOfNote } from '$lib/dashboard/homeSummary';

	let { data }: { data: PageData } = $props();

	// 기다리지 않고 내려온 블록(스트리밍). 도착 전엔 같은 자리의 스켈레톤, 실패하면 그 카드만 조용한 오류.
	const LOAD_ERROR = '잠시 후 다시 시도해 주세요.';
	const queueS = new Streamed<HomeQueueBlock>(
		() => data.queueBlock,
		() => ({
			queue: { items: [], total: 0, pendingCount: null },
			queueError: LOAD_ERROR,
			queueNote: null
		})
	);
	const briefingsS = new Streamed<HomeBriefingsBlock>(
		() => data.briefingsBlock,
		() => ({ recentBriefings: [], briefingsError: LOAD_ERROR })
	);
	const seriesS = new Streamed<HomeSeriesBlock>(
		() => data.seriesBlock,
		() => ({ kospiSeries: [], kospiSeriesError: LOAD_ERROR })
	);
	const trendS = new Streamed<HomeTrendBlock>(
		() => data.trendBlock,
		() => ({ points: [], recording: false, trendError: LOAD_ERROR })
	);
	// 카드 하나만 다시 읽기([다시 시도]) — 홈 load 전체를 다시 돌리지 않는다.
	type HomeBlockName = 'queue' | 'briefings' | 'series' | 'trend';
	async function fetchBlock<T>(name: HomeBlockName): Promise<T> {
		const res = await fetch(resolve(`/home-block/${name}`));
		if (!res.ok) throw new Error(`home-block ${name} ${res.status}`);
		return (await res.json()) as T;
	}
	const retryQueue = () => queueS.retry(() => fetchBlock<HomeQueueBlock>('queue'));
	const retryBriefings = () => briefingsS.retry(() => fetchBlock<HomeBriefingsBlock>('briefings'));
	const retrySeries = () => seriesS.retry(() => fetchBlock<HomeSeriesBlock>('series'));
	const retryTrend = () => trendS.retry(() => fetchBlock<HomeTrendBlock>('trend'));
	let tb = $derived(trendS.value);

	let qb = $derived(queueS.value);
	// 첫 응답의 건수로 스켈레톤 행 수를 정한다(채워질 항목 수와 같게). 건수를 못 읽었으면 3행.
	let queueTotal = $derived(data.queueHead.total);
	let queueRows = $derived(
		queueTotal == null ? HOME_QUEUE_SHOWN : Math.min(queueTotal, HOME_QUEUE_SHOWN)
	);
	let pendingCount = $derived(
		qb && !qb.queueError ? qb.queue.pendingCount : data.queueHead.pending
	);
	// 카드 pill·하단 탭 배지는 pending만(보류 제외, G-1). 목록·'외 n건'은 pending + 보류라 둘이 다르면 밝힌다.
	let queueIncludesHold = $derived(
		qb != null && pendingCount != null && qb.queue.total > pendingCount
	);
	// 사용자 확정(2026-12-18): 확인할 요청이 0건이면 '확인 대기' 카드를 숨긴다.
	// 목록이 오기 전엔 첫 응답 건수(0건)로 판단하고, 조회 실패(다시 시도)·일부 실패 안내가 있으면 보여 준다.
	let showQueue = $derived(
		qb ? Boolean(qb.queueError || qb.queueNote) || qb.queue.items.length > 0 : queueRows > 0
	);
	let moreLabel = $derived(
		qb
			? `외 ${qb.queue.total - qb.queue.items.length}건${queueIncludesHold ? '(보류 포함)' : ''} · 전체 보기`
			: ''
	);
	let bb = $derived(briefingsS.value);
	let sb = $derived(seriesS.value);
	let recentBriefings = $derived(bb?.recentBriefings ?? []);

	let summary = $derived(holdingSummary(data.positions, data.valuation?.usdkrw ?? null));
	let held = $derived(
		data.positions
			.filter((p) => p.status === 'holding' && p.qty != null && p.qty > 0)
			.toSorted((a, b) => (b.value_krw ?? -1) - (a.value_krw ?? -1))
	);
	let weights = $derived(weightItems(data.positions));
	let triggers = $derived(
		data.positions
			.filter((p) => p.trigger_price != null || p.watch_only)
			.map((p) => ({
				p,
				t: triggerState({
					price: p.price,
					trigger: p.trigger_price,
					direction: p.trigger_direction,
					watchOnly: p.watch_only
				})
			}))
			.toSorted((a, b) => compareTrigger(a.t, b.t))
	);
	// 오늘 요약 lead = 가장 최근 일간(slug와 무관, 주간이 더 최신이어도 쓰지 않는다 — 묶음 5 PM 결정 ②)
	let lead = $derived(pickHomeLead(recentBriefings, DAILY_BRIEF_KIND));
	let leadPath = $derived(lead ? briefingDetailPath(lead) : null);
	let leadHeadline = $derived(lead ? headlineText(lead.headline, lead.summary) : null);
	// 지표 기준일은 브리핑 날짜와 다를 때만(§28-A A-2). 브리핑이 없으면 코스피 기준일과 비교.
	let refDate = $derived(lead?.report_date ?? data.kospi?.as_of ?? null);
	let series = $derived(sb?.kospiSeries ?? []);
	let seriesRange = $derived(
		series.length >= 2 ? `${shortDate(series[0].as_of)}~${shortDate(series.at(-1)!.as_of)}` : ''
	);
	let hasTicker = $derived(HOME_TICKERS.some((t) => data.tickers[t.key] != null));

	// 지표·키워드: ≥640에서는 펼쳐 두고, 모바일은 접어 둔다(시안과 같음).
	// data-ssr은 하이드레이션 전에만 쓴다(첫 페인트 높이를 펼친 상태로 맞춤). 마운트에서 open을 정한 뒤 같은 틱에 뗀다.
	let moreOpen = $state(false);
	let ssrPaint = $state(true);
	onMount(() => {
		if (window.matchMedia('(min-width: 640px)').matches) moreOpen = true;
		ssrPaint = false;
	});

	const unitPrice = (v: number, ccy: 'KRW' | 'USD' | null) =>
		ccy
			? formatMoney(v, ccy, 'unit').exact
			: v.toLocaleString('ko-KR', { maximumFractionDigits: 4 });
	function changeText(c: HomeQueueChange, ccy: 'KRW' | 'USD' | null): string {
		const f = (v: number) => (c.field === 'qty' ? `${formatQty(v)}주` : unitPrice(v, ccy));
		return `${CHANGE_FIELD_LABEL[c.field]} ${c.from != null ? `${f(c.from)} → ` : ''}${f(c.to)}`;
	}
	function tickerValue(key: string, v: number): string {
		if (key === 'usdkrw')
			return `${v.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}원`;
		if (key === 'ust10y') return `${v.toLocaleString('ko-KR', { maximumFractionDigits: 3 })}%`;
		return v.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	}
	const pct1 = (v: number) => `${v.toFixed(1)}%`;
	/** R-VAL-P17: 환율은 기준 시각(usdkrw as_of, KST)과 함께. 기준 시각이 없으면 지어내지 않고 —. */
	function fxFoot(rate: number | null | undefined, asOf: string | null | undefined): string {
		if (rate == null) return '환율 기록 없음';
		// 날짜만 있는 값(date 컬럼)에는 기록에 없는 시각을 붙이지 않는다(formatAsOf).
		const shown = formatAsOf(asOf);
		const when = shown ? `${shown} 기준` : '기준 시각 —';
		return `환율 ${tickerValue('usdkrw', rate)} · ${when}`;
	}
</script>

<svelte:head>
	<title>홈 · MO_WA</title>
	<meta name="description" content="MO_WA — Money and Wallet." />
</svelte:head>

<div class="dash-top">
	<p class="asof">
		{#if data.kospi}{homeDate(data.kospi.as_of)} 종가 기준{:else}아직 시장 지표가 없어요{/if}
	</p>
	<a class="btn preset-outlined-surface-500 btn-sm" href={resolve('/briefings')}>전체 브리핑 보기</a
	>
</div>

{#snippet queueSkelRows(n: number)}
	{#each Array.from({ length: n }, (_, i) => i) as i (i)}
		<li aria-hidden="true">
			<!-- 실제 행과 같은 요소·클래스에 투명한 한글 한 글자를 넣어 줄 높이(글꼴 줄 상자까지)를 그대로 맞춘다 -->
			<div class="q-item q-skel">
				<span class="grow">
					<b class="sk-line" style:--w="45%">가</b>
					<span class="mw-sub sk-line" style:--w="30%">가</span>
					<span class="mw-sub sk-line" style:--w="70%">가</span>
				</span>
				<span class="sk-badge"></span>
			</div>
		</li>
	{/each}
{/snippet}

{#if !statusGone}
	<div class="status-slot" data-testid="home-status-slot">
		{#if StatusLine}<StatusLine />{/if}
	</div>
{/if}

<div class="dash" data-testid="home-dashboard">
	<!-- 모바일 1순위: 확인 대기 (DOM 순서 먼저) — 요청 0건이면 카드 자체를 숨긴다 -->
	{#if showQueue}
		<Card class="c-4 queue" title="확인 대기">
			{#snippet aside()}
				{#if pendingCount}<Pill count={pendingCount} />{/if}
			{/snippet}
			<p class="hint">봇이 보낸 변경 요청은 <b>내가 반영해야</b> 보유 기록에 적용돼요.</p>
			{#if !qb}
				<ul
					class="list"
					role="status"
					aria-label="확인 대기 불러오는 중"
					data-testid="home-queue-pending"
					data-rows={queueRows}
				>
					{@render queueSkelRows(queueRows)}
				</ul>
				{#if queueTotal != null && queueTotal > HOME_QUEUE_SHOWN}
					<p class="more-note" aria-hidden="true"><span class="more-link">&nbsp;</span></p>
				{/if}
			{:else if qb.queueError}
				<!-- 실패해도 같은 행 수의 스켈레톤 높이를 지킨다(보이지 않는 행 위에 안내를 겹친다) -->
				<div class="q-fail" data-testid="home-queue-failed">
					<ul class="list q-sizer" aria-hidden="true">
						{@render queueSkelRows(Math.max(queueRows, 1))}
					</ul>
					<BlockFail message="확인 대기를 불러오지 못했어요." onretry={retryQueue} />
				</div>
			{:else}
				{#if qb.queueNote}
					<p class="queue-note" role="status" data-testid="home-queue-note">{qb.queueNote}</p>
				{/if}
				{#if qb.queue.items.length}
					<ul class="list" data-testid="home-queue">
						{#each qb.queue.items as q (`${q.kind}:${q.id}`)}
							<li data-kind={q.kind}>
								<a class="q-item" href="{resolve('/portfolio')}#queue">
									<span class="grow">
										<b>{q.kind === 'principle' ? principleLabel(q) : positionLabel(q)}</b>
										<span class="mw-sub">{changeTypeLabel(q.change_type)}</span>
										{#if q.changes.length}
											<span class="mw-sub num"
												>{q.changes.map((c) => changeText(c, q.currency)).join(' · ')}</span
											>
										{:else}
											<!-- 행 높이를 스켈레톤(제목 + 보조 2줄)과 같게: 보조 줄이 하나뿐이면 빈 줄을 둔다 -->
											<span class="mw-sub q-filler" aria-hidden="true">가</span>
										{/if}
									</span>
									<StatusBadge status={q.status} />
								</a>
							</li>
						{/each}
					</ul>
				{/if}
				{#if qb.queue.total > qb.queue.items.length}
					<p class="more-note">
						<a class="more-link" href="{resolve('/portfolio')}#queue" data-testid="home-queue-more"
							>{moreLabel}<Icon icon={ArrowRight} size={16} /></a
						>
					</p>
				{/if}
			{/if}
			{#if pendingCount}
				<a class="btn-primary-m go btn preset-filled-brand" href="{resolve('/portfolio')}#queue"
					>확인하러 가기</a
				>
			{/if}
		</Card>
	{/if}

	<!-- 오늘 요약(최근 일간 브리핑 + 지수·환율) -->
	<Card class="c-8 t-12 summary" title="오늘 요약">
		{#snippet aside()}
			{#if lead}<span class="lead-date num" data-testid="home-lead-date"
					>{shortBriefingDate(lead.report_date)} 브리핑</span
				>{/if}
		{/snippet}
		{#if !bb}
			<div class="stream-slot hl-slot" data-testid="home-headline-pending">
				<LoadingShimmer lines={1} label="오늘 요약 불러오는 중" />
			</div>
		{:else if bb.briefingsError}
			<!-- 문구 → [다시 시도] → 지표·키워드 보기. 아래 '브리핑 전체 읽기' 줄 자리는 비워 카드 높이를 맞춘다 -->
			<div class="stream-slot hl-slot hl-fail-slot" data-testid="home-headline-failed">
				<p class="hl-fail" role="alert">오늘 헤드라인을 불러오지 못했어요.</p>
				<RetryButton onretry={retryBriefings} testid="home-headline-retry" />
			</div>
		{:else if !lead || !leadHeadline}
			<EmptyState title="아직 브리핑이 없어요" />
		{:else}
			{#if leadHeadline.source === 'summary'}
				<p class="from-summary" data-testid="home-headline-label">요약에서 발췌</p>
			{/if}
			<p
				class="headline"
				class:excerpt={leadHeadline.source === 'summary'}
				class:missing={leadHeadline.source === 'none'}
				data-source={leadHeadline.source}
				data-testid="home-headline"
			>
				<UpDownText text={leadHeadline.text} />
			</p>
		{/if}
		<details class="more" bind:open={moreOpen} data-ssr={ssrPaint ? '' : undefined}>
			<summary>지표·키워드 보기</summary>
			{#if data.tickersError && !hasTicker}
				<p class="muted-note">지표를 불러오지 못했어요.</p>
			{:else if !hasTicker}
				<p class="muted-note">아직 기록된 지표가 없어요.</p>
			{:else}
				<div class="metrics" data-testid="home-tickers">
					{#each HOME_TICKERS as t (t.key)}
						{@const v = data.tickers[t.key]}
						<div>
							<span class="m-label">{t.label}</span>
							{#if v}
								{@const note = metricAsOfNote(v.as_of, refDate)}
								<b class="num">{tickerValue(t.key, v.value)}</b>
								{#if v.change_pct != null && t.key !== 'ust10y'}<Delta value={v.change_pct} />{/if}
								{#if note}<span class="m-asof num" data-testid="home-metric-asof">{note}</span>{/if}
							{:else}
								<b class="num none">—</b>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
			{#if !bb || bb.briefingsError}
				<div class="tags tags-slot" aria-hidden="true"></div>
			{:else if lead?.tags.length}
				<div class="tags">
					{#each uniqueValues(lead.tags) as tag (tag)}<Tag>{tag}</Tag>{/each}
				</div>
			{/if}
		</details>
		{#if bb?.briefingsError}
			<!-- 실패: [다시 시도]가 위(문구 바로 아래)로 올라가 이 줄은 비운다 -->
		{:else if !bb}
			<div class="sum-link" aria-hidden="true">&nbsp;</div>
		{:else if lead}
			<div class="sum-link">
				{#if leadPath}
					<a href={resolve(leadPath)}>{homeDate(lead.report_date)} 브리핑 전체 읽기 →</a>
				{:else}
					<a href={resolve('/briefings')}>브리핑 목록 보기 →</a>
				{/if}
			</div>
		{/if}
	</Card>

	<!-- 보유 요약 타일 (§30 P1-1: 보유 0건이면 빈 카드 대신 '보유 종목' 카드만) -->
	{#if data.valuationError || held.length > 0}
		<!-- 요약 타일: 태블릿(640~1023)에서도 전폭 — 옆에 놓일 카드가 없어(다음이 전폭 자산 추이) t-6 반폭이면 오른쪽 절반이 빈다 -->
		<div class="c-12 tiles-wrap wide-4">
			{#if data.valuationError}
				<Card><ErrorState desc="잠시 후 다시 시도해 주세요." /></Card>
			{:else}
				<div class="tiles" data-testid="home-tiles">
					<MetricTile
						label="총 평가금액"
						foot={summary.unpriced > 0
							? `평가금액 없는 ${summary.unpriced}종목 제외`
							: '평가금액 기준'}
						href={resolve('/portfolio')}
					>
						{#snippet value()}
							{#if summary.totalKrw != null}<Money value={summary.totalKrw} />{:else}—{/if}
						{/snippet}
					</MetricTile>
					<MetricTile
						label="평가손익"
						delta={summary.pnlPct ?? undefined}
						deltaDigits={1}
						foot={summary.pnlCount < held.length
							? `평균 단가·가격 있는 ${summary.pnlCount}종목 기준`
							: '수익률'}
					>
						{#snippet value()}
							{#if summary.pnlKrw != null}<Money
									value={summary.pnlKrw}
									plus
									tone="sign"
								/>{:else}—{/if}
						{/snippet}
					</MetricTile>
					<MetricTile
						label="달러 자산 비중"
						value={summary.usdSharePct != null ? pct1(summary.usdSharePct) : '—'}
						foot={fxFoot(data.valuation?.usdkrw, data.valuation?.usdkrwAsOf)}
					/>
					<MetricTile
						label="보유 종목"
						value="{held.length}종목"
						foot={summary.unpriced > 0 ? `가격 없음 ${summary.unpriced}` : '가격 모두 있음'}
					/>
				</div>
			{/if}
		</div>
	{/if}

	<!-- t500 전체 자산 추이: 기록한 날의 총 평가금액만(빈 날 채우지 않음) -->
	<Card class="c-12 wide-8" title="전체 자산 추이" sub="기록한 날의 총 평가금액">
		<div class="trend-slot" data-testid="home-trend">
			{#if !tb}
				<div class="trend-wait" aria-busy="true" aria-label="자산 추이 불러오는 중"></div>
			{:else if tb.trendError}
				<div class="trend-wait">
					<BlockFail message="자산 추이를 불러오지 못했어요." onretry={retryTrend} />
				</div>
			{:else if tb.points.length === 0}
				<div class="trend-empty" data-testid="home-trend-empty">
					<b>아직 쌓인 자산 기록이 없어요</b>
					<span
						>{tb.recording
							? '홈을 연 날마다 그날 총 평가금액을 한 번 기록해요. 이틀 이상 쌓이면 날짜별 그래프가 보여요.'
							: '날짜별 총 평가금액 기록이 시작되면 여기에 그래프가 보여요.'}</span
					>
				</div>
			{:else}
				{#await trendLoad()}
					<div class="trend-wait" aria-busy="true"></div>
				{:then { default: Trend }}
					<Trend points={tb.points} />
				{:catch}
					<div class="trend-wait">
						<BlockFail message="그래프를 불러오지 못했어요." onretry={retryTrendChunk} />
					</div>
				{/await}
			{/if}
		</div>
	</Card>

	<Card class="c-5 wide-4" title="자산 비중" sub="평가금액 기준">
		{#if data.valuationError}
			<ErrorState desc="잠시 후 다시 시도해 주세요." />
		{:else if weights.length === 0}
			<EmptyState icon="◔" title="비중을 낼 평가금액이 없어요" />
		{:else}
			<LazyChart
				kind="treemap"
				load={loadTm}
				height={200}
				props={{
					items: weights,
					ariaLabel: '보유 종목 비중',
					total: summary.totalKrw ?? undefined,
					sub: '총 평가금액',
					valueKind: 'KRW'
				}}
			/>
		{/if}
	</Card>

	<Card
		class="c-7 wide-4"
		title="코스피 추이"
		sub={seriesRange ? `${seriesRange} · 기록된 날만` : undefined}
	>
		{#if !sb}
			<div data-testid="home-series-pending"><ChartPending height={260} /></div>
		{:else if sb.kospiSeriesError}
			<div data-testid="home-series-failed">
				<ChartPending height={260} failed>
					{#snippet fail()}
						<BlockFail message="코스피 차트를 불러오지 못했어요." onretry={retrySeries} />
					{/snippet}
				</ChartPending>
			</div>
		{:else if series.length < 2}
			<EmptyState icon="📈" title="추이를 그릴 기록이 아직 부족해요" />
		{:else}
			<LazyChart
				load={loadLine}
				height={260}
				props={{
					labels: series.map((s) => shortDate(s.as_of) ?? s.as_of),
					series: [
						{
							name: '코스피',
							values: series.map((s) => s.value),
							// t482: 기간 등락으로 선 색(상승 빨강·하락 파랑·보합 회색)
							color: TONE_COLOR[trendTone(series.map((s) => s.value))]
						}
					],
					ariaLabel: '코스피 종가 추이',
					area: true,
					digits: 2
				}}
			/>
		{/if}
	</Card>

	<Card
		class="c-7 t-12 wide-4 watch"
		flush
		title="관심 종목 감시 가격"
		sub="감시 가격까지 남은 폭 · 0~20%"
	>
		{#if data.positionsError}
			<div class="pad"><ErrorState desc="잠시 후 다시 시도해 주세요." /></div>
		{:else if triggers.length === 0}
			<div class="pad"><EmptyState icon="🎯" title="감시 중인 종목이 없어요" /></div>
		{:else}
			<ul class="list" data-testid="home-triggers">
				{#each triggers as { p, t } (p.id)}
					<li class="trig" class:watch={t.state === 'watch' || t.state === 'unpriced'}>
						<span
							class="dot"
							class:warn={t.state === 'warn'}
							class:ok={t.state === 'hit'}
							aria-hidden="true"
						></span>
						<div class="grow">
							<b
								><StockNameLink
									name={positionLabel(p)}
									ticker={p.ticker}
									assetType={p.asset_type ?? null}
									srText="종목 화면"
								/></b
							>
							{#if t.state !== 'watch'}
								{@const d = DIRECTION_BADGE[t.direction]}
								<Badge
									tone={t.direction === 'above' ? 'info' : 'default'}
									icon={d.icon}
									title={d.title}>{d.label}</Badge
								>
							{/if}
							<span class="mw-sub">
								{#if t.state === 'watch'}감시 가격 없음{:else}감시 가격 <span class="num"
										>{unitPrice(p.trigger_price!, p.currency)}</span
									>{/if}
								· 현재
								{#if p.price != null}<span class="num">{unitPrice(p.price, p.currency)}</span
									>{:else}가격 없음{/if}
							</span>
						</div>
						{#if 'distance' in t}<TriggerGauge distance={t.distance} />{/if}
						<div class="trig-r">
							{#if 'distance' in t}<span class="num dist">{distanceLabel(t.distance)}</span>{/if}
							{#if t.state === 'warn'}<Badge tone="warn" icon="⚠">3% 이내</Badge>
							{:else if t.state === 'hit'}<Badge tone="accent" icon="✓">도달</Badge>
							{:else if t.state === 'watch'}<Badge>관심만</Badge>
							{:else if t.state === 'unpriced'}<Badge>현재가 없음</Badge>{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
		<p class="foot-note">
			감시 가격과 방향은 투자 관리 봇이 정해요. 여기서는 바꿀 수 없어요. 방향: <span class="mw-down"
				>▼</span
			>
			이하로 내려가면(기본) / <span class="mw-up">▲</span> 이상으로 오르면(다시 넘으면).
		</p>
	</Card>

	<!-- §30 P1-1: 브리핑 0건이면 '오늘 요약'의 빈 상태만 두고 이 카드는 그리지 않음 -->
	{#if !bb || bb.briefingsError || recentBriefings.length > 0}
		<Card class="c-5 t-12 wide-4" flush title="최근 브리핑">
			{#snippet aside()}<a class="text-link" href={resolve('/briefings')}>더 보기</a>{/snippet}
			{#if !bb}
				<div class="pad stream-slot recent-slot" data-testid="home-recent-pending">
					<LoadingShimmer lines={5} label="최근 브리핑 불러오는 중" />
				</div>
			{:else if bb.briefingsError}
				<div class="pad stream-slot recent-slot" data-testid="home-recent-failed">
					<BlockFail message="최근 브리핑을 불러오지 못했어요." onretry={retryBriefings} />
				</div>
			{:else}
				<ul class="list" data-testid="home-recent">
					{#each recentBriefings as b (b.id)}
						{@const path = briefingDetailPath(b)}
						{@const d = dateParts(b.report_date)}
						{@const hl = headlineText(b.headline, b.summary)}
						{@const weekly = b.kind === WEEKLY_REPORT_KIND}
						{@const period = weekly ? formatBriefingPeriod(b.period_start, b.period_end) : null}
						{#snippet row()}
							<span class="date-col num">
								{#if d}<b>{d.day}</b><span>{d.month}월 {d.weekday}</span>{:else}{b.report_date}{/if}
							</span>
							<span class="grow">
								{#if weekly}
									<span class="kind-row"
										><Badge>주간</Badge>{#if period}<span class="period num">{period}</span
											>{/if}</span
									>
								{/if}
								{#if hl.source === 'summary'}<span class="from-summary">요약에서 발췌</span>{/if}
								<span
									class="r-head"
									class:excerpt={hl.source === 'summary'}
									class:missing={hl.source === 'none'}
									data-source={hl.source}><UpDownText text={hl.text} /></span
								>
								{#if b.tags.length}
									<span class="tags"
										>{#each uniqueValues(b.tags) as tag (tag)}<Tag>{tag}</Tag>{/each}</span
									>
								{/if}
							</span>
							{#if b.kospi_change_pct != null}<Delta value={b.kospi_change_pct} />{/if}
						{/snippet}
						<li>
							{#if path}
								<a class="r-item" href={resolve(path)}>{@render row()}</a>
							{:else}
								<div class="r-item">{@render row()}</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</Card>
	{/if}

	<Card class="c-12 wide-8" flush title="보유 종목">
		{#snippet aside()}<a class="text-link" href={resolve('/portfolio')}>포트폴리오 전체</a
			>{/snippet}
		{#if data.positionsError}
			<div class="pad"><ErrorState desc="잠시 후 다시 시도해 주세요." /></div>
		{:else if held.length === 0}
			<div class="pad"><EmptyState icon="💼" title="아직 보유 종목이 없어요" /></div>
		{:else}
			<div class="tbl-wrap mw-sc" use:stickyCol>
				<table class="tbl" data-testid="home-holdings">
					<thead>
						<tr>
							<th scope="col">종목</th>
							<th scope="col" class="r">현재가</th>
							<th scope="col" class="r">수익률</th>
							<th scope="col" class="r">비중</th>
						</tr>
					</thead>
					<tbody>
						{#each held as p (p.id)}
							{@const r = returnPct(p)}
							<tr>
								<td data-label="종목">
									<div class="t-name">
										<StockNameLink
											name={positionLabel(p)}
											ticker={p.ticker}
											assetType={p.asset_type ?? null}
											srText="종목 화면"
										/>
									</div>
									<div class="t-sub">
										{#if p.ticker}{p.ticker} ·
										{/if}<span class="num">{formatQty(p.qty ?? 0)}주</span>
									</div>
								</td>
								<td class="r num" data-label="현재가"
									>{p.price != null ? unitPrice(p.price, p.currency) : '—'}</td
								>
								<td class="r" data-label="수익률"
									>{#if r != null}<Delta value={r} digits={1} />{:else}—{/if}</td
								>
								<td class="r num" data-label="비중"
									>{p.value_krw != null && summary.totalKrw
										? pct1((p.value_krw / summary.totalKrw) * 100)
										: '—'}</td
								>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</Card>
</div>

<style>
	.dash-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 16px;
	}
	/* B2 현황판 자리: 받기 전·실패해도 아래 카드가 밀리지 않게 한 줄 높이(44px)+아래 여백을 미리 잡는다 */
	.status-slot {
		min-height: 60px;
	}
	.asof {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.trend-slot {
		display: flex;
		flex-direction: column;
	}
	.trend-wait {
		flex: 1;
		display: flex;
		align-items: stretch;
		min-height: 353px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
	}
	.trend-wait :global(.block-fail) {
		align-self: center;
	}
	.trend-empty {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		text-align: center;
		padding: 16px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.trend-empty b {
		font-size: 15px;
		color: var(--color-text);
	}
	@media (max-width: 479.98px) {
		.trend-wait {
			min-height: 394px;
		}
	}
	/* 12열(≥1024) · 태블릿 2열(640~1023) · 모바일 1열 — 시안 c-N · t-N 규칙 */
	.dash {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		gap: 16px;
	}
	.dash > :global(*) {
		grid-column: span 12;
		min-width: 0;
	}
	@media (min-width: 640px) {
		.dash > :global(.summary) {
			order: -1;
		}
		.dash > :global(:is(.c-4, .c-5, .c-7, .c-8, .t-6)) {
			grid-column: span 6;
		}
		.dash > :global(.t-12) {
			grid-column: span 12;
		}
	}
	@media (min-width: 1024px) {
		.dash > :global(.c-4) {
			grid-column: span 4;
		}
		.dash > :global(.c-5) {
			grid-column: span 5;
		}
		.dash > :global(.c-7) {
			grid-column: span 7;
		}
		.dash > :global(.c-8) {
			grid-column: span 8;
		}
		.dash > :global(.c-12) {
			grid-column: span 12;
		}
	}
	/* 확인 대기(c-4)가 숨겨지면 오늘 요약(c-8)이 PC·태블릿에서 전체 너비를 쓴다 */
	@media (min-width: 640px) {
		.dash:not(:has(> :global(.queue))) > :global(.summary) {
			grid-column: 1 / -1;
		}
	}
	/* t719: PC에서 감시 가격 카드는 같은 행 옆 카드 높이에 맞춰 늘어난다(기본 stretch).
	   카드 안은 세로 flex로 목록(또는 빈 상태)이 남는 높이를 채우고 안내 문구는 맨 아래에 둔다 */
	.dash > :global(.watch) {
		display: flex;
		flex-direction: column;
	}
	.dash > :global(.watch > .list),
	.dash > :global(.watch > .pad) {
		flex: 1 1 auto;
	}
	.dash > :global(.watch > .pad) {
		display: flex;
		flex-direction: column;
		justify-content: center;
	}
	/* t508 넓은 PC(≥1600): 3열 — 타일 2×2 + 자산 추이, 비중·코스피·감시 가격, 최근 브리핑 + 보유 종목 */
	@media (min-width: 1600px) {
		.dash > :global(.wide-4) {
			grid-column: span 4;
		}
		.dash > :global(.wide-8) {
			grid-column: span 8;
		}
		.tiles-wrap .tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			height: 100%;
		}
	}
	.hint {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	@media (max-width: 639px) {
		.hint {
			display: none;
		}
	}
	.list {
		list-style: none;
		margin: 8px 0 0;
		padding: 0;
	}
	.q-item {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		min-height: var(--size-touch);
		padding: 10px 8px;
		margin: 0 -8px;
		border-radius: var(--radius-sm);
		color: inherit;
		text-decoration: none;
	}
	.q-item:hover,
	.r-item:is(a):hover {
		background: var(--color-surface-2);
	}
	.grow {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
		min-width: 0;
	}
	.grow b {
		font-weight: 700;
	}
	.mw-sub {
		font-size: var(--text-sm);
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.queue-note {
		margin-top: 8px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.more-note {
		margin-top: 6px;
		font-size: var(--text-sm);
		color: var(--color-subtle);
	}
	.go {
		width: 100%;
		margin-top: 12px;
	}
	.headline {
		font-size: var(--text-xl);
		line-height: 1.85rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		word-break: keep-all;
		overflow-wrap: anywhere;
	}
	.headline.missing {
		color: var(--color-muted);
		font-weight: 400;
		font-size: var(--text-base);
	}
	/* §28-A A-1: 요약 발췌 — UI 15 보통 굵기 보조색, PC 2줄 / 모바일 3줄, 위에 13 라벨 */
	.headline.excerpt {
		font-size: var(--text-base);
		line-height: 1.5rem;
		font-weight: 400;
		letter-spacing: normal;
		color: var(--color-muted);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}
	.from-summary {
		display: block;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.lead-date {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.m-asof {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.kind-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-bottom: 2px;
	}
	.period {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	@media (max-width: 639px) {
		.headline {
			font-size: var(--text-base);
			line-height: 1.5rem;
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 1;
			line-clamp: 1;
			overflow: hidden;
		}
		:global(.summary):has(.more[open]) .headline {
			display: block;
		}
		.headline.excerpt,
		:global(.summary):has(.more[open]) .headline.excerpt {
			display: -webkit-box;
			-webkit-line-clamp: 3;
			line-clamp: 3;
		}
	}
	.more {
		margin-top: 10px;
	}
	/* ≥640 첫 페인트만 펼친 높이로(하이드레이션 전). 마운트 뒤에는 data-ssr이 빠져 네이티브 open으로 접고 펼 수 있다.
	   ::details-content 미지원 브라우저는 이 규칙이 무시되어, 예전처럼 마운트 때 펼치며 CLS가 생길 수 있다 */
	@media (min-width: 640px) {
		.more[data-ssr]::details-content {
			content-visibility: visible;
		}
	}
	.more summary {
		cursor: pointer;
		min-height: var(--size-touch);
		display: flex;
		align-items: center;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.metrics {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 12px;
		margin-top: 6px;
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
		border-radius: 8px;
		padding: 10px 12px;
	}
	.metrics > div {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: var(--text-sm);
	}
	.metrics b {
		font-size: var(--text-lg);
	}
	.metrics .none {
		color: var(--color-subtle);
	}
	.m-label {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	@media (max-width: 639px) {
		.metrics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.muted-note {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	/* §29 목록 카드 태그: 한 줄(높이 26 고정)에 통째로 들어가는 태그만 — 줄바꿈으로 카드 높이가 들쭉날쭉하지 않게
	   ('+N' 표시는 홈 첫 화면 크기 한도(120,000) 때문에 홈에서는 쓰지 않음, TagRow는 브리핑 목록) */
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		height: 26px;
		overflow: hidden;
		margin-top: 12px;
	}
	.sum-link {
		margin-top: 12px;
		font-size: var(--text-sm);
	}
	.sum-link a {
		font-weight: 600;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 12px;
	}
	@media (max-width: 1023px) {
		.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (max-width: 639px) {
		.tiles {
			gap: 8px;
		}
	}
	/* 스트리밍 블록 자리: 채워진 뒤 높이와 맞춰 밀림을 막는다(값은 768·390 실측 기준).
	   확인 대기는 건수에 따라 달라서 2건 높이로 잡는다. 최근 브리핑은 늘 5건(L-8). */
	.stream-slot {
		display: flex;
		flex-direction: column;
		justify-content: center;
	}
	/* 확인 대기 스켈레톤 한 행 = 실제 행(제목 + 보조 2줄). 줄 높이는 같은 요소에 빈 글자로 맞추고 막대는 ::before */
	.sk-line {
		position: relative;
		display: block;
		color: transparent;
		user-select: none;
	}
	.sk-line::before,
	.sk-badge {
		content: '';
		border-radius: var(--radius-sm);
		background: linear-gradient(
			90deg,
			var(--color-surface-2),
			var(--color-surface-3),
			var(--color-surface-2)
		);
		background-size: 200% 100%;
		animation: sk 1.4s infinite linear;
	}
	.sk-line::before {
		position: absolute;
		left: 0;
		top: 50%;
		width: var(--w);
		height: 12px;
		transform: translateY(-50%);
	}
	b.sk-line::before {
		height: 14px;
	}
	.sk-badge {
		display: block;
		width: 64px;
		height: 22px;
		flex: none;
	}
	@keyframes sk {
		to {
			background-position: -200% 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.sk-line::before,
		.sk-badge {
			animation: none;
		}
	}
	.q-skel:hover {
		background: none;
	}
	/* 확인 대기 행은 늘 제목 + 보조 2줄(한 줄씩, 넘치면 말줄임) — 스켈레톤 행과 같은 높이 */
	.q-item .grow > * {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.q-filler {
		color: transparent;
		user-select: none;
	}
	.hl-fail {
		margin: 0;
		font-size: var(--text-base);
		line-height: var(--text-sm--line-height);
		color: var(--color-text);
	}
	/* 실패: 문구 → [다시 시도] → 지표·키워드 보기. 카드 높이 유지 —
	   이 칸 = 헤드라인 자리 + 아래 '지표' 위 여백(10) + 비운 '브리핑 전체 읽기' 줄(실측 36) */
	.hl-fail-slot {
		height: calc(1.85rem + 46px);
		justify-content: flex-start;
		align-items: flex-start;
		gap: 4px;
	}
	.hl-fail-slot + .more {
		margin-top: 0;
	}
	/* 실패해도 스켈레톤과 같은 높이: 보이지 않는 스켈레톤 행과 안내를 한 칸에 겹친다 */
	.q-fail {
		display: grid;
		margin-top: 8px;
	}
	.q-fail > :global(*) {
		grid-area: 1 / 1;
	}
	/* 위 여백은 .q-fail이 진다(격자 안 여백은 접히지 않아 <640에서 8px 커졌다) */
	.q-sizer {
		visibility: hidden;
		margin-top: 0;
	}
	/* '외 n건 · 전체 보기 →': 15px accent, 누르는 높이 40(<640 44). 스켈레톤 자리도 같은 클래스로 같은 높이 */
	.more-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 40px;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--color-accent);
		text-decoration: none;
	}
	.more-link:hover {
		color: var(--color-accent-hover);
	}
	@media (max-width: 639px) {
		.more-link {
			min-height: 44px;
		}
	}
	.hl-slot {
		min-height: 1.85rem;
	}
	.recent-slot {
		min-height: 390px;
	}
	/* ≥1024 최근 브리핑은 좁은 칸(c-5)이라 줄이 더 감긴다(1280 실측) */
	@media (min-width: 1024px) {
		.recent-slot {
			min-height: 438px;
		}
	}
	@media (max-width: 639px) {
		.hl-slot {
			min-height: 1.5rem;
		}
		.hl-fail-slot {
			height: calc(1.5rem + 46px);
			gap: 2px;
		}
		.recent-slot {
			min-height: 462px;
		}
	}
	.pad {
		padding: 0 16px 16px;
	}
	.trig {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) 150px 96px;
		gap: 12px;
		align-items: center;
		padding: 12px 16px;
	}
	.trig.watch {
		grid-template-columns: auto minmax(0, 1fr) 96px;
	}
	.trig + .trig {
		border-top: 1px solid var(--color-line);
	}
	.trig .grow {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 6px;
	}
	.trig .grow .mw-sub {
		flex-basis: 100%;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.trig-r {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
		text-align: right;
	}
	.dist {
		font-size: var(--text-sm);
		font-weight: 700;
	}
	@media (max-width: 639px) {
		.trig,
		.trig.watch {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}
		.trig > :global(.gauge) {
			grid-column: 2 / 4;
			grid-row: 2;
		}
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--color-subtle);
	}
	.dot.warn {
		background: var(--color-warn-fill);
	}
	.dot.ok {
		background: var(--color-ok);
	}
	.foot-note {
		padding: 6px 16px 12px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.text-link {
		font-size: var(--text-sm);
		/* §30 P1-5: 눌리는 영역 높이 ≥ 40px */
		position: relative;
		display: inline-flex;
		align-items: center;
	}
	.text-link::after {
		content: '';
		position: absolute;
		inset: -8px -6px;
	}
	.r-item {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		min-height: 56px;
		padding: 12px 16px;
		color: inherit;
		text-decoration: none;
		font-size: var(--text-sm);
	}
	.date-col {
		display: flex;
		flex-direction: column;
		align-items: center;
		flex: none;
		width: 48px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.date-col b {
		font-size: var(--text-lg);
		line-height: 1.4rem;
		color: var(--color-text);
	}
	.r-head {
		font-weight: 600;
		word-break: keep-all;
		overflow-wrap: anywhere;
	}
	.r-head.missing {
		color: var(--color-muted);
		font-weight: 400;
	}
	.r-head.excerpt {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		font-size: var(--text-base);
		font-weight: 400;
		color: var(--color-muted);
	}
	@media (max-width: 639px) {
		.r-head.excerpt {
			-webkit-line-clamp: 3;
			line-clamp: 3;
		}
	}
	.r-item .tags {
		margin-top: 4px;
		gap: 4px;
	}
	.tbl-wrap {
		overflow-x: auto;
		margin-top: 8px;
		--mw-sc-head: var(--color-surface);
	}
	.tbl {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
	}
	.tbl th,
	.tbl td {
		padding: 10px 16px;
		text-align: left;
		border-top: 1px solid var(--color-line);
	}
	.tbl th {
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--color-subtle);
	}
	.tbl .r {
		text-align: right;
		font-weight: 500;
	}
	.t-name {
		font-weight: 600;
	}
	.t-sub {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
</style>
