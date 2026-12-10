<script lang="ts">
	import ContextChip, { type ChipGroup } from '$lib/components/ui/ContextChip.svelte';
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	// FE-10: 목록 검색·URL 상태(?q=&tag=&month=). FE-04: 월 그룹(sticky 헤더)·행 전체 링크·등락률(PC)·페이지 이동.
	import { uniqueValues } from '$lib/format/unique';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import type { PageData } from './$types';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import Delta from '$lib/components/ui/Delta.svelte';
	import OverflowChips from '$lib/components/ui/OverflowChips.svelte';
	import MonthGroupList from '$lib/components/ui/MonthGroupList.svelte';
	import TagRow from '$lib/components/ui/TagRow.svelte';
	import SearchBox from '$lib/components/ui/SearchBox.svelte';
	import FilterDate from '$lib/components/ui/picker/FilterDate.svelte';
	import { rangeLabel } from '$lib/components/ui/picker/calendar';
	import { gotoListSearch } from '$lib/routing/listNav';
	import { revealListTop, searchOf } from '$lib/nav/listTop';
	import { createSearchSync } from '$lib/routing/searchSync';
	import {
		briefingSearch,
		isValidTag,
		SEARCH_DEBOUNCE_MS,
		type BriefingQuery
	} from '$lib/routing/listQuery';
	import {
		WEEKLY_REPORT_KIND,
		briefingDetailPath,
		dateParts,
		formatBriefingPeriod,
		groupByMonth,
		headlineText
	} from '$lib/routing/briefings';
	import Badge from '$lib/components/ui/Badge.svelte';

	type BriefingListItem = PageData['briefings']['items'][number];

	let { data }: { data: PageData } = $props();

	// 입력 중인 글자(끝 공백 포함)는 지키고, 뒤로 가기 등으로 URL이 바뀌었을 때만 맞춘다.
	let qInput = $state('');
	let box = $state<ReturnType<typeof SearchBox>>();
	// FE-10 Low-1: 입력 대기 중이거나 우리가 보낸 q의 이동이 아직 안 끝났으면 입력창을 덮지 않는다.
	const sync = createSearchSync();
	$effect.pre(() => {
		const q = data.query.q;
		// qInput은 추적하지 않는다(입력할 때마다 되돌리지 않도록). load 결과가 바뀔 때만 실행.
		untrack(() => {
			const v = sync.next(q, qInput, box?.isPending() ?? false);
			if (v !== null) qInput = v;
		});
	});
	// 뒤로 가기·링크 등 우리가 만들지 않은 이동: 대기 중인 입력을 버리고 URL 값을 따른다.
	beforeNavigate((nav) => {
		if (nav.type === 'goto') return;
		box?.cancel();
		sync.reset();
	});

	/**
	 * 쿼리 이동. 대기 중인 디바운스는 먼저 취소하고, 입력창의 현재 글자를 같은 이동에 싣는다
	 * (200ms 뒤 이전 q가 이 이동을 덮어쓰지 않도록).
	 */
	function navigate(next: Partial<BriefingQuery>, replaceState = false, pageNo?: number) {
		box?.cancel();
		if (next.q !== undefined) qInput = next.q;
		const q = next.q ?? qInput;
		const search = briefingSearch({ ...data.query, ...next, q }, { page: pageNo });
		const done = () => sync.settled(q);
		sync.sent(q);
		// B16: 쪽 버튼으로 간 이동만 끝난 뒤 목록 시작으로(필터·검색으로 쪽이 1로 돌아가는 건 그대로)
		pagerTo = pageNo === undefined ? null : searchOf(search);
		const nav = gotoListSearch(resolve('/briefings'), search, replaceState);
		if (nav) nav.then(done, done);
		else done();
	}

	let tags = $derived(
		// 허용 문자 밖 태그는 칩으로 내지 않는다(눌러도 필터가 버려지므로, FE-10 Low-2).
		[...data.briefings.items.flatMap((b) => b.tags), data.query.tag].filter(
			(t, i, all) => isValidTag(t) && all.indexOf(t) === i
		)
	);
	let tagItems = $derived([{ id: '', label: '전체' }, ...tags.map((t) => ({ id: t, label: t }))]);
	let groups = $derived(groupByMonth(data.briefings.items));
	let pageNo = $derived(data.briefings.page);
	let listEl = $state<HTMLDivElement>();
	let pagerTo: string | null = null;
	afterNavigate((nav) => {
		if (pagerTo !== null && nav.to?.url.search === pagerTo && listEl) revealListTop(listEl);
		pagerTo = null;
	});
	let totalPages = $derived(data.briefings.totalPages);
	let filtered = $derived(
		Boolean(data.query.q || data.query.tag || data.query.month || data.query.date)
	);

	// 날짜(PPMB-48): 하루 또는 기간. 적용한 값은 load를 기다리지 않고 바로 칸에 보인다(이동이 끝나면 URL 값을 따른다).
	let pendingDate = $state<{ from: string; to: string } | null>(null);
	let shownFrom = $derived(pendingDate ? pendingDate.from : data.query.date);
	let shownTo = $derived(pendingDate ? pendingDate.to : data.query.to);
	function pickDate(v: { from: string; to: string }) {
		pendingDate = v;
		// 날짜를 고르면 예전 주소의 month 조건은 함께 푼다(둘이 겹쳐 빈 목록이 되지 않게)
		navigate({ date: v.from, to: v.to, month: '' });
	}
	$effect(() => {
		void data.query.date;
		void data.query.to;
		pendingDate = null;
	});
	let countText = $derived.by(() => {
		const md = (s: string) => {
			const d = dateParts(s);
			return d ? `${d.month}월 ${d.day}일` : s;
		};
		const { date, to } = data.query;
		const when = date ? (to ? `${md(date)}–${md(to)}` : md(date)) : '';
		return when ? `${when} · ${data.briefings.total}건` : `${data.briefings.total}건`;
	});
	// t487: 필터 줄이 사라지면 위에 뜨는 컨텍스트 칩(같은 navigate)
	let toolbarEl = $state<HTMLDivElement>();
	let chipGroups = $derived<ChipGroup[]>(
		tags.length
			? [
					{
						label: '태그',
						options: [
							{
								id: '',
								label: '전체',
								active: !data.query.tag,
								onpick: () => navigate({ tag: '' })
							},
							...tags.map((t) => ({
								id: t,
								label: t,
								active: data.query.tag === t,
								onpick: () => navigate({ tag: t })
							}))
						]
					}
				]
			: [{ label: '태그', options: [{ id: '', label: '전체', active: true }] }]
	);
</script>

<svelte:head><title>브리핑 · MO_WA</title></svelte:head>

<ContextChip
	watch={toolbarEl}
	groups={chipGroups}
	note={shownFrom ? rangeLabel(shownFrom, shownTo) : ''}
	label="브리핑 목록 보기"
/>

<div class="toolbar" bind:this={toolbarEl}>
	<div class="row">
		<div class="grow">
			<SearchBox
				bind:this={box}
				bind:value={qInput}
				label="브리핑 검색"
				placeholder="키워드 검색 (예: 사이드카)"
				debounce={SEARCH_DEBOUNCE_MS}
				oninput={(v) => navigate({ q: v }, true)}
			/>
		</div>
		<div class="date">
			<FilterDate from={shownFrom} to={shownTo} onapply={pickDate} />
		</div>
	</div>
	{#if tags.length}
		<OverflowChips
			label="태그 필터"
			items={tagItems}
			value={data.query.tag}
			onchange={(id) => navigate({ tag: id })}
		/>
	{/if}
	<p class="count" aria-live="polite" data-testid="briefing-count">{countText}</p>
</div>

{#if data.error}
	<ErrorState desc="잠시 후 다시 시도해 주세요." />
{:else if data.briefings.items.length === 0}
	<EmptyState
		title={filtered ? '조건에 맞는 브리핑이 없어요' : '아직 브리핑이 없어요'}
		desc={filtered ? '검색어나 필터를 바꿔 보세요.' : undefined}
	>
		{#snippet action()}
			{#if filtered}
				<button
					type="button"
					class="btn preset-outlined-surface-500"
					onclick={() => navigate({ q: '', tag: '', month: '', date: '', to: '' })}
					>필터 초기화</button
				>
			{/if}
		{/snippet}
	</EmptyState>
{:else}
	<div class="groups" data-testid="briefing-list" tabindex="-1" bind:this={listEl}>
		<MonthGroupList {groups} itemKey={(b) => b.id}>
			{#snippet item(b: BriefingListItem)}
				{@const path = briefingDetailPath(b)}
				{@const d = dateParts(b.report_date)}
				{@const hl = headlineText(b.headline, b.summary)}
				{@const weekly = b.kind === WEEKLY_REPORT_KIND}
				{@const period = weekly ? formatBriefingPeriod(b.period_start, b.period_end) : null}
				{#snippet row()}
					<span class="date-col num">
						{#if d}<b>{d.day}</b><span>{d.month}월 {d.weekday}</span>{:else}{b.report_date}{/if}
					</span>
					<span class="body">
						{#if weekly}
							<span class="kind-row">
								<Badge>주간</Badge>{#if period}<span class="period num">{period}</span>{/if}
							</span>
						{/if}
						{#if hl.source === 'summary'}<span class="from-summary">요약에서 발췌</span>{/if}
						<span
							class="headline"
							class:excerpt={hl.source === 'summary'}
							class:missing={hl.source === 'none'}
							data-source={hl.source}><UpDownText text={hl.text} /></span
						>
						{#if b.tags.length}
							<TagRow tags={uniqueValues(b.tags)} />
						{/if}
					</span>
					{#if b.kospi_change_pct != null}
						<span class="pct hide-sm"><Delta value={b.kospi_change_pct} /></span>
					{/if}
				{/snippet}
				{#if path}
					<a class="item" href={resolve(path)}>{@render row()}</a>
				{:else}
					<div class="item">{@render row()}</div>
				{/if}
			{/snippet}
		</MonthGroupList>
	</div>
	{#if totalPages > 1}
		<nav class="pager" aria-label="페이지">
			<button
				type="button"
				class="btn preset-outlined-surface-500"
				disabled={pageNo <= 1}
				onclick={() => navigate({}, false, pageNo - 1)}>이전</button
			>
			<span class="num text-sm">{pageNo} / {totalPages}</span>
			<button
				type="button"
				class="btn preset-outlined-surface-500"
				disabled={pageNo >= totalPages}
				onclick={() => navigate({}, false, pageNo + 1)}>다음</button
			>
		</nav>
	{/if}
{/if}

<style>
	.toolbar {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-bottom: 16px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: center;
	}
	.grow {
		flex: 1 1 220px;
		min-width: 0;
	}
	/* PPMB-48: 날짜 = 요약 알약(고른 값만 글로). 좁은 폭에서는 검색창 아래 줄로 내려간다 */
	.date {
		flex: 0 1 auto;
		min-width: 0;
		display: flex;
	}
	.count {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.item {
		display: flex;
		align-items: center;
		gap: 14px;
		min-height: 56px;
		padding: 12px 16px;
		color: inherit;
		text-decoration: none;
	}
	a.item:hover {
		background: var(--color-surface-2);
	}
	.date-col {
		display: flex;
		flex-direction: column;
		align-items: center;
		flex: none;
		width: 44px;
		color: var(--color-muted);
		font-size: var(--text-xs);
	}
	.date-col b {
		font-size: 1.125rem;
		font-weight: 700;
		color: var(--color-text);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 6px;
		flex: 1;
		min-width: 0;
	}
	.headline {
		font-weight: 600;
		line-height: 1.4rem;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.headline.missing {
		color: var(--color-muted);
		font-weight: 400;
	}
	/* §28-A A-1: 요약에서 가져온 문구 — UI 15 보통 굵기 보조색, 위에 13 라벨 */
	.headline.excerpt {
		font-size: var(--text-base);
		font-weight: 400;
		color: var(--color-muted);
	}
	@media (max-width: 639px) {
		.headline.excerpt {
			-webkit-line-clamp: 3;
			line-clamp: 3;
		}
	}
	.from-summary {
		font-size: var(--text-sm);
		color: var(--color-muted);
		margin-bottom: -4px;
	}
	.kind-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.period {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.pct {
		flex: none;
		min-width: 64px;
		text-align: right;
		font-size: var(--text-sm);
	}
	@media (max-width: 767px) {
		.hide-sm {
			display: none;
		}
	}
	.groups:focus {
		outline: none;
	}
	.pager {
		display: flex;
		justify-content: center;
		align-items: center;
		gap: 12px;
		margin-top: 16px;
	}
</style>
