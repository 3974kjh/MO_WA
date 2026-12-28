<script lang="ts">
	/**
	 * 묶음5b B-3(2) 분기 실적 막대(지연 청크). 행 하나씩 전환(기본 매출·영업이익), 최근 8분기.
	 * 막대 chart-1, 추정치(E)는 테두리 + 채움 20%, 적자는 0선 아래 같은 색(빨강·파랑 금지).
	 * 막대 위 값은 PC만. '표로 보기' 토글, 스크린리더용 표는 항상 있다.
	 */
	import { isMobileChart, plainNumber } from '$lib/charts/layout';
	import { observeWidth } from '$lib/charts/observeWidth';
	import Delta from '$lib/components/ui/Delta.svelte';
	import type { FinancialTable } from '$lib/stocks/profile';
	import { stickyCol } from '$lib/actions/stickyCol';
	import '$lib/styles/sticky-col.css';

	let { table }: { table: FinancialTable } = $props();

	let width = $state(600);
	let mobile = $derived(isMobileChart(width));
	let rowKey = $state<string | null>(null);
	let showTable = $state(false);
	let choices = $derived(table.rows.slice(0, 4));
	let row = $derived(choices.find((r) => r.key === rowKey) ?? choices[0]);
	let periods = $derived(table.periods.slice(-8));
	let off = $derived(table.periods.length - periods.length);
	let vals = $derived(row ? row.values.slice(off) : []);
	const H = 200;
	const M = { t: 18, b: 24, x: 4 };
	let geo = $derived.by(() => {
		const fin = vals.filter((v): v is number => v != null && Number.isFinite(v));
		const hi = Math.max(0, ...fin);
		const lo = Math.min(0, ...fin);
		const ih = H - M.t - M.b;
		const y = (v: number) => M.t + ((hi - v) / (hi - lo || 1)) * ih;
		const n = Math.max(1, periods.length);
		const slot = Math.max(0, width - M.x * 2) / n; // Nit-7: 폭 측정 전(0) 음수 방지
		return { y, slot, bw: Math.min(40, slot * 0.6), y0: y(0) };
	});
	const short = (v: number, unit: string) =>
		unit === '억원' && Math.abs(v) >= 10_000
			? `${plainNumber(v / 10_000, 1)}조`
			: plainNumber(v, 0);
	let yoy = $derived.by(() => {
		let li = periods.length - 1;
		while (li >= 0 && (periods[li].estimate || vals[li] == null)) li--;
		if (li < 4) return null;
		const a = vals[li - 4];
		const b = vals[li];
		return a != null && b != null && a > 0 ? ((b - a) / a) * 100 : null;
	});
</script>

{#if row}
	<div class="top">
		{#if choices.length > 1}
			<div class="seg" role="group" aria-label="실적 항목">
				{#each choices as c (c.key)}
					<button
						type="button"
						class="chip"
						aria-pressed={row.key === c.key}
						onclick={() => (rowKey = c.key)}>{c.label}</button
					>
				{/each}
			</div>
		{/if}
		{#if yoy != null}<span class="muted text-sm">YoY <Delta value={yoy} digits={1} /></span>{/if}
	</div>
	<div {@attach observeWidth((w) => (width = w))}>
		<svg
			role="img"
			aria-label="분기 {row.label} 막대(단위 {row.unit})"
			width="100%"
			height={H}
			viewBox="0 0 {width} {H}"
		>
			<line class="zero" x1={M.x} x2={width - M.x} y1={geo.y0} y2={geo.y0} />
			{#each periods as p, i (p.key)}
				{@const v = vals[i]}
				{@const cx = M.x + geo.slot * (i + 0.5)}
				{#if v != null}
					<rect
						class="bar"
						class:est={p.estimate}
						x={cx - geo.bw / 2}
						y={Math.min(geo.y(v), geo.y0)}
						width={geo.bw}
						height={Math.max(1, Math.abs(geo.y(v) - geo.y0))}
					/>
					{#if !mobile}
						<text class="vl" x={cx} y={v >= 0 ? geo.y(v) - 4 : geo.y(v) + 12} text-anchor="middle"
							>{short(v, row.unit)}</text
						>
					{/if}
				{/if}
				<text class="ax" x={cx} y={H - 6} text-anchor="middle">{p.label}</text>
			{/each}
		</svg>
	</div>
	<p class="hint text-xs">단위 {row.unit || '—'} · 테두리 막대는 추정치(E)</p>
	<button
		type="button"
		class="tt text-sm"
		aria-expanded={showTable}
		onclick={() => (showTable = !showTable)}>{showTable ? '표 닫기' : '표로 보기'}</button
	>
	<div class={showTable ? 'tw mw-sc' : 'sr-only'} use:stickyCol>
		<table class={showTable ? 'ft text-sm' : undefined}>
			<thead
				><tr
					><th scope="col">항목</th>{#each periods as p (p.key)}<th scope="col">{p.label}</th
						>{/each}</tr
				></thead
			>
			<tbody>
				{#each table.rows as r (r.key)}
					<tr>
						<th scope="row">{r.label}{r.unit ? ` (${r.unit})` : ''}</th>
						{#each r.values.slice(off) as v, i (i)}<td>{v == null ? '—' : plainNumber(v, 0)}</td
							>{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<style>
	.top {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 8px;
	}
	.seg {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		flex: none;
		white-space: nowrap;
		min-height: 40px;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: 999px;
		background: var(--color-surface);
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.chip[aria-pressed='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip[aria-pressed='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	svg {
		display: block;
	}
	.zero {
		stroke: var(--color-line-strong);
	}
	.bar {
		fill: var(--color-chart-1);
	}
	.bar.est {
		fill: var(--color-chart-1);
		fill-opacity: 0.2;
		stroke: var(--color-chart-1);
		stroke-width: 1;
	}
	.vl,
	.ax {
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	.vl {
		fill: var(--color-text);
	}
	.ax {
		fill: var(--color-chart-axis);
	}
	.hint {
		margin: 4px 0 0;
		color: var(--color-subtle);
	}
	.muted {
		color: var(--color-muted);
	}
	.tt {
		min-height: 40px;
		padding: 0;
		background: none;
		border: 0;
		color: var(--color-accent);
	}
	.tw {
		overflow-x: auto;
		--mw-sc-head: var(--color-surface);
	}
	.ft {
		width: 100%;
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}
	.ft th,
	.ft td {
		padding: 6px 4px;
		border-top: 1px solid var(--color-line);
		text-align: right;
		white-space: nowrap;
	}
	.ft th[scope='col']:first-child {
		text-align: left;
	}
	.ft th[scope='row'] {
		padding-right: 10px;
		text-align: left;
		font-weight: 500;
	}
</style>
