<script lang="ts">
	/**
	 * 묶음5b B-3(1) 가격 + MA·볼린저 + 거래량(지연 청크 — MA·BB 계산은 브라우저에서만).
	 * 가격선 본문색 2px · MA20 chart-1 1.5px · MA60 chart-7 점선 · 볼린저 chart-7 50%/채움 8%.
	 * 거래량 chart-7 45%, 전일보다 오른 날만 70%(상승·하락색 금지). y축 오른쪽.
	 * 십자선 + 값 카드(마우스 이동·터치·키보드 ←→). 표 대체(스크린리더).
	 */
	import { isMobileChart, plainNumber } from '$lib/charts/layout';
	import { observeWidth } from '$lib/charts/observeWidth';
	import Delta from '$lib/components/ui/Delta.svelte';
	import { bollinger, movingAverage, type OhlcvRow } from '$lib/stocks/profile';
	import { bandPath, linePath, md, niceTicks } from './svgPath';

	let {
		rows,
		currency,
		name,
		refLine
	}: {
		rows: readonly OhlcvRow[];
		currency: 'KRW' | 'USD';
		name: string;
		refLine?: { v: number; label: string };
	} = $props();

	const PERIODS = [
		{ key: '1M', label: '1개월', n: 22 },
		{ key: '3M', label: '3개월', n: 66 },
		{ key: '6M', label: '6개월', n: 132 },
		{ key: '1Y', label: '1년', n: 260 }
	] as const;
	let period = $state<(typeof PERIODS)[number]['key']>('3M');
	let showMa20 = $state(true);
	let showMa60 = $state(false);
	let showBb = $state(true);
	let width = $state(600);
	let mobile = $derived(isMobileChart(width));
	const digits = $derived(currency === 'USD' ? 2 : 0);
	const fmt = (v: number) => plainNumber(v, digits);
	const unit = $derived(currency === 'USD' ? '달러' : '원');

	// 전체 시계열로 계산한 뒤 창만 자른다(창 시작에서도 MA가 이어진다)
	let calc = $derived.by(() => {
		const closes = rows.map((r) => r[4]);
		return {
			closes,
			ma20: movingAverage(closes, 20),
			ma60: movingAverage(closes, 60),
			bb: bollinger(closes, 20, 2)
		};
	});
	let win = $derived.by(() => {
		const n = PERIODS.find((p) => p.key === period)!.n;
		const s = Math.max(0, rows.length - n);
		const cut = <T,>(a: readonly T[]) => a.slice(s);
		return {
			rows: cut(rows),
			closes: cut(calc.closes),
			ma20: cut(calc.ma20),
			ma60: cut(calc.ma60),
			up: cut(calc.bb.upper),
			lo: cut(calc.bb.lower),
			prev: s > 0 ? rows[s - 1][4] : null
		};
	});

	const M = { l: 8, t: 8, gap: 8 };
	let PH = $derived(mobile ? 200 : 240);
	let VH = $derived(mobile ? 48 : 64);
	let axisW = $derived(
		Math.max(
			44,
			Math.max(
				...[...win.closes, ...(refLine ? [refLine.v] : [])]
					.filter(Number.isFinite)
					.map((v) => fmt(v).length),
				4
			) *
				7 +
				10
		)
	);
	let geo = $derived.by(() => {
		const n = win.rows.length;
		const vals = [...win.closes];
		if (showBb) vals.push(...win.up, ...win.lo);
		if (showMa20) vals.push(...win.ma20);
		if (showMa60) vals.push(...win.ma60);
		if (refLine && Number.isFinite(refLine.v)) vals.push(refLine.v);
		const fin = vals.filter(Number.isFinite);
		let lo = Math.min(...fin);
		let hi = Math.max(...fin);
		const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1;
		lo -= pad;
		hi += pad;
		const iw = Math.max(1, width - M.l - axisW);
		const x = (i: number) => M.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
		const y = (v: number) => M.t + (1 - (v - lo) / (hi - lo)) * PH;
		const vmax = Math.max(1, ...win.rows.map((r) => r[5]));
		const vy0 = M.t + PH + M.gap + VH;
		const bw = Math.max(1, (iw / Math.max(1, n)) * 0.7);
		return {
			n,
			iw,
			x,
			y,
			lo,
			hi,
			vy0,
			bw,
			vh: (v: number) => (v / vmax) * VH,
			ticks: niceTicks(lo, hi, mobile ? 3 : 4),
			xt: n > 1 ? [0, Math.floor((n - 1) / 2), n - 1] : [0]
		};
	});
	let H = $derived(M.t + PH + M.gap + VH + 22);

	let active = $state<number | null>(null);
	function pick(e: PointerEvent) {
		const rect = (e.currentTarget as Element).getBoundingClientRect();
		const rel = (e.clientX - rect.left - M.l) / geo.iw;
		active = Math.min(geo.n - 1, Math.max(0, Math.round(rel * (geo.n - 1))));
	}
	function key(e: KeyboardEvent) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		e.preventDefault();
		const cur = active ?? geo.n - 1;
		active = Math.min(geo.n - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1)));
	}
	let card = $derived.by(() => {
		if (active == null) return null;
		const r = win.rows[active];
		const prev = active > 0 ? win.rows[active - 1][4] : win.prev;
		return {
			r,
			chg: prev ? ((r[4] - prev) / prev) * 100 : null,
			ma20: win.ma20[active],
			ma60: win.ma60[active],
			up: win.up[active],
			lo: win.lo[active]
		};
	});
	let valueText = $derived.by(() => {
		const i = active ?? win.rows.length - 1;
		const r = win.rows[i];
		return r ? `${md(r[0])} 종가 ${fmt(r[4])}${unit}` : '';
	});
	let summary = $derived(
		win.rows.length
			? `${name} 종가 ${md(win.rows[0][0])} ${fmt(win.closes[0])}${unit}에서 ${md(win.rows.at(-1)![0])} ${fmt(win.closes.at(-1)!)}${unit}`
			: `${name} 종가 없음`
	);
</script>

<div class="pc">
	<div class="bar">
		<div class="seg" role="group" aria-label="기간">
			{#each PERIODS as p (p.key)}
				<button
					type="button"
					class="chip"
					aria-pressed={period === p.key}
					onclick={() => (period = p.key)}>{p.label}</button
				>
			{/each}
		</div>
		<div class="seg" role="group" aria-label="지표">
			<button
				type="button"
				class="chip"
				aria-pressed={showMa20}
				onclick={() => (showMa20 = !showMa20)}>MA20</button
			>
			<button
				type="button"
				class="chip"
				aria-pressed={showMa60}
				onclick={() => (showMa60 = !showMa60)}>MA60</button
			>
			<button type="button" class="chip" aria-pressed={showBb} onclick={() => (showBb = !showBb)}
				>볼린저</button
			>
		</div>
	</div>
	<p class="legend text-xs" aria-hidden="true">
		<span><i class="lg price"></i>가격</span>
		{#if showMa20}<span><i class="lg ma20"></i>MA20</span>{/if}
		{#if showMa60}<span><i class="lg ma60"></i>MA60</span>{/if}
		{#if showBb}<span><i class="lg bb"></i>볼린저(20,2)</span>{/if}
	</p>
	<div
		class="plot"
		role="slider"
		aria-label="{summary} · 좌우 화살표로 날짜 이동"
		aria-valuemin={0}
		aria-valuemax={Math.max(0, geo.n - 1)}
		aria-valuenow={active ?? Math.max(0, geo.n - 1)}
		aria-valuetext={valueText}
		tabindex="0"
		onpointermove={pick}
		onpointerdown={pick}
		onpointerleave={(e) => e.pointerType === 'mouse' && (active = null)}
		onkeydown={key}
		onblur={() => (active = null)}
		{@attach observeWidth((w) => (width = w))}
	>
		<svg aria-hidden="true" width="100%" height={H} viewBox="0 0 {width} {H}">
			{#each geo.ticks as tv (tv)}
				<line class="grid" x1={M.l} x2={M.l + geo.iw} y1={geo.y(tv)} y2={geo.y(tv)} />
				<text class="ax" x={M.l + geo.iw + 6} y={geo.y(tv) + 4}>{fmt(tv)}</text>
			{/each}
			{#if showBb}
				<path class="bbfill" d={bandPath(win.up, win.lo, geo.x, geo.y)} />
				<path class="bbline" d={linePath(win.up, geo.x, geo.y)} />
				<path class="bbline" d={linePath(win.lo, geo.x, geo.y)} />
			{/if}
			{#if showMa60}<path class="ma60" d={linePath(win.ma60, geo.x, geo.y)} />{/if}
			{#if showMa20}<path class="ma20" d={linePath(win.ma20, geo.x, geo.y)} />{/if}
			<path class="price" d={linePath(win.closes, geo.x, geo.y)} />
			{#if refLine && Number.isFinite(refLine.v) && refLine.v >= geo.lo && refLine.v <= geo.hi}
				<line class="ref" x1={M.l} x2={M.l + geo.iw} y1={geo.y(refLine.v)} y2={geo.y(refLine.v)} />
				<text class="reflabel" x={M.l + geo.iw - 4} y={geo.y(refLine.v) - 5} text-anchor="end"
					>{refLine.label}</text
				>
			{/if}
			{#each win.rows as r, i (r[0])}
				<rect
					class="vol"
					class:upday={i > 0 ? r[4] > win.rows[i - 1][4] : win.prev != null && r[4] > win.prev}
					class:downday={i > 0 ? r[4] < win.rows[i - 1][4] : win.prev != null && r[4] < win.prev}
					x={geo.x(i) - geo.bw / 2}
					y={geo.vy0 - geo.vh(r[5])}
					width={geo.bw}
					height={geo.vh(r[5])}
				/>
			{/each}
			{#each geo.xt as ti (ti)}
				{#if win.rows[ti]}
					<text
						class="ax"
						x={geo.x(ti)}
						y={H - 6}
						text-anchor={ti === 0 ? 'start' : ti === geo.n - 1 ? 'end' : 'middle'}
						>{md(win.rows[ti][0])}</text
					>
				{/if}
			{/each}
			{#if active != null}
				<line class="cross" x1={geo.x(active)} x2={geo.x(active)} y1={M.t} y2={geo.vy0} />
				<circle class="dot" cx={geo.x(active)} cy={geo.y(win.closes[active])} r="3.5" />
			{/if}
		</svg>
		{#if card}
			<div
				class="readout text-sm"
				role="status"
				style:left="{Math.min(Math.max(0, geo.x(active ?? 0) - 90), Math.max(0, width - 190))}px"
			>
				<b>{card.r[0]}</b>
				<span
					>종가 <b class="num">{fmt(card.r[4])}</b>{unit}
					{#if card.chg != null}<Delta value={card.chg} />{/if}</span
				>
				{#if showMa20 && Number.isFinite(card.ma20)}<span>MA20 {fmt(card.ma20)}</span>{/if}
				{#if showMa60 && Number.isFinite(card.ma60)}<span>MA60 {fmt(card.ma60)}</span>{/if}
				{#if showBb && Number.isFinite(card.up)}<span>볼린저 {fmt(card.lo)}–{fmt(card.up)}</span
					>{/if}
				<span>거래량 {plainNumber(card.r[5], 0)}</span>
			</div>
		{/if}
	</div>
	<!-- 표는 최소 내용 폭 밑으로 줄지 않아 sr-only를 감싸는 칸에 둔다(모바일 가로 넘침 방지) -->
	<div class="sr-only">
		<table>
			<caption>{summary}</caption>
			<thead><tr><th>날짜</th><th>종가</th><th>거래량</th></tr></thead>
			<tbody>
				{#each win.rows as r (r[0])}<tr><td>{r[0]}</td><td>{fmt(r[4])}</td><td>{r[5]}</td></tr
					>{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.pc {
		position: relative;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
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
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin: 0 0 4px;
		color: var(--color-muted);
	}
	.lg {
		display: inline-block;
		width: 14px;
		height: 0;
		margin-right: 4px;
		vertical-align: middle;
		border-top: 2px solid var(--color-text);
	}
	.lg.ma20 {
		border-top: 1.5px solid var(--color-chart-1);
	}
	.lg.ma60 {
		border-top: 1.5px dashed var(--color-chart-7);
	}
	.lg.bb {
		height: 8px;
		border: 1px solid color-mix(in srgb, var(--color-chart-7) 50%, transparent);
		background: color-mix(in srgb, var(--color-chart-7) 8%, transparent);
	}
	.plot {
		position: relative;
	}
	.plot {
		touch-action: pan-y;
		outline: none;
	}
	svg {
		display: block;
	}
	.plot:focus-visible {
		box-shadow: 0 0 0 2px var(--color-focus);
		border-radius: 4px;
	}
	.grid {
		stroke: var(--color-chart-grid);
		stroke-width: 1;
	}
	.ax {
		fill: var(--color-chart-axis);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	.price {
		fill: none;
		stroke: var(--color-text);
		stroke-width: 2;
	}
	.ma20 {
		fill: none;
		stroke: var(--color-chart-1);
		stroke-width: 1.5;
	}
	.ma60 {
		fill: none;
		stroke: var(--color-chart-7);
		stroke-width: 1.5;
		stroke-dasharray: 4 3;
	}
	.bbline {
		fill: none;
		stroke: var(--color-chart-7);
		stroke-opacity: 0.5;
		stroke-width: 1;
	}
	.bbfill {
		fill: var(--color-chart-7);
		fill-opacity: 0.08;
	}
	.vol {
		fill: var(--color-chart-7);
		fill-opacity: 0.45;
	}
	/* t482: 거래량 막대 — 오른 날 빨강·내린 날 파랑·같은 날 회색 */
	.vol.upday {
		fill: var(--color-up);
		fill-opacity: 0.55;
	}
	.vol.downday {
		fill: var(--color-down);
		fill-opacity: 0.55;
	}
	.ref {
		stroke: var(--color-warn-fill);
		stroke-width: 1;
		stroke-dasharray: 3 3;
	}
	.reflabel {
		fill: var(--color-muted);
		font-size: 11px;
	}
	.cross {
		stroke: var(--color-line-strong);
		stroke-width: 1;
	}
	.dot {
		fill: var(--color-text);
	}
	.readout {
		position: absolute;
		top: 4px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 190px;
		padding: 8px 10px;
		border: 1px solid var(--color-line);
		border-radius: 8px;
		background: var(--color-surface);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.08);
		pointer-events: none;
	}
</style>
