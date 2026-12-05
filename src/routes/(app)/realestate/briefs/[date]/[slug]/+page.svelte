<script lang="ts">
	// 부동산 브리핑 상세: 메타·요약/상세(?mode=)·출처. 본문(ReportView)은 검사를 통과한 저장 렌더 캐시만(브리핑 상세와 같은 경로).
	import { goto } from '$app/navigation';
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
		if (search === page.url.search) return;
		// 경로는 이 리포트의 정식 경로(서버가 날짜·slug 검사를 거쳐 만든 값). 쿼리만 바꾼다.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(`${data.path}${search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}
	const listHref = `${resolve('/(app)/realestate')}?tab=brief`;
</script>

<svelte:head><title>{formatBriefingDate(b.report_date)} 부동산 브리핑 · MO_WA</title></svelte:head>

<article class="detail" data-testid="re-brief-detail" data-mode={data.mode} data-slug={b.slug}>
	<header class="head">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve('/(app)/realestate')에 ?tab만 붙인 주소 -->
		<a class="back text-sm" href={listHref}>← 부동산 브리핑 목록</a>
		<h2 class="title">{b.title}</h2>
		<p class="date num">{formatBriefingDate(b.report_date)}</p>
		{#if headline}<p class="headline">{headline}</p>{/if}
		{#if b.tags.length}
			<div class="tags">
				{#each uniqueValues(b.tags) as t (t)}<Tag>{t}</Tag>{/each}
			</div>
		{/if}
		<SegmentedControl
			ariaLabel="본문 보기"
			options={[
				{ value: 'summary', label: '요약' },
				{ value: 'detail', label: '상세' }
			]}
			value={data.mode}
			onchange={setMode}
		/>
	</header>

	{#if summaryLines.length}
		<section class="summary" aria-label="요약">
			<ul>
				{#each summaryLines as line, i (i)}<li>{line}</li>{/each}
			</ul>
		</section>
	{:else}
		<p class="pending text-sm">요약이 아직 없어요.</p>
	{/if}

	{#if data.mode === 'detail'}
		{#if data.body}
			{#if data.body.toc.length}
				<nav class="toc text-sm" aria-label="목차">
					<ol>
						{#each data.body.toc as t (t.id)}
							<li class="l{t.level}"><a href="#{t.id}">{t.text}</a></li>
						{/each}
					</ol>
				</nav>
			{/if}
			<ReportView report={data.body} mode="detail" visual />
			<ReportToc items={data.body.toc} />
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
	.toc {
		padding-left: 4px;
	}
	.toc li {
		padding: 2px 0;
	}
	.toc .l3 {
		padding-left: 12px;
	}
	.toc a {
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
