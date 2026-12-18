<script lang="ts">
	import { TONE_COLOR, trendTone } from '$lib/charts/layout';
	/**
	 * FE-11 `/stocks/[ticker]` 상세(시안 design/screens/stock-detail.html, DS §7-15). 표시 전용 — 이 화면에서
	 * 보유 기록·감시 가격을 고치지 않는다(원칙 5). 카드별 오류는 그 카드에만 보인다.
	 * PC 2열 / 태블릿 1:1 / 모바일 1열(시세 → 내 보유 → 관련 기록 → 목표가 → 수급 → 지표 → 종목 메모).
	 */
	import { resolve } from '$app/paths';
	import type { PageData } from './$types';
	import Badge from '$lib/components/ui/Badge.svelte';
	import Banner from '$lib/components/ui/Banner.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Delta from '$lib/components/ui/Delta.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import Money from '$lib/components/ui/Money.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import LazyChart from '$lib/components/charts/LazyChart.svelte';
	import { lazyImport } from '$lib/lazyImport';
	const barChunk = lazyImport(() => import('$lib/components/charts/BarChart.svelte'));
	const lineChunk = lazyImport(() => import('$lib/components/charts/LineChart.svelte'));
	const loadBar = () => barChunk.load();
	const loadLine = () => lineChunk.load();
	import StockTrigger from '$lib/components/stocks/StockTrigger.svelte';
	import LazyBlock from '$lib/components/stocks/profile/LazyBlock.svelte';
	import ProfileChartBlock from '$lib/components/stocks/profile/ProfileChartBlock.svelte';
	import ProfileMetrics from '$lib/components/stocks/profile/ProfileMetrics.svelte';
	import ProfilePlan from '$lib/components/stocks/profile/ProfilePlan.svelte';
	import ProfileProduct from '$lib/components/stocks/profile/ProfileProduct.svelte';
	import ProfileRationale from '$lib/components/stocks/profile/ProfileRationale.svelte';
	import ProfileResearch from '$lib/components/stocks/profile/ProfileResearch.svelte';
	import ProfileSchedule from '$lib/components/stocks/profile/ProfileSchedule.svelte';
	import ProfileSources from '$lib/components/stocks/profile/ProfileSources.svelte';
	import ProfileViews from '$lib/components/stocks/profile/ProfileViews.svelte';
	import Clock from '@lucide/svelte/icons/clock';
	import {
		dateWd,
		flowUnitLabel,
		kstStamp,
		type StockProfilePagePayload
	} from '$lib/stocks/profile';
	// 묶음5b 종목 리포트 차트: MA·볼린저·누적 수익률 계산까지 브라우저 지연 청크(서버 CPU 보호)
	const priceChunk = lazyImport(
		() => import('$lib/components/stocks/profile/ProfilePriceChart.svelte')
	);
	const relChunk = lazyImport(() => import('$lib/components/stocks/profile/RelReturnChart.svelte'));
	const finChunk = lazyImport(() => import('$lib/components/stocks/profile/QuarterBars.svelte'));
	import Icon from '$lib/components/ui/Icon.svelte';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import ChartLine from '@lucide/svelte/icons/chart-line';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import NotebookText from '@lucide/svelte/icons/notebook-text';
	import Target from '@lucide/svelte/icons/target';
	import { returnPct, shortDate } from '$lib/dashboard/home';
	import { DIRECTION_BADGE, triggerState } from '$lib/dashboard/trigger';
	import { formatAsOf } from '$lib/format/datetime';
	import { formatQty } from '$lib/format/number';
	import { briefingDetailPath, dateParts } from '$lib/routing/briefings';
	import { JOURNAL_TYPE_LABEL, type JournalType } from '$lib/routing/listQuery';
	import {
		ALIGNMENT_LABEL,
		analysisHref,
		isStale,
		kstToday,
		latestBySlug,
		LENS_LABEL,
		marketLabel,
		NO_BASIS,
		quoteBasis,
		rangePosition,
		reportKindLabel,
		unitPrice
	} from '$lib/stocks/view';

	let { data }: { data: PageData } = $props();
	type Full = Extract<PageData, { portfolioOnly: false }>;
	// 아래 본문은 portfolioOnly가 아닐 때만 렌더된다.
	let full = $derived(data as Full);
	const OPINION = { buy: '매수', hold: '중립', sell: '매도' } as const;
	const reload = () => location.reload();
	// 묶음5b: 종목 리포트(없음·테이블 적용 전 = 'none', B-6)
	let prof = $derived(
		data.portfolioOnly
			? ({ status: 'none' } as const)
			: (full.profile ?? ({ status: 'none' } as const))
	);
	let pp = $derived<StockProfilePagePayload | null>(
		prof.status === 'ok' ? prof.profile.payload : null
	);
	// 시세·지수 배열은 data에 없다(직렬화 CPU). 봉 수만 보고 자리를 고르고, 배열은 ProfileChartBlock이 /chart에서 받는다.
	let chartRows = $derived(prof.status === 'ok' ? prof.profile.chartRows : 0);
	let chartVersion = $derived(prof.status === 'ok' ? prof.profile.generated_at : '');
	let memoOpen = $state(false); // R-4: 수급 단위는 리포트 flow_unit 기준. price_snapshots 수급·단위 없는 리포트는 '단위 정보 없음'
	let flowFromReport = $derived(!!pp && pp.flows.length > 0);
	let flowUnit = $derived(flowFromReport ? flowUnitLabel(pp?.flow_unit) : null);
	let flowUnitText = $derived(flowUnit ? `단위 ${flowUnit}` : '단위 정보 없음');
	type FlowPt = { as_of: string; foreign_net_buy: number | null; inst_net_buy: number | null };
	const seriesFlows = (series: Full['series']): FlowPt[] =>
		series.filter((s) => s.foreign_net_buy != null || s.inst_net_buy != null).slice(-10);
	const profileFlows = (flows: StockProfilePagePayload['flows']): FlowPt[] =>
		[...flows]
			.sort((a, b) => a.date.localeCompare(b.date))
			.slice(-5)
			.map((f) => ({ as_of: f.date, foreign_net_buy: f.foreign_net, inst_net_buy: f.inst_net }));
	type Pos = Full['positions'][number];
	/** 기준선 하나: 보유 = 평균 단가, 미보유 = 감시 가격(§21-4) */
	function chartRef(
		hold: Pos | undefined,
		pos: Pos | undefined,
		state: string,
		ccy: 'KRW' | 'USD'
	): { v: number; label: string } | undefined {
		if (hold) {
			return hold.avg_price != null
				? { v: hold.avg_price, label: `평균 단가 ${unitPrice(hold.avg_price, ccy)}` }
				: undefined;
		}
		return state !== 'watch' && pos?.trigger_price != null
			? { v: pos.trigger_price, label: `감시 가격 ${unitPrice(pos.trigger_price, ccy)}` }
			: undefined;
	}
	let range = $state<'m' | 'all'>('all');
	let who = $state<'f' | 'i'>('f');
	let journalHref = $derived(
		`${resolve('/journal')}?ticker=${encodeURIComponent(data.instrument.ticker)}`
	);
	type RelItem = {
		id: string;
		href: string;
		date: string;
		tag?: string;
		info?: boolean;
		title: string;
	};
	// 관련 기록 세 묶음(분석 리포트 · 매매일지 · 브리핑 언급)을 같은 목록 모양으로
	let relGroups = $derived.by(() => {
		if (data.portfolioOnly) return [];
		const t = data.instrument.ticker;
		const reps = latestBySlug(full.reports);
		return [
			{
				failed: full.reportsError != null,
				h: `분석 리포트 ${full.reportsError ? '—' : reps.length}`,
				failMsg: '분석 리포트를 불러오지 못했어요.',
				empty: '아직 분석 리포트가 없어요.',
				items: reps.map(
					(r): RelItem => ({
						id: r.id,
						href: analysisHref(r.slug, t),
						date: r.report_date,
						tag: reportKindLabel(r),
						info: r.subtype === 'buy_plan',
						title: r.title
					})
				)
			},
			{
				failed: full.journalError != null,
				h: `매매일지 ${full.journalError ? '—' : full.journal.total}`,
				failMsg: '매매일지를 불러오지 못했어요.',
				more: full.journal.total > 3,
				empty: '이 종목의 매매일지가 없어요.',
				items: full.journal.items.map(
					(j): RelItem => ({
						id: j.id,
						href: resolve('/(app)/journal/[id]', { id: j.id }),
						date: j.entry_date,
						tag: JOURNAL_TYPE_LABEL[j.kind as JournalType] ?? j.kind,
						title: j.title
					})
				)
			},
			{
				failed: full.mentionsError != null,
				h: `브리핑 언급 ${full.mentionsError ? '—' : full.mentions.length}`,
				failMsg: '브리핑 언급을 불러오지 못했어요.',
				empty: '최근 브리핑에서 언급되지 않았어요.',
				items: full.mentions.map((b): RelItem => {
					const path = briefingDetailPath(b);
					return {
						id: b.id,
						href: path ? resolve(path) : resolve('/briefings'),
						date: b.report_date,
						title: b.title
					};
				})
			}
		];
	});
	// §30 P1-2: 관련 기록이 있고 보조 카드 대부분(시세·지표·메모·목표가)이 비어 있으면 관련 기록을 위로/아래로 옮긴다
	let sparse = $derived(
		data.instrument.market !== 'KRX' &&
			relGroups.some((g) => g.items.length > 0) &&
			[
				!((pp && chartRows >= 5) || full.series.length >= 5),
				!(pp && pp.metrics.length),
				!(pp ? pp.memo || pp.stance || full.memo?.reason : full.memo),
				full.targets.length === 0
			].filter(Boolean).length >= 3
	);
	// §30-R2: 국내 종목도 관련 기록이 있으면 PC·태블릿에서 관련 기록을 왼쪽 열 아래로(모바일 순서는 그대로)
	let relLeft = $derived(
		sparse || (data.instrument.market === 'KRX' && relGroups.some((g) => g.items.length > 0))
	);
</script>

<svelte:head><title>{data.instrument.name} · MO_WA</title></svelte:head>

{#if data.portfolioOnly}
	<Card>
		<EmptyState
			icon="💼"
			title="포트폴리오에서 봐 주세요"
			desc="채권·현금은 종목 화면에서 다루지 않아요. 보유 기록과 평가금액은 포트폴리오에서 볼 수 있어요."
		>
			{#snippet action()}
				<a class="btn-primary-m btn preset-filled-brand" href={resolve('/portfolio')}
					>포트폴리오로 가기</a
				>
			{/snippet}
		</EmptyState>
	</Card>
{:else}
	{@const i = data.instrument}
	{@const hold = full.positions.find((p) => p.status === 'holding')}
	{@const plan = full.positions.find((p) => p.status === 'planned')}
	{@const pos = hold ?? plan}
	{@const ccy = pos?.currency ?? (i.market === 'KRX' ? 'KRW' : 'USD')}
	{@const last = full.series.at(-1)}
	{@const price = last?.close ?? null}
	{@const chg = last?.change_pct ?? null}
	{@const diff = price != null && chg != null ? price - price / (1 + chg / 100) : null}
	{@const t = triggerState({
		price,
		trigger: pos?.trigger_price,
		direction: pos?.trigger_direction,
		watchOnly: pos?.watch_only
	})}
	{@const latest = full.reports[0]}
	{@const stale = isStale(last?.as_of)}

	{#if stale}
		<div class="mb" data-testid="stock-stale">
			<Banner>
				<!-- 문장과 버튼이 한 줄에 안 들어가면 버튼이 문장 아래 줄로(문장 기본 폭 = 내용 폭) -->
				<div class="bn">
					<span class="st"
						><b>최신 시세가 아니에요.</b> 마지막으로 받은 시세는
						<b class="num">{quoteBasis(last?.as_of, i.market)}</b>예요. 아래 등락·수익률·감시 가격
						거리는 이 시각 기준이에요.</span
					>
					<button type="button" class="rl btn preset-outlined-surface-500" onclick={reload}
						>다시 불러오기</button
					>
				</div>
			</Banner>
		</div>
	{/if}

	<header class="qhead">
		<div>
			<span class="chips">
				<Badge>{marketLabel(i.market)}</Badge>
				{#if hold}<Badge tone="accent">보유 {formatQty(hold.qty ?? 0)}주</Badge>
				{:else if pos?.watch_only}<Badge>관심만</Badge>
				{:else if plan}<Badge>관심 · 매수 계획</Badge>
				{:else if i.is_watchlist}<Badge>관심</Badge>{/if}
			</span>
			<h2>{i.name} <span class="code">{i.ticker}</span></h2>
			{#if pp && prof.status === 'ok'}
				<p class="rstamp" data-testid="profile-stamp">
					{#if pp.stance}<span class="nchip">{pp.stance.label}</span>{/if}
					<span class="muted text-xs"
						>리포트 {kstStamp(prof.profile.generated_at) ?? dateWd(prof.profile.as_of)}</span
					>
				</p>
			{/if}
		</div>
		<div class="px">
			<b class="num big"
				>{unitPrice(price, ccy)}{#if price == null}<span class="sr-only">현재가 없음</span>{/if}</b
			>
			<span>
				<span class="muted">전일 대비</span>
				{#if diff != null && chg != null}
					<span class="num">{unitPrice(Math.abs(diff), ccy)}</span> <Delta value={chg} />
				{:else}<span class="muted">—</span>{/if}
			</span>
			<span class="muted text-xs" data-testid="stock-basis"
				>{quoteBasis(last?.as_of, i.market)}{stale ? ' · 갱신 멈춤' : ''}</span
			>
		</div>
	</header>
	{#if prof.status === 'ok' && prof.stale}
		<div class="pbanner text-sm" role="status" data-testid="profile-stale">
			<Icon icon={Clock} size={16} />
			<span
				>리포트가 {kstStamp(prof.profile.generated_at) ?? dateWd(prof.profile.as_of)} 기준이에요. 최신
				갱신이 아직 없어요.</span
			>
		</div>
	{:else if prof.status === 'error'}
		<div class="pbanner text-sm" role="alert" data-testid="profile-error">
			<span>리포트를 불러오지 못했어요</span>
			<button type="button" class="rl btn preset-outlined-surface-500" onclick={reload}
				>다시 시도하기</button
			>
		</div>
	{/if}
	<div class="acts">
		{#if latest}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- analysisHref: 앱 고정 경로(/analyses/[slug]) -->
			<a class="btn-primary-m btn preset-filled-brand" href={analysisHref(latest.slug, i.ticker)}
				>최신 리포트 읽기</a
			>
		{:else}
			<button
				type="button"
				class="btn-primary-m btn preset-filled-brand"
				aria-disabled="true"
				aria-describedby="no-rep">최신 리포트 읽기</button
			>
			<span class="muted text-sm" id="no-rep"
				>{full.reportsError
					? '분석 리포트를 불러오지 못했어요'
					: '이 종목의 분석 리포트가 아직 없어요'}</span
			>
		{/if}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- journalHref = resolve(/journal) + ?ticker -->
		<a class="btn-primary-m btn preset-outlined-surface-500" href={journalHref}>매매일지에서 보기</a
		>
	</div>
	<nav class="jump" aria-label="이 화면 안에서 이동">
		{#if pp}
			<a href="#c-price">차트</a><a href="#c-metric">지표</a><a href="#c-plan">계획</a><a
				href="#c-memo">메모</a
			><a href="#c-fin">{pp.product || i.asset_type === 'etf' ? '상품 정보' : '실적'}</a><a
				href="#c-schedule">일정</a
			>
		{:else}
			<a href="#c-price">시세</a><a href="#c-hold">{hold ? '내 보유' : '감시 가격'}</a><a
				href="#c-rel">관련 기록</a
			><a href="#c-target">목표가</a>{#if i.market === 'KRX'}<a href="#c-flow">수급</a>{/if}<a
				href="#c-metric">지표</a
			>
		{/if}
	</nav>

	<div class="grid" class:sparse>
		<div class="col">
			<div id="c-price" class="m2">
				<Card title="시세">
					{#if pp && chartRows >= 5}
						<ProfileChartBlock
							ticker={i.ticker}
							version={chartVersion}
							load={priceChunk.load}
							height={340}
							minRows={5}
							chartProps={{
								currency: pp.header.currency,
								name: i.name,
								refLine: chartRef(hold, pos, t.state, ccy)
							}}
						/>
						<p class="hint">
							리포트 {dateWd(prof.status === 'ok' ? prof.profile.as_of : '')} 기준 일봉 · 단위 {pp
								.header.currency === 'USD'
								? '달러'
								: '원'}
						</p>
					{:else if full.seriesError}
						{@render fail()}
					{:else if full.series.length === 0}
						{@render none(
							ChartLine,
							'시세 기록이 아직 없어요',
							'가격이 기록되면 여기에 추이를 그려요.'
						)}
					{:else if full.series.length < 5}
						{@render none(
							ChartLine,
							'시세 기록이 아직 짧아요',
							'종가가 5일 이상 쌓이면 추이를 그려요. 현재가는 위에 표시돼요.'
						)}
					{:else}
						<!-- 기준선 하나: 보유 = 평균 단가, 미보유 = 감시 가격(DS §7-15 v1.7.5) -->
						{@const ref = hold
							? hold.avg_price != null
								? { v: hold.avg_price, label: `평균 단가 ${unitPrice(hold.avg_price, ccy)}` }
								: undefined
							: t.state !== 'watch'
								? {
										v: pos!.trigger_price!,
										label: `감시 가격 ${unitPrice(pos!.trigger_price, ccy)}`
									}
								: undefined}
						{@render priceCard(full.series, ref, ccy, price!)}
					{/if}
				</Card>
			</div>
			<div id="c-metric" class="m3">
				<Card title="지표">
					{#if pp && pp.metrics.length}
						<ProfileMetrics metrics={pp.metrics} />
					{:else if pp}
						<p class="muted text-sm">이번 리포트에는 지표가 없어요</p>
					{:else}
						{@render none(
							ChartLine,
							'지표가 아직 없어요',
							'지표 자료가 연결되면 여기에 보여 줘요.'
						)}
					{/if}
				</Card>
			</div>
			{#if pp && chartRows >= 2}
				<div id="c-relret" class="m6">
					<Card title="상대수익률·지수 비교" sub="최근 12개월">
						<ProfileChartBlock
							ticker={i.ticker}
							version={chartVersion}
							load={relChunk.load}
							height={300}
							minRows={2}
							withBench
							chartProps={{ name: i.name }}
						/>
					</Card>
				</div>
			{/if}
			{#if pp}
				<div id="c-fin" class="m7">
					{#if pp.product || (i.asset_type === 'etf' && !pp.financials?.quarter)}
						<Card title="상품 정보">
							<ProfileProduct product={pp.product ?? { fields: [], lines: [] }} />
						</Card>
					{:else}
						<Card title="실적" sub="분기">
							{#if pp.financials?.quarter && pp.financials.quarter.rows.length}
								<LazyBlock
									load={finChunk.load}
									height={290}
									props={{ table: pp.financials.quarter }}
								/>
							{:else}
								<p class="muted text-sm">이번 리포트에는 실적이 없어요</p>
							{/if}
						</Card>
					{/if}
				</div>
			{/if}
			{#if i.market === 'KRX'}
				<div id="c-flow" class="m8">
					<Card
						title="수급"
						sub={i.market === 'KRX' ? `외국인·기관 순매수 · ${flowUnitText}` : '외국인·기관 순매수'}
					>
						{#if full.seriesError}
							{@render fail('수급 자료를 불러오지 못했어요')}
						{:else if i.market !== 'KRX'}
							{@render none(
								ChartColumn,
								'미국 종목은 수급 자료가 없어요',
								'외국인·기관 순매수는 국내 종목만 제공돼요.'
							)}
						{:else if pp && pp.flows.length}
							{@render flowCard(profileFlows(pp.flows), true, flowUnit)}
						{:else}
							{@render flowCard(seriesFlows(full.series), false, null)}
						{/if}
					</Card>
				</div>
			{/if}
			{#if relLeft}
				{@render relCard()}
			{/if}
			{#if pp}
				<div id="c-research" class="m10">
					<Card title="증권사 리포트" sub="최근 순">
						<ProfileResearch research={pp.research} currency={pp.header.currency} />
					</Card>
				</div>
			{/if}
		</div>
		<div class="col">
			<div id="c-hold" class="m1">
				<Card title={hold ? '내 보유' : '감시 가격'}>
					{#snippet aside()}<a class="pf text-sm" href={resolve('/portfolio')}>포트폴리오 →</a
						>{/snippet}
					{#if full.positionsError}
						{@render fail()}
					{:else}
						{#if hold}
							{@const ret = returnPct({ price, avg_price: hold.avg_price })}
							<dl class="kv">
								<div>
									<dt>수량</dt>
									<dd>{formatQty(hold.qty ?? 0)}주</dd>
								</div>
								<div>
									<dt>비중</dt>
									<dd>
										{full.holdingValue != null && full.totalKrw
											? `${((full.holdingValue / full.totalKrw) * 100).toFixed(1)}%`
											: '—'}
									</dd>
								</div>
								<div>
									<dt>평균 단가</dt>
									<dd>{unitPrice(hold.avg_price, ccy)}</dd>
								</div>
								<div>
									<dt>손익분기 가격</dt>
									<dd>{unitPrice(hold.breakeven, ccy)}</dd>
								</div>
								<div>
									<dt>수익률</dt>
									<dd>
										{#if ret != null}<Delta value={ret} digits={1} />{:else}—{/if}
									</dd>
								</div>
								<div>
									<dt>평가금액</dt>
									<dd>
										{#if full.holdingValue != null}<Money value={full.holdingValue} />{:else}—{/if}
									</dd>
								</div>
							</dl>
						{:else}
							<p class="muted text-sm">보유하지 않은 관심 종목이에요.</p>
						{/if}
						<div class="trig">
							{#if t.state === 'watch'}
								<p class="text-sm">
									{#if pos?.watch_only}<Badge>관심만</Badge> 감시 가격 없이 지켜보는 중이에요.
									{:else}감시 가격이 아직 없어요.{/if}
								</p>
							{:else}
								{@const d = DIRECTION_BADGE[t.direction]}
								<p class="text-sm">
									<b>감시 가격 {unitPrice(pos?.trigger_price, ccy)}</b>
									<Badge
										tone={t.direction === 'above' ? 'info' : 'default'}
										icon={d.icon}
										title={d.title}>{d.label}</Badge
									>
								</p>
								<StockTrigger {t} />
							{/if}
							{#if pos?.memo}<p class="hint">{pos.memo}</p>{/if}
							<!-- 기준 시각 = 시세 시각, 보유 기록 시각은 이름을 달리해 따로(DS §7-15 v1.7.5) -->
							<p class="hint" data-testid="hold-basis">
								{last
									? `기준 시각 ${quoteBasis(last.as_of, i.market)}`
									: NO_BASIS}{#if formatAsOf(pos?.base_at)}{` · 보유 기록 ${formatAsOf(pos?.base_at)}`}{/if}
							</p>
						</div>
						<p class="hint">
							이 화면에서는 보유 기록을 고칠 수 없어요. 수량·평균 단가는 포트폴리오의 ‘기록
							수정’이나 봇의 변경 요청으로만 바뀌어요.
						</p>
					{/if}
				</Card>
			</div>
			{#if pp}
				<div id="c-plan" class="m4">
					<Card title="매수 계획">
						<ProfilePlan plan={pp.plan} currency={pp.header.currency} />
					</Card>
				</div>
			{/if}
			<div id="c-memo" class="m5">
				<Card title="종목 메모" sub="최근 분석 기준">
					{#if pp}
						{#if pp.stance}
							<p class="stance text-sm">
								<span class="nchip">{pp.stance.label}</span>{#if pp.stance.source}<span class="hint"
										>({pp.stance.source})</span
									>{/if}
							</p>
						{/if}
						{#if pp.memo}
							<p class="pmemo" class:clamp={!memoOpen}>{pp.memo}</p>
							{#if pp.memo.length > 120}
								<button
									type="button"
									class="more text-sm"
									aria-expanded={memoOpen}
									onclick={() => (memoOpen = !memoOpen)}>{memoOpen ? '접기' : '더 보기'}</button
								>
							{/if}
						{/if}
						{#if full.memo?.reason}
							<dl class="ctx">
								<div>
									<dt>이유</dt>
									<dd>
										{full.memo.reason}{#if full.memo.reasonSource}<span class="hint"
												>({full.memo.reasonSource})</span
											>{/if}
									</dd>
								</div>
							</dl>
						{/if}
						<h3 class="sub-h">시장관</h3>
						<ProfileViews views={pp.views} />
					{:else if full.memo}
						{@const m = full.memo}
						<dl class="ctx">
							{#if m.reason}
								<div>
									<dt>이유</dt>
									<dd>
										{m.reason}{#if m.reasonSource}<span class="hint">({m.reasonSource})</span>{/if}
									</dd>
								</div>
							{/if}
							{#if m.alignment}
								{@const a = ALIGNMENT_LABEL[m.alignment]}
								<div>
									<dt>시장관</dt>
									<dd><Badge tone={a.tone}>{a.label}</Badge> {m.alignReason ?? ''}</dd>
								</div>
							{/if}
							{#each m.lenses as l (l.key)}
								<div>
									<dt>{LENS_LABEL[l.key]}</dt>
									<dd>
										{l.text}{#if l.source}<span class="hint">({l.source})</span>{/if}
									</dd>
								</div>
							{/each}
						</dl>
					{:else}
						{@render none(
							NotebookText,
							'메모가 아직 없어요',
							'기업분석 리포트가 생기면 선택 이유와 시장관 일치 여부를 여기 요약해요.'
						)}
					{/if}
				</Card>
			</div>
			{#if pp}
				<div id="c-schedule" class="m9">
					<Card title="일정">
						<ProfileSchedule schedule={pp.schedule} today={kstToday()} />
					</Card>
				</div>
			{/if}
			<div id="c-target" class="m11">
				<Card title="목표가 이력" sub="최근 순">
					{#if full.targetsError}
						{@render fail()}
					{:else if full.targets.length === 0}
						{@render none(
							Target,
							'목표가 기록이 없어요',
							'기업분석 리포트에서 목표가를 제시하면 여기에 쌓여요.'
						)}
					{:else}
						{@render targetCard(price)}
					{/if}
				</Card>
			</div>
			{#if !relLeft}
				{@render relCard()}
			{/if}
		</div>
	</div>
	{#if pp && prof.status === 'ok'}
		<div class="bottom">
			<Card>
				<ProfileRationale rationale={pp.rationale} />
			</Card>
			<ProfileSources
				sources={pp.sources}
				generatedAt={prof.profile.generated_at}
				ticker={i.ticker}
			/>
		</div>
	{/if}
{/if}

{#snippet relCard()}
	<div id="c-rel" class="m12">
		<Card title="관련 기록" sub="이 종목이 나온 리포트·일지·브리핑">
			{@render related()}
		</Card>
	</div>
{/snippet}

<!-- 보조 카드의 작은 빈 상태(DS §7-15 v1.7.5): 아이콘 + 한 줄 제목 + 한 줄 설명 -->
{#snippet none(icon: typeof ChartLine, title: string, desc: string)}
	<div class="mini">
		<Icon {icon} size={20} />
		<p><b>{title}</b><span class="hint">{desc}</span></p>
	</div>
{/snippet}
{#snippet fail(title?: string)}
	<ErrorState {title} desc="다른 정보는 그대로 볼 수 있어요." onretry={reload} />
{/snippet}

{#snippet dcol(d: string)}
	{@const p = dateParts(d)}
	<span class="dcol num"
		>{#if p}<b>{p.day}</b>{p.month}월{:else}{d}{/if}</span
	>
{/snippet}

{#snippet priceCard(
	series: Full['series'],
	ref: { v: number; label: string } | undefined,
	ccy: 'KRW' | 'USD',
	price: number
)}
	{@const pts = range === 'm' ? series.slice(-22) : series}
	{@const yearAgo = series.at(-1)!.as_of.replace(/^\d{4}/, (y) => String(+y - 1))}
	{@const full = series[0].as_of <= yearAgo}
	{@const win = full ? series.filter((s) => s.as_of >= yearAgo) : series}
	{@const lo = Math.min(...win.map((s) => s.close))}
	{@const hi = Math.max(...win.map((s) => s.close))}
	{@const posPct = rangePosition(lo, hi, price)}
	<div class="seg">
		<SegmentedControl
			ariaLabel="기간"
			options={[
				{ value: 'm', label: '1개월' },
				{ value: 'all', label: '기록 전체' }
			]}
			value={range}
			onchange={(v) => (range = v)}
		/>
	</div>
	<LazyChart
		load={loadLine}
		height={260}
		props={{
			labels: pts.map((s) => shortDate(s.as_of) ?? s.as_of),
			// t482: 기간 등락으로 선 색(상승 빨강·하락 파랑·보합 회색)
			series: [
				{
					name: '종가',
					values: pts.map((s) => s.close),
					color: TONE_COLOR[trendTone(pts.map((s) => s.close))]
				}
			],
			ariaLabel: `${data.instrument.name} 종가 추이`,
			area: true,
			digits: ccy === 'USD' ? 2 : 0,
			mobileGrid: 3,
			refLine: ref
		}}
	/>
	<p class="hint">
		기록된 날의 종가만 표시({shortDate(pts[0].as_of)}~{shortDate(pts.at(-1)!.as_of)}). 단위: {ccy ===
		'USD'
			? '달러'
			: '원'}
	</p>
	{#if posPct != null}
		{@const label = full ? '52주' : '기록 기간'}
		<div class="range">
			<p class="row text-sm">
				<span class="muted">{label} 범위에서 현재 위치</span><b class="num">{Math.round(posPct)}%</b
				>
			</p>
			<div
				class="track"
				role="img"
				aria-label="{label} 최저 {unitPrice(lo, ccy)}, 최고 {unitPrice(hi, ccy)}, 현재 {unitPrice(
					price,
					ccy
				)}"
			>
				<i style:left="{posPct}%"></i>
			</div>
			<p class="row hint">
				<span>최저 {unitPrice(lo, ccy)} · 최고 {unitPrice(hi, ccy)}</span>
			</p>
		</div>
	{/if}
{/snippet}

{#snippet flowCard(pts: FlowPt[], fromReport: boolean, unit: string | null)}
	{#if pts.length === 0}
		{@render none(
			ChartColumn,
			'수급 기록이 아직 없어요',
			'브리핑에서 수급이 기록되면 여기에 쌓여요.'
		)}
	{:else}
		{@const key = who === 'f' ? 'foreign_net_buy' : 'inst_net_buy'}
		{@const sum = (k: typeof key) => pts.reduce((a, s) => a + (s[k] ?? 0), 0)}
		{@const both = pts.findLast((s) => (s.foreign_net_buy ?? 0) > 0 && (s.inst_net_buy ?? 0) > 0)}
		<div class="seg">
			<SegmentedControl
				ariaLabel="투자자"
				options={[
					{ value: 'f', label: '외국인' },
					{ value: 'i', label: '기관' }
				]}
				value={who}
				onchange={(v) => (who = v)}
			/>
		</div>
		<LazyChart
			load={loadBar}
			height={200}
			props={{
				items: pts.map((s) => ({ label: shortDate(s.as_of) ?? s.as_of, value: s[key] ?? 0 })),
				ariaLabel: `${who === 'f' ? '외국인' : '기관'} 일별 순매수`,
				digits: 0,
				unit: unit ?? '',
				compact: true
			}}
		/>
		<p class="hint">
			최근 {pts.length}거래일 · 순매수(+) 빨강 ▲ / 순매도(−) 파랑 ▼ · {unit
				? `단위 ${unit}`
				: '단위 정보 없음'} ·
			{shortDate(pts.at(-1)!.as_of)}까지 기록{#if fromReport && prof.status === 'ok'}
				· 리포트 {dateWd(prof.profile.as_of)} 기준{/if}
		</p>
		<dl class="kv">
			<div>
				<dt>외국인 합계</dt>
				<dd data-testid="flow-sum-f">
					<Delta value={sum('foreign_net_buy')} digits={0} suffix={unit ?? ''} />
				</dd>
			</div>
			<div>
				<dt>기관 합계</dt>
				<dd data-testid="flow-sum-i">
					<Delta value={sum('inst_net_buy')} digits={0} suffix={unit ?? ''} />
				</dd>
			</div>
			<div>
				<dt>마지막 동반 순매수일</dt>
				<dd>{both ? shortDate(both.as_of) : '—'}</dd>
			</div>
		</dl>
	{/if}
{/snippet}

{#snippet related()}
	{#if relGroups.some((g) => g.failed)}
		<p class="hint" role="alert">일부 기록을 불러오지 못했어요. 새로 고치면 다시 불러와요.</p>
	{/if}
	{#each relGroups as g, gi (gi)}
		<h3 class="rel-h">
			{g.h}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- journalHref = resolve(/journal) + ?ticker -->
			{#if g.more}<a class="text-sm" href={journalHref}>전체 보기</a>{/if}
		</h3>
		{#if g.failed}<p class="muted text-sm">{g.failMsg}</p>
		{:else if g.items.length}
			<ul class="rel">
				{#each g.items as x (x.id)}
					<li>
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- relGroups가 resolve·analysisHref로 만든 경로 -->
						<a href={x.href}>
							{@render dcol(x.date)}
							<span>
								{#if x.tag}<Badge tone={x.info ? 'info' : 'default'}>{x.tag}</Badge>{/if}
								<b class="block text-sm">{x.title}</b>
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}<p class="muted text-sm">{g.empty}</p>{/if}
	{/each}
{/snippet}

{#snippet targetCard(price: number | null)}
	{@const official = full.targets.find((x) => x.source === 'internal' && x.target_price != null)}
	{@const slugOf = new Map(full.reports.map((r) => [r.id, r.slug]))}
	{#if official}
		<p class="row tp-now text-sm">
			<span
				>최근 목표가 <b class="num">{unitPrice(official.target_price, official.currency)}</b></span
			>
			{#if price}<span
					>현재가 대비 <Delta
						value={((official.target_price! - price) / price) * 100}
						digits={1}
					/></span
				>{/if}
			<Badge>투자의견 {OPINION[official.opinion]}</Badge>
		</p>
	{/if}
	<ul class="rel">
		{#each full.targets as x, k (k)}
			{@const prev = full.targets
				.slice(k + 1)
				.find((y) => y.source === x.source && y.source_name === x.source_name)}
			{@const slug = slugOf.get(x.report_id)}
			<!-- 1줄 날짜·출처 … 목표가 / 2줄 이전·상향·의견 … 리포트 보기(DS §7-15 v1.7.5) -->
			<li class="tp">
				<p class="row">
					<span>
						<b class="num text-sm">{x.as_of.slice(2).replaceAll('-', '.')}</b>
						<Badge tone={x.source === 'internal' ? 'accent' : 'default'}
							>{x.source === 'internal' ? '공식' : '증권사'}{x.source_name
								? ` · ${x.source_name}`
								: ''}</Badge
						>
					</span>
					<b class="num">{unitPrice(x.target_price, x.currency)}</b>
				</p>
				<p class="row">
					<span class="hint num">
						{#if prev?.target_price != null && x.target_price != null && prev.target_price !== x.target_price}
							이전 {unitPrice(prev.target_price, x.currency)}
							{#if x.target_price < prev.target_price}<span class="mw-down">▼ 하향</span
								>{:else}<span class="mw-up">▲ 상향</span>{/if} ·
						{/if}의견 {OPINION[x.opinion]}{#if x.note}
							· {x.note}{/if}
					</span>
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- analysisHref: 앱 고정 경로(/analyses/[slug]) -->
					{#if slug}<a class="go" href={analysisHref(slug, data.instrument.ticker)}
							>리포트 보기<Icon icon={ChevronRight} size={14} /></a
						>{/if}
				</p>
			</li>
		{/each}
	</ul>
	<p class="hint">
		‘공식’은 투자 분석 봇이 남긴 목표가 기록이에요. 의견 기준: 목표가까지 +20% 이상 매수 · −10%~+20%
		중립 · −10% 미만 매도.
	</p>
{/snippet}

<style>
	.mb,
	.acts,
	.qhead {
		margin-bottom: 14px;
	}
	.qhead,
	.row {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-end;
		gap: 8px 16px;
	}
	.chips,
	.acts,
	.jump {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
	}
	h2 {
		margin-top: 6px;
		font-size: var(--text-xl);
		font-weight: 700;
	}
	.code,
	.muted {
		color: var(--color-muted);
	}
	.code {
		font-size: var(--text-lg);
		font-weight: 600;
	}
	.px {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
	}
	.big {
		font-size: 28px;
		line-height: 1.2;
		font-weight: 800;
	}
	@media (min-width: 1024px) {
		.big {
			font-size: var(--text-3xl);
			line-height: var(--text-3xl--line-height);
		}
	}
	.jump {
		flex-wrap: nowrap;
		overflow-x: auto;
		margin-bottom: 16px;
	}
	.jump a {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 14px;
		border: 1px solid var(--color-line);
		border-radius: 999px;
		background: var(--color-surface);
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 500;
	}
	/* 묶음5b B-2: PC 8:4 · 태블릿 6:6 · 모바일 1열(아래 순서 m1~m12) */
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
		gap: 16px;
		align-items: start;
	}
	.col {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.seg {
		margin-bottom: 8px;
	}
	.hint {
		display: block;
		margin-top: 6px;
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.kv {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px 16px;
		margin-top: 10px;
	}
	.kv dt,
	.ctx dt {
		color: var(--color-subtle);
		font-weight: 400;
		font-size: var(--text-xs);
	}
	.kv dd {
		color: var(--color-text);
		font-weight: 600;
	}
	.trig,
	.range {
		margin-top: 14px;
	}
	.track {
		position: relative;
		height: 8px;
		margin: 8px 0 4px;
		border-radius: 4px;
		background: var(--color-surface-3);
	}
	.track i {
		position: absolute;
		top: -3px;
		width: 4px;
		height: 14px;
		margin-left: -2px;
		border-radius: 2px;
		background: var(--color-chart-1);
	}
	.rel-h {
		display: flex;
		justify-content: space-between;
		margin: 14px 0 2px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
	}
	.rel-h:first-of-type {
		margin-top: 0;
	}
	.rel li {
		border-top: 1px solid var(--color-line);
	}
	.rel a {
		display: flex;
		gap: 12px;
		padding: 10px 0;
		min-height: 48px;
		color: inherit;
	}
	.rel a:hover b {
		color: var(--color-accent);
	}
	.dcol {
		flex: none;
		width: 36px;
		text-align: center;
		color: var(--color-muted);
		font-size: var(--text-xs);
	}
	.dcol b {
		display: block;
		font-size: var(--text-lg);
		color: var(--color-text);
	}
	.tp {
		padding: 8px 0 0;
	}
	.tp .row {
		align-items: center;
	}
	/* 카드 머리 링크 터치 높이 40(PC)/44(모바일) */
	.pf {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
	}
	.rel .go {
		padding: 0;
		display: inline-flex;
		align-items: center;
		gap: 2px;
		min-height: 40px;
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	/* §30 P1-2: 빈 보조 카드 높이 ≤ 96px */
	:global(.card:has(.mini)) {
		padding-block: 4px;
	}
	:global(.card:has(.mini)) > :global(.card-head) {
		margin-bottom: 4px;
	}
	.mini {
		display: flex;
		gap: 10px;
		padding: 0;
		color: var(--color-muted);
	}
	.mini b {
		display: block;
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	.bn {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.st {
		flex: 1 1 auto;
		min-width: 0;
	}
	.rl {
		min-height: 40px;
	}
	.tp-now {
		justify-content: flex-start;
		margin-bottom: 12px;
	}
	.ctx div {
		padding: 8px 0;
		border-top: 1px solid var(--color-line);
	}
	.ctx div:first-child {
		border-top: 0;
	}
	@media (max-width: 1023px) {
		.grid {
			grid-template-columns: 1fr 1fr;
		}
	}
	/* §30 P1-2: 자료가 적은 종목은 관련 기록을 두 열 아래 전체 폭으로(PC·태블릿 왼쪽 열 아래 빈 공간 줄임) */
	@media (max-width: 639px) {
		.grid {
			display: flex;
			flex-direction: column;
			align-items: stretch;
		}
		.jump a,
		.rel .go,
		.pf,
		.rl {
			min-height: 44px;
		}
		.col {
			display: contents;
		}
		.m1 {
			order: 1;
		}
		.m2 {
			order: 2;
		}
		.m3 {
			order: 3;
		}
		.m4 {
			order: 4;
		}
		.m5 {
			order: 5;
		}
		.m6 {
			order: 6;
		}
		.m7 {
			order: 7;
		}
		.m8 {
			order: 8;
		}
		.m9 {
			order: 9;
		}
		.m10 {
			order: 10;
		}
		.m11 {
			order: 11;
		}
		.m12 {
			order: 12;
		}
		/* §30 P1-2: 모바일에서 자료가 적은 종목은 관련 기록을 보유·시세 다음으로 */
		.sparse .m12 {
			order: 3;
		}
		.sparse :is(.m3, .m4, .m5, .m6, .m7, .m8, .m9, .m10, .m11) {
			order: 13;
		}
		.qhead {
			align-items: flex-start;
		}
		.px {
			align-items: flex-start;
		}
	}
	.bottom {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-top: 16px;
	}
	.rstamp {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		margin: 6px 0 0;
	}
	.nchip {
		display: inline-block;
		padding: 2px 10px;
		border-radius: 999px;
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.pbanner {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		margin: 12px 0 0;
		padding: 10px 14px;
		border-radius: 10px;
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.stance {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		margin: 0 0 8px;
	}
	.pmemo {
		margin: 0;
		white-space: pre-line;
		line-height: 1.6;
	}
	.pmemo.clamp {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.more {
		min-height: 40px;
		padding: 0;
		background: none;
		border: 0;
		color: var(--color-accent);
	}
	.sub-h {
		margin: 12px 0 4px;
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	@media (max-width: 639px) {
		.grid {
			gap: 12px;
		}
	}
</style>
