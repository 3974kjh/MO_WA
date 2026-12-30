<script lang="ts">
	import ContextChip, { type ChipGroup } from '$lib/components/ui/ContextChip.svelte';
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	// FE-04 브리핑 상세: 메타·요약/상세 모드(?mode=)·목록 링크. 상세 모드 본문(ReportView)은 검사를 통과한 저장 렌더 캐시만.
	// 묶음 5: `/briefings/[date]`·`/briefings/[date]/[slug]`가 함께 쓴다. 주간 배지·기간(§28-A A-3), 이전·다음(A-4).
	import { uniqueValues } from '$lib/format/unique';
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
	import { createTabNav } from '$lib/nav/tabNav.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';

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
		if (!data.path) return;
		// t484: 모드 버튼은 바로 바뀌고, 상세 본문은 서버 load 동안 진행 표시(이미 본 모드는 캐시로 바로)
		void modeNav.go(`${resolve(data.path)}${search}`, modeKey(mode));
	}
	const modeKey = (m: string) => `${page.url.pathname}|${m}`;
	const modeNav = createTabNav({
		key: () => modeKey(data.mode),
		data: () => data,
		replaceState: true
	});
	let viewMode = $derived(modeNav.activeKey.split('|')[1] as DetailMode);
	// t527: 그리는 쪽(shown)은 도착한 자료(또는 얕게 보는 캐시)만 따른다 — 기다리는 동안 이전 화면이 그대로고, 로딩 표시는 NavStage 카드 하나
	let shown = $derived(modeNav.viewKey.split('|')[1] as DetailMode);
	let vbody = $derived(modeNav.view.body);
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

<svelte:head><title>{formatBriefingDate(b.report_date)} {kindLabel} · MO_WA</title></svelte:head>

<article
	class="detail"
	data-testid="briefing-detail"
	data-mode={shown}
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
		{#if headline}<p class="headline"><UpDownText text={headline} /></p>{/if}
		{#if b.tags.length}
			<div class="tags">
				{#each uniqueValues(b.tags) as t (t)}
					<Tag title={t}>{t}</Tag>
				{/each}
			</div>
		{/if}
		<ContextChip watch={modeEl} groups={chipGroups} label="브리핑 보기" />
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
				{#each summaryLines as line, i (i)}
					<li><UpDownText text={line} /></li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if !summaryLines.length}
		<p class="pending text-sm">요약이 아직 없어요.</p>
	{/if}
	{#if modeNav.failed && viewMode === 'detail'}
		<ErrorState
			title="상세 본문을 불러오지 못했어요"
			desc="네트워크 상태를 확인하고 다시 시도해 주세요."
			onretry={() => modeNav.retry()}
		/>
	{:else if shown === 'detail'}
		{#if vbody}
			<div class="mw-panel-in"><ReportView report={vbody} mode="detail" visual /></div>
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
	{#if shown === 'detail' && vbody && !modeNav.failed}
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
		font-weight: 800;
		color: var(--mw-title);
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
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: var(--mw-card-bg);
		color: inherit;
		text-decoration: none;
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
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
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
		border-radius: 8px;
		padding: 10px 12px 10px 30px;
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
		border-top: 1px solid var(--mw-div);
		padding-top: 12px;
	}
</style>
