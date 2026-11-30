<script lang="ts">
	/** B-4 일정: 날짜순, 지난 일정 숨김, 7일 이내 날짜 굵게. 0건이면 한 줄 빈 상태. */
	import { dateWd, SCHEDULE_KIND_LABEL, type StockProfilePayload } from '$lib/stocks/profile';

	let { schedule, today }: { schedule: StockProfilePayload['schedule']; today: string } = $props();
	const soon = (d: string) => (Date.parse(d) - Date.parse(today)) / 86_400_000 <= 7;
	let items = $derived(
		[...schedule].filter((s) => s.date >= today).sort((a, b) => a.date.localeCompare(b.date))
	);
</script>

{#if items.length === 0}
	<p class="empty text-sm">이번 리포트에는 다가오는 일정이 없어요</p>
{:else}
	<ul class="sch">
		{#each items as s, i (i)}
			<li>
				<span class="d num" class:soon={soon(s.date)}>{dateWd(s.date)}</span>
				<span class="t">{s.label}</span>
				<span class="badge text-xs">{SCHEDULE_KIND_LABEL[s.kind] ?? s.kind}</span>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.sch {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		gap: 8px;
		align-items: center;
		padding: 8px 0;
		border-top: 1px solid var(--color-line);
	}
	li:first-child {
		border-top: 0;
	}
	.d {
		flex: 0 0 80px;
		color: var(--color-muted);
	}
	.d.soon {
		color: var(--color-text);
		font-weight: 700;
	}
	.t {
		flex: 1;
		min-width: 0;
	}
	.badge {
		padding: 2px 8px;
		border-radius: 6px;
		background: var(--color-surface-2);
		color: var(--color-muted);
	}
	.empty {
		margin: 0;
		color: var(--color-muted);
	}
</style>
