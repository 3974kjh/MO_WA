<script lang="ts">
	// IP-1 투자 원칙(읽기 전용). **임시 화면**: 배치·시각 요소는 디자이너 스펙 대기(DEV-DESIGN §A-4).
	// 데이터 상태(오류·없음·현행·이전 버전)만 기존 토큰·컴포넌트로 보인다. 수정 UI 없음.
	import { resolve } from '$app/paths';
	import type { PageData } from './$types';
	import ReportView from '$lib/components/report/ReportView.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import { formatBriefingDate } from '$lib/routing/briefings';

	let { data }: { data: PageData } = $props();
	let s = $derived(data.selected);
	const versionHref = (date: string, isCurrent: boolean) =>
		isCurrent ? resolve('/(app)/principles') : `${resolve('/(app)/principles')}?v=${date}`;
</script>

<svelte:head><title>투자 원칙 · MO_WA</title></svelte:head>

<article class="detail" data-testid="principles">
	<header class="head">
		<h2>투자 원칙</h2>
		{#if s}
			<span class="badges">
				{#if data.isCurrent}<Badge tone="ok" icon="✓">현행</Badge>
				{:else}<Badge tone="warn">이전 버전</Badge>{/if}
			</span>
			<p class="muted num text-sm" data-testid="principles-date">
				개정 {formatBriefingDate(s.report_date)} · v{s.version}
			</p>
			{#if !data.isCurrent && data.current}
				<a
					class="link text-sm"
					href={resolve('/(app)/principles')}
					data-testid="principles-to-current"
					>현행 원칙 보기 ({formatBriefingDate(data.current.report_date)})</a
				>
			{/if}
		{/if}
	</header>

	{#if data.error}
		<p class="muted text-sm" role="alert" data-testid="principles-error">{data.error}</p>
	{:else if !s}
		<p class="muted text-sm" data-testid="principles-empty">아직 등록된 투자 원칙이 없어요.</p>
	{:else}
		{#if data.body}
			<ReportView report={data.body} mode="detail" />
		{:else}
			<p class="muted text-sm" data-testid="principles-pending">본문은 준비 중이에요.</p>
		{/if}

		<section aria-label="개정 이력" data-testid="principles-history">
			<h3 class="text-sm">개정 이력</h3>
			<ul>
				{#each data.history as h (h.id)}
					{@const cur = h.id === data.current?.id}
					<li>
						<!-- eslint-disable svelte/no-navigation-without-resolve -- resolve() 결과에 ?v=만 붙임 -->
						<a
							href={versionHref(h.report_date, cur)}
							aria-current={h.id === s.id ? 'page' : undefined}
							>{formatBriefingDate(h.report_date)}</a
						>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
						{#if cur}<span class="muted text-sm">현행</span>{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<footer class="muted text-sm">
		원칙은 직접 고치지 않아요. 개정 요청은
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 확인 대기 목록 앵커 -->
		<a class="link" href="{resolve('/(app)/portfolio')}#queue" data-testid="principles-proposals"
			>확인 대기</a
		>에서 승인해요. · 투자 권유 아님
	</footer>
</article>

<style>
	.detail,
	.head {
		max-width: var(--size-prose);
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.head {
		align-items: flex-start;
		gap: 8px;
	}
	h2 {
		font-size: var(--text-xl);
		font-weight: 700;
	}
	.badges {
		display: flex;
		gap: 6px;
	}
	.muted {
		color: var(--color-muted);
	}
	.link {
		color: var(--color-accent);
		font-weight: 600;
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-top: 8px;
	}
	li a {
		color: var(--color-accent);
	}
	li a[aria-current='page'] {
		color: var(--color-text);
		font-weight: 700;
	}
	footer {
		border-top: 1px solid var(--color-line);
		padding-top: 12px;
	}
</style>
