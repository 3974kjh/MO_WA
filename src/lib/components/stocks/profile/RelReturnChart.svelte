<script lang="ts">
	/**
	 * 묶음5b B-3(3) 상대수익률·지수비교 12M(지연 청크). 시작점 0% 누적, 종목 chart-1 2px · 지수 chart-7 1.5px · 0% 기준선.
	 * 위에 결과 문장 1줄(값만 부호색), 아래 1M·3M·6M·12M 표.
	 * R-1: 문장·차트 끝값·표 12M 행은 relReturnView 한 번의 계산에서 나온다(12개월 못 채우면 '최근 N거래일', 12M 행 —).
	 */
	import { isMobileChart, plainNumber } from '$lib/charts/layout';
	import { observeWidth } from '$lib/charts/observeWidth';
	import Delta from '$lib/components/ui/Delta.svelte';
	import {
		BENCH_LABEL,
		cumulativeReturn,
		relReturnView,
		type BenchKey,
		type OhlcvRow
	} from '$lib/stocks/profile';
	import { linePath, md, niceTicks } from './svgPath';

	let {
		rows,
		bench,
		name
	}: {
		rows: readonly OhlcvRow[];
		bench: { key: BenchKey; close: ReadonlyArray<number | null> } | null;
		name: string;
	} = $props();

	let width = $state(600);
	let mobile = $derived(isMobileChart(width));
	let H = $derived(mobile ? 180 : 200);
	let view = $derived(relReturnView(rows, bench?.close ?? null));
	let s = $derived(view.from);
	let dates = $derived(rows.slice(s).map((r) => r[0]));
	let mine = $derived(cumulativeReturn(rows.slice(s).map((r) => r[4])));
	let idx = $derived(
		bench && bench.close.length === rows.length ? cumulativeReturn(bench.close.slice(s)) : []
	);
	let bLabel = $derived(bench ? BENCH_LABEL[bench.key] : '지수');
	let lastMine = $derived(view.mine ?? NaN);
	let lastIdx = $derived(view.idx ?? NaN);

	const M = { l: 8, t: 10, b: 22 };
	let geo = $derived.by(() => {
		const fin = [...mine, ...idx, 0].filter(Number.isFinite);
		let lo = Math.min(...fin);
		let hi = Math.max(...fin);
		const pad = (hi - lo) * 0.08 || 1;
		lo -= pad;
		hi += pad;
		const axisW = 52;
		const iw = Math.max(1, width - M.l - axisW);
		const ih = H - M.t - M.b;
		const n = dates.length;
		return {
			iw,
			x: (i: number) => M.l + (n <= 1 ? 0 : (i / (n - 1)) * iw),
			y: (v: number) => M.t + (1 - (v - lo) / (hi - lo)) * ih,
			ticks: niceTicks(lo, hi, mobile ? 3 : 4),
			n
		};
	});
	// 오른쪽 끝 값 라벨 2개: 겹치면 위아래로 민다
	let labels = $derived.by(() => {
		const a = Number.isFinite(lastMine) ? geo.y(lastMine) : null;
		const b = Number.isFinite(lastIdx) ? geo.y(lastIdx) : null;
		if (a != null && b != null && Math.abs(a - b) < 14) {
			const mid = (a + b) / 2;
			return a <= b ? { a: mid - 7, b: mid + 7 } : { a: mid + 7, b: mid - 7 };
		}
		return { a, b };
	});
	/** t482: 끝 값 라벨의 % — 상승 빨강·하락 파랑 */
	const tone = (v: number) => (v > 0 ? 'tu' : v < 0 ? 'td' : '');
	const pctTxt = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${plainNumber(Math.abs(v), 1)}%`;
	let table = $derived(view.table);
</script>

{#if Number.isFinite(lastMine)}
	<p class="lead" data-testid="relret-lead">
		{view.label}
		<Delta value={lastMine} digits={1} />{#if Number.isFinite(lastIdx)}, {bLabel}보다
			<Delta value={lastMine - lastIdx} digits={1} suffix="%p" />
			{lastMine - lastIdx >= 0 ? '높아요' : '낮아요'}{/if}
	</p>
{/if}
<div class="plot" {@attach observeWidth((w) => (width = w))}>
	<svg
		role="img"
		aria-label="{name}와 {bLabel} 누적 수익률 비교"
		width="100%"
		height={H}
		viewBox="0 0 {width} {H}"
	>
		{#each geo.ticks as tv (tv)}
			<line class="grid" x1={M.l} x2={M.l + geo.iw} y1={geo.y(tv)} y2={geo.y(tv)} />
			<text class="ax" x={M.l + geo.iw + 6} y={geo.y(tv) + 4}>{plainNumber(tv, 0)}%</text>
		{/each}
		<line class="zero" x1={M.l} x2={M.l + geo.iw} y1={geo.y(0)} y2={geo.y(0)} />
		{#if bench}<path class="idx" d={linePath(idx, geo.x, geo.y)} />{/if}
		<path class="mine" d={linePath(mine, geo.x, geo.y)} />
		{#if labels.b != null}<text
				class="vl idxl"
				x={M.l + geo.iw - 4}
				y={labels.b + 4}
				text-anchor="end">{bLabel} <tspan class="pt {tone(lastIdx)}">{pctTxt(lastIdx)}</tspan></text
			>{/if}
		{#if labels.a != null}<text class="vl" x={M.l + geo.iw - 4} y={labels.a + 4} text-anchor="end"
				>{name} <tspan class="pt {tone(lastMine)}">{pctTxt(lastMine)}</tspan></text
			>{/if}
		{#if geo.n > 1}
			<text class="ax" x={M.l} y={H - 6}>{md(dates[0])}</text>
			<text class="ax" x={M.l + geo.iw} y={H - 6} text-anchor="end">{md(dates[geo.n - 1])}</text>
		{/if}
	</svg>
</div>
<table class="rt text-sm" data-testid="relret-table">
	<thead
		><tr
			><th scope="col">기간</th><th scope="col">종목</th><th scope="col">{bLabel}</th><th
				scope="col">차이</th
			></tr
		></thead
	>
	<tbody>
		{#each table as r (r.k)}
			<tr>
				<th scope="row">{r.k}</th>
				<td
					>{#if r.a != null}<Delta value={r.a} digits={1} />{:else}—{/if}</td
				>
				<td
					>{#if r.b != null}<Delta value={r.b} digits={1} />{:else}—{/if}</td
				>
				<td
					>{#if r.d != null}<Delta value={r.d} digits={1} suffix="%p" />{:else}—{/if}</td
				>
			</tr>
		{/each}
	</tbody>
</table>

<style>
	.lead {
		margin: 0 0 8px;
		font-size: var(--text-md);
	}
	svg {
		display: block;
	}
	.grid {
		stroke: var(--color-chart-grid);
	}
	.zero {
		stroke: var(--color-line-strong);
		stroke-width: 1;
	}
	.ax {
		fill: var(--color-chart-axis);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	.mine {
		fill: none;
		stroke: var(--color-chart-1);
		stroke-width: 2;
	}
	.idx {
		fill: none;
		stroke: var(--color-chart-7);
		stroke-width: 1.5;
	}
	.vl {
		fill: var(--color-text);
		font-size: 11px;
		font-weight: 600;
		paint-order: stroke;
		stroke: var(--color-surface);
		stroke-width: 3px;
	}
	.idxl {
		fill: var(--color-muted);
	}
	.rt {
		width: 100%;
		margin-top: 8px;
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}
	.rt th,
	.rt td {
		padding: 6px 4px;
		border-top: 1px solid var(--color-line);
		text-align: right;
	}
	.rt th:first-child {
		text-align: left;
		color: var(--color-muted);
		font-weight: 500;
	}
	.rt thead th {
		border-top: 0;
		color: var(--color-muted);
		font-weight: 500;
	}
	.pt {
		font-weight: 700;
	}
	.tu {
		fill: var(--color-up);
	}
	.td {
		fill: var(--color-down);
	}
</style>
