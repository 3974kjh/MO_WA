<script lang="ts">
	/** 일지 행 배지 줄: 구분 · 종목 · 상태(점검 제외) · 봇 배지(봇이 쓴 행만, R-CLS-05). */
	import Badge from '$lib/components/ui/Badge.svelte';
	import {
		JOURNAL_KIND_ICON,
		JOURNAL_KIND_TONE,
		JOURNAL_STATE_LABEL,
		JOURNAL_STATE_TONE,
		itemTickers,
		kindLabel,
		type JournalItem
	} from '$lib/journal/view';
	import { NO_TICKER_NAMES, tickerDisplay, type TickerNames } from '$lib/stocks/tickerLabel';

	let {
		item,
		state = true,
		names = NO_TICKER_NAMES
	}: { item: JournalItem; state?: boolean; names?: TickerNames } = $props();
</script>

<span class="badges">
	<Badge tone={JOURNAL_KIND_TONE[item.kind]} icon={JOURNAL_KIND_ICON[item.kind]}
		>{kindLabel(item.kind)}</Badge
	>
	{#each itemTickers(item) as t (t)}{@const d = tickerDisplay(t, names)}<span
			class="tk"
			title={d.code ? `${d.label} (${d.code})` : d.label}
			data-ticker={t}>{d.label}</span
		>{/each}
	{#if state && item.kind !== 'review'}
		<Badge tone={JOURNAL_STATE_TONE[item.state]}>{JOURNAL_STATE_LABEL[item.state]}</Badge>
	{/if}
	{#if item.bot}
		<span data-testid="bot-badge"
			><Badge tone="accent" icon="⚙" title="봇이 쓴 일지">{item.bot.name || '봇'}</Badge></span
		>
	{/if}
</span>

<style>
	.badges {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	/* 긴 종목명: 한 줄 + 말줄임(390에서 행 밖으로 넘치지 않게), 전체 이름·코드는 title */
	.tk {
		display: inline-block;
		height: 22px;
		line-height: 20px;
		max-width: min(100%, 12rem);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		vertical-align: middle;
		padding: 0 8px;
		border: 1px solid var(--color-line-strong);
		border-radius: 999px;
		font-size: var(--text-xs, 12px);
		color: var(--color-muted);
	}
</style>
