<script lang="ts">
	import ContextChip, { type ChipGroup } from '$lib/components/ui/ContextChip.svelte';
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	// 부동산 브리핑 상세: 메타·요약/상세(?mode=)·출처. 본문(ReportView)은 검사를 통과한 저장 렌더 캐시만(브리핑 상세와 같은 경로).
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { PageData } from './$types';
	import ReportView from '$lib/components/report/ReportView.svelte';
	import ReportToc from '$lib/components/report/ReportToc.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Tag from '$lib/components/ui/Tag.svelte';
	import { uniqueValues } from '$lib/format/unique';
	import { formatKstShort } from '$lib/format/datetime';
	import { formatBriefingDate } from '$lib/routing/briefings';
	import { withDetailMode, type DetailMode } from '$lib/routing/listQuery';
	import { createTabNav } from '$lib/nav/tabNav.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import TabLoading from '$lib/components/ui/TabLoading.svelte';

	let { data }: { data: PageData } = $props();
	let b = $derived(data.briefing);
	let headline = $derived(b.headline?.trim() || null);
	let summaryLines = $derived(
		(b.summary ?? '')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
	);

	function setMode(mode: DetailMode) {
		const search = withDetailMode(page.url.searchParams, mode);
		// t484: 모드 버튼은 바로 바뀌고, 상세 본문은 서버 load 동안 진행 표시(이미 본 모드는 캐시로 바로)
		void modeNav.go(`${data.path}${search}`, modeKey(mode));
	}
	const modeKey = (m: string) => `${page.url.pathname}|${m}`;
	const modeNav = createTabNav({
		key: () => modeKey(data.mode),
		data: () => data,
		replaceState: true
	});
	let viewMode = $derived(modeNav.activeKey.split('|')[1] as DetailMode);
	let vbody = $derived((modeNav.cachedView ?? data).body);
	const listHref = `${resolve('/(app)/realestate')}?tab=brief`;
	// t487: 요약/상세 버튼이 사라지면 위에 뜨는 컨텍스트 칩(같은 setMode) — 목차는 오른쪽 위(겹치면 칩 아래로, t510)
	let modeEl = $state<HTMLDivElement>();
	let chipGroups = $derived<ChipGroup[]>([
		{
			label: '보기',
			options: (
				[
					['summary', '요약'],
					['detail', '상세']
				] as const
			).map(([id, label]) => ({
				id,
				label,
				active: viewMode === id,
				onpick: () => setMode(id)
			}))
		}
	]);
</script>

<svelte:head><title>{formatBriefingDate(b.report_date)} 부동산 브리핑 · MO_WA</title></svelte:head>

<article
	class="detail"
	data-testid="re-brief-detail"
	data-mode={modeNav.viewKey.split('|')[1]}
	data-slug={b.slug}
>
	<header class="head">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve('/(app)/realestate')에 ?tab만 붙인 주소 -->
		<a class="back text-sm" href={listHref}>← 부동산 브리핑 목록</a>
		<h2 class="title">{b.title}</h2>
		<p class="date num">{formatBriefingDate(b.report_date)}</p>
		{#if headline}<p class="headline">{headline}</p>{/if}
		{#if b.tags.length}
			<div class="tags">
				{#each uniqueValues(b.tags) as t (t)}<Tag title={t}>{t}</Tag>{/each}
			</div>
		{/if}
		<ContextChip watch={modeEl} groups={chipGroups} label="부동산 브리핑 보기" />
		<div class="mode-ctl" bind:this={modeEl}>
			<SegmentedControl
				ariaLabel="본문 보기"
				options={[
					{ value: 'summary', label: '요약' },
					{ value: 'detail', label: '상세' }
				]}
				value={viewMode}
				onchange={setMode}
			/>
		</div>
	</header>

	{#if summaryLines.length}
		<section class="summary" aria-label="요약">
			<ul>
				{#each summaryLines as line, i (i)}<li><UpDownText text={line} /></li>{/each}
			</ul>
		</section>
	{:else}
		<p class="pending text-sm">요약이 아직 없어요.</p>
	{/if}

	{#if viewMode === 'detail'}
		{#if modeNav.failed}
			<ErrorState
				title="상세 본문을 불러오지 못했어요"
				desc="네트워크 상태를 확인하고 다시 시도해 주세요."
				onretry={() => modeNav.retry()}
			/>
		{:else if modeNav.loading}
			<TabLoading label="상세 본문 불러오는 중" />
		{:else if vbody}
			<div class="mw-panel-in"><ReportView report={vbody} mode="detail" visual /></div>
		{:else}
			<p class="pending text-sm" data-testid="detail-pending">상세 본문은 준비 중이에요.</p>
		{/if}
	{/if}

	{#if b.sources.length}
		<ul class="sources" aria-label="출처">
			{#each b.sources as s, i (i)}
				<li>{s.label} · {s.publisher} · {formatKstShort(s.accessed_at)}</li>
			{/each}
		</ul>
	{/if}

	<footer class="foot text-sm">
		{#if b.generated_at}<span class="num">생성 {formatKstShort(b.generated_at)}</span> ·
		{/if}<span class="num">v{b.version}</span> · 투자 권유 아님
	</footer>
	{#if viewMode === 'detail' && vbody && !modeNav.loading && !modeNav.failed}
		<!-- 떠 있는 목차는 맨 끝(바닥 여백이 꼬리말 아래에 생긴다) -->
		<ReportToc items={vbody.toc} />
	{/if}
</article>

<style>
	.detail {
		max-width: var(--size-prose);
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.head {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
	}
	.back {
		color: var(--color-muted);
	}
	.title {
		font-size: var(--text-xl);
		font-weight: 700;
	}
	.date {
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.headline {
		font-size: var(--text-lg);
		font-weight: 600;
		line-height: 1.6rem;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.summary ul {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-left: 18px;
		list-style: disc;
	}
	.pending {
		color: var(--color-muted);
	}
	.sources {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.foot {
		color: var(--color-subtle);
		border-top: 1px solid var(--color-line);
		padding-top: 12px;
	}
</style>
