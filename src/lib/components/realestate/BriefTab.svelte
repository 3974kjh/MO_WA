<script lang="ts">
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	/**
	 * 오늘 브리핑 탭: 가장 최근 1건은 헤드라인·요약으로, 나머지는 월별 날짜 목록으로(제목·요약만, 본문 없음).
	 * 최신 브리핑이 오늘 것이 아니면 그렇게 알려 준다(어제 것을 오늘 것처럼 보이지 않게).
	 */
	import { resolve } from '$app/paths';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import MonthGroupList from '$lib/components/ui/MonthGroupList.svelte';
	import {
		formatBriefingDate,
		groupByMonth,
		headlineText,
		shortBriefingDate
	} from '$lib/routing/briefings';

	type Item = {
		id: string;
		slug: string;
		title: string;
		headline: string | null;
		summary: string | null;
		report_date: string;
		/** 같은 날 부속 리포트(점수 근거) — 줄 수에 안 세고 링크로만 */
		companion?: { slug: string; title: string };
	};
	let {
		briefs,
		todayKst,
		error,
		onretry
	}: { briefs: Item[]; todayKst: string; error: string | null; onretry?: () => void } = $props();

	let latest = $derived(briefs[0] ?? null);
	let rest = $derived(briefs.slice(1));
	let groups = $derived(groupByMonth(rest));
	let isToday = $derived(latest ? latest.report_date === todayKst : false);
	let latestHead = $derived(latest ? headlineText(latest.headline, latest.summary) : null);
	let summaryLines = $derived(
		(latest?.summary ?? '')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
	);
	const compHref = (i: Item) => (i.companion ? href({ ...i, slug: i.companion.slug }) : '');
	const href = (i: Item, mode?: 'detail') =>
		`${resolve('/(app)/realestate/briefs/[date]/[slug]', { date: i.report_date, slug: i.slug })}${mode ? `?mode=${mode}` : ''}`;
</script>

{#if error}
	<Card>
		<ErrorState
			title="부동산 브리핑을 불러오지 못했어요"
			desc="잠시 후 다시 시도해 주세요."
			{onretry}
		/>
	</Card>
{:else if !latest}
	<Card>
		<EmptyState
			icon="🗂"
			title="오늘 브리핑이 아직 없어요"
			desc="수도권 부동산·청약 브리핑이 만들어지면 이 탭에서 요약과 상세로 읽을 수 있어요."
		/>
	</Card>
{:else}
	<div class="wrap" data-testid="re-brief-tab">
		<Card>
			<p class="kicker text-sm" data-testid="re-brief-kicker">
				{#if isToday}오늘 브리핑{:else}가장 최근 브리핑{/if}
				<span class="num">· {formatBriefingDate(latest.report_date)}</span>
			</p>
			{#if !isToday}
				<p class="note text-sm" data-testid="re-brief-not-today">
					오늘 {shortBriefingDate(todayKst)} 브리핑은 아직 없어요.
				</p>
			{/if}
			<h3 class="headline">
				<UpDownText text={latestHead?.source === 'headline' ? latestHead.text : latest.title} />
			</h3>
			{#if latestHead?.source === 'headline'}
				<p class="sub text-sm">{latest.title}</p>
			{/if}
			{#if summaryLines.length}
				<ul class="summary" aria-label="요약">
					{#each summaryLines as line, i (i)}<li><UpDownText text={line} /></li>{/each}
				</ul>
			{/if}
			<div class="actions">
				<!-- eslint-disable svelte/no-navigation-without-resolve -- href()가 resolve()로 만든 주소에 ?mode만 붙임 -->
				<a class="btn preset-filled-brand" href={href(latest)} data-testid="re-brief-open"
					>요약 보기</a
				>
				<a
					class="btn preset-outlined-surface-500"
					href={href(latest, 'detail')}
					data-testid="re-brief-open-detail">상세 보기</a
				>
				{#if latest.companion}
					<a
						class="btn preset-outlined-surface-500"
						href={compHref(latest)}
						data-testid="re-brief-open-companion">점수 근거 리포트</a
					>
				{/if}
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</div>
		</Card>

		{#if rest.length}
			<div data-testid="re-brief-list">
				<MonthGroupList {groups} itemKey={(it) => it.id}>
					{#snippet item(it: Item)}
						<div class="rw">
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href()가 resolve()로 만든 주소 -->
							<a class="row" href={href(it)}>
								<span class="d num">{shortBriefingDate(it.report_date)}</span>
								<span class="t"
									><UpDownText text={headlineText(it.headline, it.summary).text} /></span
								>
							</a>
							{#if it.companion}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href()가 resolve()로 만든 주소 -->
								<a class="comp" href={compHref(it)} data-testid="re-brief-companion"
									>점수 근거<span class="sr-only"> ({shortBriefingDate(it.report_date)})</span></a
								>
							{/if}
						</div>
					{/snippet}
				</MonthGroupList>
			</div>
		{/if}
	</div>
{/if}

<style>
	.wrap {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.kicker {
		color: var(--color-accent);
		font-weight: 700;
	}
	.note {
		color: var(--color-muted);
		margin-top: 2px;
	}
	.headline {
		font-size: var(--text-xl);
		font-weight: 700;
		line-height: 1.5;
		margin-top: 8px;
		overflow-wrap: anywhere;
	}
	.sub {
		color: var(--color-muted);
		margin-top: 2px;
	}
	.summary {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-left: 18px;
		margin-top: 12px;
		list-style: disc;
		color: var(--color-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 16px;
	}
	.rw {
		display: flex;
		align-items: stretch;
	}
	.rw .row {
		flex: 1;
		min-width: 0;
	}
	.comp {
		display: inline-flex;
		align-items: center;
		flex: none;
		min-height: 44px;
		padding: 0 16px 0 8px;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-accent);
		text-decoration: none;
	}
	.comp:hover {
		text-decoration: underline;
	}
	.row {
		display: grid;
		grid-template-columns: 64px minmax(0, 1fr);
		gap: 12px;
		align-items: baseline;
		min-height: 44px;
		padding: 12px 16px;
		color: inherit;
		text-decoration: none;
	}
	.row:hover {
		background: var(--color-surface-2);
	}
	.d {
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.t {
		overflow-wrap: anywhere;
	}
</style>
