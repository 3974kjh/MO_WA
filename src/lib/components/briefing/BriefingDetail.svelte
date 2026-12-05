<script lang="ts">
	// FE-04 브리핑 상세: 메타·요약/상세 모드(?mode=)·목록 링크. 상세 모드 본문(ReportView)은 검사를 통과한 저장 렌더 캐시만.
	// 묶음 5: `/briefings/[date]`·`/briefings/[date]/[slug]`가 함께 쓴다. 주간 배지·기간(§28-A A-3), 이전·다음(A-4).
	import { uniqueValues } from '$lib/format/unique';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { BriefingDetailData } from '$lib/server/web/briefingDetail';
	import ReportView from '$lib/components/report/ReportView.svelte';
	import ReportToc from '$lib/components/report/ReportToc.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Tag from '$lib/components/ui/Tag.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import { formatKstShort } from '$lib/format/datetime';
	import {
		WEEKLY_REPORT_KIND,
		formatBriefingDate,
		formatBriefingPeriod,
		shortBriefingDate
	} from '$lib/routing/briefings';
	import { withDetailMode, type DetailMode } from '$lib/routing/listQuery';

	let { data }: { data: BriefingDetailData } = $props();

	let b = $derived(data.briefing);
	let weekly = $derived(b.kind === WEEKLY_REPORT_KIND);
	let period = $derived(weekly ? formatBriefingPeriod(b.period_start, b.period_end) : null);
	// 상세에서는 요약이 바로 아래에 다 보이므로, 헤드라인이 없으면 헤드라인 줄을 두지 않는다(대체 문구·개발어 없음).
	let headline = $derived(b.headline?.trim() || null);
	let summaryLines = $derived(
		(b.summary ?? '')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
	);
	let kindLabel = $derived(weekly ? '주간 브리핑' : '브리핑');

	function setMode(mode: DetailMode) {
		const search = withDetailMode(page.url.searchParams, mode);
		if (search === page.url.search || !data.path) return;
		// 경로는 resolve()로 만들고 쿼리만 붙인다(이 리포트의 정식 경로 — [slug] 주소도 그대로 유지).
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(`${resolve(data.path)}${search}`, {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
	}
</script>

<svelte:head><title>{formatBriefingDate(b.report_date)} {kindLabel} · MO_WA</title></svelte:head>

<article
	class="detail"
	data-testid="briefing-detail"
	data-mode={data.mode}
	data-kind={b.kind}
	data-slug={b.slug}
>
	<header class="head">
		<a class="back text-sm" href={resolve('/briefings')}>← 브리핑 목록</a>
		<h2 class="title">{b.title}</h2>
		<p class="date num">
			{#if weekly}<Badge>주간</Badge>{/if}
			{#if period}<span class="period" data-testid="briefing-period">{period}</span>
			{:else}<span>{formatBriefingDate(b.report_date)}</span>{/if}
		</p>
		{#if headline}<p class="headline">{headline}</p>{/if}
		{#if b.tags.length}
			<div class="tags">
				{#each uniqueValues(b.tags) as t (t)}
					<Tag>{t}</Tag>
				{/each}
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
				{#each summaryLines as line, i (i)}
					<li>{line}</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if !summaryLines.length}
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
			<p class="pending text-sm" data-testid="detail-pending">상세 근거 본문은 준비 중이에요.</p>
		{/if}
	{/if}

	{#if data.prev || data.next}
		<nav class="adjacent" aria-label="이전·다음 {kindLabel}" data-testid="briefing-adjacent">
			{#if data.prev}
				<a class="adj prev" href={resolve(data.prev.path)} data-testid="briefing-prev">
					<span class="adj-k text-sm">‹ 이전 {kindLabel}</span>
					<span class="adj-t"
						><span class="num">{shortBriefingDate(data.prev.report_date)}</span>
						{data.prev.title}</span
					>
				</a>
			{:else}<span class="adj-empty prev" aria-hidden="true"></span>{/if}
			{#if data.next}
				<a class="adj next" href={resolve(data.next.path)} data-testid="briefing-next">
					<span class="adj-k text-sm">다음 {kindLabel} ›</span>
					<span class="adj-t"
						><span class="num">{shortBriefingDate(data.next.report_date)}</span>
						{data.next.title}</span
					>
				</a>
			{:else}<span class="adj-empty next" aria-hidden="true"></span>{/if}
		</nav>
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
	.date {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	/* §28-A A-4: 본문 끝 2칸 이동 카드. 없는 쪽은 비워 두고 반 폭 유지, 모바일은 위아래(다음이 위) */
	.adjacent {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.adj {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 4px;
		min-height: 64px;
		min-width: 0;
		padding: 12px 16px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: inherit;
		text-decoration: none;
	}
	.adj:hover {
		background: var(--color-surface-2);
	}
	.adj.next {
		text-align: right;
		grid-column: 2;
	}
	.adj.prev,
	.adj-empty.prev {
		grid-column: 1;
		grid-row: 1;
	}
	.adj-empty.next {
		grid-column: 2;
	}
	.adj.next,
	.adj-empty.next {
		grid-row: 1;
	}
	.adj-k {
		color: var(--color-muted);
	}
	.adj-t {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@media (max-width: 639px) {
		.adjacent {
			grid-template-columns: 1fr;
		}
		.adj-empty {
			display: none;
		}
		.adj.next {
			grid-column: 1;
			grid-row: 1;
		}
		.adj.prev {
			grid-column: 1;
			grid-row: 2;
		}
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
		border-left: 2px solid var(--color-line);
		padding-left: 12px;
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
