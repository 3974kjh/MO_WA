<script lang="ts">
	/**
	 * 비중 트리맵(t498·t499): 파이·도넛을 모두 대신한다. squarified 배치(d3 없음, 지연 로드 없음).
	 * 칸 = 이름 + 비중 %, 작은 칸은 %만 또는 비움 → 칸을 누르거나 올리면 아래 줄에 상세. 색은 회색 + 강조색 하나(큰 순서로 명도 차).
	 * 수익률(delta)이 있으면 범례·상세에서 오르면 빨강, 내리면 파랑. 범례 표(이름·값·%)는 읽기 면으로 항상 둔다.
	 * 범례 이름을 눌러도 그 칸이 골라진다(한 항목이 거의 전부일 때 작은 칸을 고르는 길).
	 */
	import { observeWidth } from '$lib/charts/observeWidth';
	import {
		TM_H,
		TM_W,
		cellBg,
		cellFg,
		labelTier,
		treemapCells,
		treemapSummary,
		type TreemapInput
	} from '$lib/charts/treemap';
	import { upDownClass } from '$lib/format/updown';
	import { formatSigned } from '$lib/format/number';
	import type { Currency } from '$lib/format/money';
	import Money from '$lib/components/ui/Money.svelte';

	let {
		items,
		ariaLabel,
		total,
		currency = 'KRW',
		sub,
		valueKind = 'pct',
		class: className = ''
	}: {
		items: readonly TreemapInput[];
		ariaLabel: string;
		/** 위에 보일 합계 금액 */
		total?: number;
		currency?: Currency;
		/** 합계 이름(예: '총 평가금액') */
		sub?: string;
		/** 범례 '값' 열: pct면 %만, KRW·USD면 금액 + % */
		valueKind?: 'pct' | Currency;
		class?: string;
	} = $props();

	let cells = $derived(treemapCells(items));
	let hasDelta = $derived(cells.some((c) => c.delta != null));
	let width = $state(340);
	let active = $state<number | null>(null);
	let cur = $derived(active != null ? cells[active] : undefined);
	// 항목이 바뀌면(보기 전환 등) 고른 칸을 풀어 다른 칸 상세가 남지 않게
	$effect.pre(() => {
		void cells;
		active = null;
	});
	const pct1 = (p: number) => `${p.toFixed(1)}%`;
</script>

<div class="tm {className}">
	{#if total !== undefined}
		<p class="tm-total">
			<span>{sub ?? '합계'}</span><b><Money value={total} {currency} label={sub ?? '합계'} /></b>
		</p>
	{/if}
	{#if cells.length > 0}
		<div
			class="tm-box"
			role="group"
			aria-label={treemapSummary(ariaLabel, cells)}
			style:aspect-ratio="{TM_W} / {TM_H}"
			{@attach observeWidth((w) => (width = w || 340))}
		>
			{#each cells as c, i (i)}
				{@const tier = labelTier((c.w / TM_W) * width, (c.h / TM_H) * ((width * TM_H) / TM_W))}
				<button
					type="button"
					class="tm-cell"
					class:on={active === i}
					style:left="{(c.x / TM_W) * 100}%"
					style:top="{(c.y / TM_H) * 100}%"
					style:width="{(c.w / TM_W) * 100}%"
					style:height="{(c.h / TM_H) * 100}%"
					style:background={cellBg(c.rank)}
					style:color={cellFg(c.rank)}
					style:padding={tier === 2 ? undefined : tier === 1 ? '4px 3px' : '0'}
					style:border-width={tier ? undefined : '0'}
					style:--i={i}
					aria-label="{c.label} {pct1(c.pct)}"
					onclick={() => (active = i)}
					onmouseenter={() => (active = i)}
					onfocus={() => (active = i)}
				>
					{#if tier === 2}<span class="nm">{c.label}</span>{/if}
					{#if tier > 0}<span class="pc">{pct1(c.pct)}</span>{/if}
				</button>
			{/each}
		</div>
		<p class="tm-detail" aria-live="polite">
			{#if cur}
				<b>{cur.label}</b>
				<span class="num">{pct1(cur.pct)}</span>
				{#if valueKind !== 'pct'}<span class="num"
						><Money value={cur.value} currency={valueKind} label={cur.label} /></span
					>{/if}
				{#if cur.delta != null}<span class="num {upDownClass(cur.delta, 1)}"
						>{formatSigned(cur.delta, 1)}%</span
					>{/if}
				{#if cur.members}<span class="mem">{cur.members.join(', ')}</span>{/if}
			{:else}
				<span class="hint">칸을 누르면 자세한 값이 보여요</span>
			{/if}
		</p>
	{/if}
	<table class="leg-table">
		<caption class="sr-only">{ariaLabel} 범례</caption>
		<thead class="sr-only">
			<tr>
				<th scope="col">항목</th>
				{#if valueKind !== 'pct'}<th scope="col">금액</th>{/if}
				<th scope="col">비중</th>
				{#if hasDelta}<th scope="col">수익률</th>{/if}
			</tr>
		</thead>
		<tbody>
			{#each cells as c, i (i)}
				<tr class:on={active === i}>
					<th scope="row">
						<!-- 아주 작은 칸도 범례 줄로 고를 수 있다(이름 버튼 32px + 줄 여백 ≈ 42px 줄) -->
						<button
							type="button"
							class="leg-btn"
							aria-pressed={active === i}
							onclick={() => (active = i)}
							><i style:background={cellBg(c.rank)} aria-hidden="true"></i>{c.label}</button
						>
						{#if c.members}<span class="members">{c.members.join(', ')}</span>{/if}
					</th>
					{#if valueKind !== 'pct'}
						<td class="num"><Money value={c.value} currency={valueKind} label={c.label} /></td>
					{/if}
					<td class="num pct">{pct1(c.pct)}</td>
					{#if hasDelta}
						<td class="num {upDownClass(c.delta, 1)}"
							>{c.delta != null ? `${formatSigned(c.delta, 1)}%` : '—'}</td
						>
					{/if}
				</tr>
			{:else}
				<tr><td class="empty" colspan="4">표시할 비중이 없습니다</td></tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.tm {
		width: 100%;
	}
	.tm-total {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		margin: 0 0 10px;
		font-size: var(--text-sm);
		color: var(--color-subtle);
	}
	.tm-total b {
		font-family: var(--font-num);
		font-size: 18px;
		color: var(--color-text);
	}
	.tm-box {
		position: relative;
		width: 100%;
		min-height: 180px;
	}
	.tm-cell {
		position: absolute;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: flex-start;
		gap: 2px;
		overflow: hidden;
		box-sizing: border-box;
		padding: 5px 6px;
		/* 칸 사이 간격 3px: 투명 테두리 + 바탕은 안쪽만 칠한다(아주 가는 칸도 상자 밖으로 안 나감) */
		border: 1.5px solid transparent;
		background-clip: padding-box;
		border-radius: calc(var(--radius-sm) + 1.5px);
		text-align: left;
		line-height: 1.25;
		cursor: pointer;
		animation: mw-pop-in var(--mw-dur-3) var(--mw-ease-out) both;
		animation-delay: calc(var(--i) * 18ms);
	}
	.tm-cell:focus-visible,
	.tm-cell.on {
		outline: 2px solid var(--color-text);
		outline-offset: -2px;
	}
	.nm {
		max-width: 100%;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: var(--text-xs);
		font-weight: 700;
	}
	.pc {
		white-space: nowrap;
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
		font-size: var(--text-xs);
	}
	.tm-detail {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		min-height: 3.2em;
		margin: 8px 0 4px;
		font-size: var(--text-sm);
	}
	.tm-detail .num {
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.hint,
	.mem {
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.leg-table {
		width: 100%;
		font-size: var(--text-sm);
		border-collapse: collapse;
	}
	.leg-table th,
	.leg-table td {
		padding: 5px 0;
		font-weight: 400;
		text-align: left;
		vertical-align: top;
	}
	.leg-table td.num {
		text-align: right;
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		padding-left: 12px;
		white-space: nowrap;
	}
	.leg-btn {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.leg-table tr.on .leg-btn {
		font-weight: 700;
	}
	.leg-table tr.on .leg-btn i {
		outline: 2px solid var(--color-text);
		outline-offset: 1px;
	}
	.leg-table th,
	.leg-table td {
		vertical-align: middle;
	}
	.leg-table i {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin-right: 8px;
		border-radius: 2px;
	}
	.members {
		display: block;
		margin-left: 18px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.empty {
		color: var(--color-muted);
	}
</style>
