<script lang="ts" module>
	export interface LineSeries {
		name: string;
		values: ReadonlyArray<number | null>;
		/** 'accent' = 강조 1색, 'gray' = 회색, 'soft' = 옅은 회색 */
		tone: 'accent' | 'gray' | 'soft';
		dashed?: boolean;
		area?: boolean;
	}
	export interface ReadRow {
		label: string;
		value: string;
		/** 변화 표시: up=빨강, down=파랑 */
		dir?: 'up' | 'down' | 'flat';
		strong?: boolean;
	}
</script>

<script lang="ts">
	/**
	 * t502 자산·현금흐름 선 그래프(지연 청크). X = 칸(달·해) 순서, 값이 없는 칸(null)은 선을 끊는다(채우지 않음).
	 * 색은 강조 1색 + 회색만. 증감은 읽기 칸에서만 빨강(상승)·파랑(하락). 탭·마우스·좌우 키로 칸별 값 읽기.
	 */
	import { observeWidth } from '$lib/charts/observeWidth';
	import { niceTicks } from '$lib/dashboard/assetTrend';
	import { wonShort } from '$lib/household/model';

	let {
		labels,
		series,
		rows,
		title,
		ariaLabel,
		height = 220,
		badge
	}: {
		labels: readonly string[];
		series: readonly LineSeries[];
		rows: (i: number) => ReadRow[];
		title: (i: number) => string;
		ariaLabel: string;
		height?: number;
		/** 칸 위 작은 표시(예: '예상') — 해당 칸이면 문자열 */
		badge?: (i: number) => string | null;
	} = $props();

	let width = $state(600);
	let mobile = $derived(width > 0 && width < 480);
	let H = $derived(mobile ? Math.min(height, 190) : height);
	const COLOR = {
		accent: 'var(--color-accent)',
		gray: 'var(--color-muted)',
		soft: 'var(--color-chart-axis)'
	};

	let geo = $derived.by(() => {
		const n = labels.length;
		const all = series.flatMap((s) => s.values.filter((v): v is number => v != null));
		if (n < 1 || all.length === 0) return null;
		let lo = Math.min(...all);
		let hi = Math.max(...all);
		if (lo === hi) {
			lo = lo - Math.abs(lo || 1) * 0.1;
			hi = hi + Math.abs(hi || 1) * 0.1;
		}
		const ticks = niceTicks(Math.min(lo, 0 < lo && lo / hi < 0.35 ? 0 : lo), hi, mobile ? 3 : 4);
		const t0 = ticks[0];
		const t1 = ticks[ticks.length - 1];
		const tl = ticks.map((v) => wonShort(v));
		const l = Math.max(40, Math.ceil(Math.max(...tl.map((s) => s.length)) * 7) + 12);
		const m = { l, r: 14, t: 14, b: 26 };
		const iw = Math.max(1, width - m.l - m.r);
		const ih = Math.max(1, H - m.t - m.b);
		const x = (i: number) => (n === 1 ? m.l + iw / 2 : m.l + (i / (n - 1)) * iw);
		const y = (v: number) => m.t + ih - ((v - t0) / (t1 - t0 || 1)) * ih;
		const paths = series.map((s) => {
			let d = '';
			let pen = false;
			const pts: Array<{ x: number; y: number }> = [];
			s.values.forEach((v, i) => {
				if (v == null) {
					pen = false;
					return;
				}
				const px = x(i);
				const py = y(v);
				pts.push({ x: px, y: py });
				d += `${pen ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`;
				pen = true;
			});
			const area =
				s.area && pts.length > 1
					? `${d}L${pts[pts.length - 1].x.toFixed(1)},${m.t + ih}L${pts[0].x.toFixed(1)},${m.t + ih}Z`
					: '';
			return { d, area, pts, s };
		});
		const maxTicks = mobile ? 4 : 7;
		const step = Math.max(1, Math.ceil(n / maxTicks));
		const xt: number[] = [];
		for (let i = 0; i < n; i += step) xt.push(i);
		if (xt[xt.length - 1] !== n - 1) {
			if (n - 1 - xt[xt.length - 1] < Math.ceil(step * 0.6) && xt.length > 1) xt.pop();
			xt.push(n - 1);
		}
		return { m, iw, ih, x, y, paths, grid: ticks.map((v, k) => ({ y: y(v), label: tl[k] })), xt };
	});

	let active = $state<number | null>(null);
	let pinned = $state(false);
	function idxAt(e: PointerEvent): number | null {
		if (!geo || labels.length === 0) return null;
		const rect = (e.currentTarget as Element).getBoundingClientRect();
		const px = e.clientX - rect.left;
		let best = 0;
		for (let i = 1; i < labels.length; i++)
			if (Math.abs(geo.x(i) - px) < Math.abs(geo.x(best) - px)) best = i;
		return best;
	}
	function onmove(e: PointerEvent) {
		if (e.pointerType === 'mouse' && !pinned) active = idxAt(e);
	}
	function onleave(e: PointerEvent) {
		if (e.pointerType === 'mouse' && !pinned) active = null;
	}
	function onup(e: PointerEvent) {
		const i = idxAt(e);
		if (pinned && i === active) {
			pinned = false;
			active = e.pointerType === 'mouse' ? i : null;
		} else {
			pinned = true;
			active = i;
		}
	}
	function onkey(e: KeyboardEvent) {
		if (!labels.length) return;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const cur = active ?? labels.length - 1;
			active = Math.min(labels.length - 1, Math.max(0, cur + (e.key === 'ArrowLeft' ? -1 : 1)));
			pinned = true;
		} else if (e.key === 'Escape') {
			active = null;
			pinned = false;
		}
	}
	$effect(() => {
		if (active != null && active >= labels.length) active = null;
	});
</script>

<div class="hl" {@attach observeWidth((w) => (width = w || 600))}>
	<div class="legend" aria-hidden="true">
		{#each series as s (s.name)}
			<span class="lg"
				><i class="sw" class:dash={s.dashed} style:--c={COLOR[s.tone]}></i>{s.name}</span
			>
		{/each}
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="plot"
		style:height="{H}px"
		role="group"
		aria-label="{ariaLabel}. 좌우 화살표로 값 읽기"
		tabindex={geo ? 0 : -1}
		onkeydown={onkey}
	>
		{#if geo}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="draw mw-panel-in"
				onpointermove={onmove}
				onpointerleave={onleave}
				onpointerup={onup}
			>
				<svg {width} height={H} role="img" aria-label={ariaLabel}>
					{#each geo.grid as g, gi (gi)}
						<line class="grid" x1={geo.m.l} x2={width - geo.m.r} y1={g.y} y2={g.y} />
						<text class="ax" x={geo.m.l - 8} y={g.y + 4} text-anchor="end">{g.label}</text>
					{/each}
					{#each geo.xt as i, k (i)}
						<text
							class="ax"
							x={geo.x(i)}
							y={H - 6}
							text-anchor={labels.length === 1
								? 'middle'
								: k === 0
									? 'start'
									: k === geo.xt.length - 1
										? 'end'
										: 'middle'}>{labels[i]}</text
						>
					{/each}
					{#each geo.paths as p (p.s.name)}
						{#if p.area}<path d={p.area} fill={COLOR[p.s.tone]} opacity="0.07" />{/if}
						<path
							d={p.d}
							fill="none"
							stroke={COLOR[p.s.tone]}
							stroke-width={p.s.tone === 'accent' ? 2.4 : 1.6}
							stroke-dasharray={p.s.dashed ? '5 4' : undefined}
							stroke-linejoin="round"
							stroke-linecap="round"
						/>
						{#if p.pts.length <= 40}
							{#each p.pts as q, qi (qi)}
								<circle
									cx={q.x}
									cy={q.y}
									r={p.pts.length === 1 ? 4 : 2.2}
									fill={COLOR[p.s.tone]}
									opacity={p.s.tone === 'accent' ? 0.9 : 0.6}
								/>
							{/each}
						{/if}
					{/each}
					{#if active != null}
						<line
							class="guide"
							x1={geo.x(active)}
							x2={geo.x(active)}
							y1={geo.m.t}
							y2={geo.m.t + geo.ih}
						/>
						{#each geo.paths as p (p.s.name)}
							{@const v = p.s.values[active]}
							{#if v != null}<circle
									cx={geo.x(active)}
									cy={geo.y(v)}
									r="4.5"
									fill={COLOR[p.s.tone]}
									stroke="var(--color-surface)"
									stroke-width="2"
								/>{/if}
						{/each}
					{/if}
				</svg>
				{#if active != null}
					{@const left = Math.min(Math.max(geo.x(active), 104), width - 104)}
					{@const b = badge?.(active)}
					<div class="tt mw-pop-in" style:left="{left}px" role="status" aria-live="polite">
						<span class="d"
							>{title(active)}{#if b}<em class="bd">{b}</em>{/if}</span
						>
						{#each rows(active) as r (r.label)}
							<span class="r" class:strong={r.strong}
								><span class="k">{r.label}</span><b
									class="num"
									class:mw-up={r.dir === 'up'}
									class:mw-down={r.dir === 'down'}>{r.value}</b
								></span
							>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</div>
	<div class="sr-only">
		<table>
			<caption>{ariaLabel}</caption>
			<thead
				><tr
					><th scope="col">칸</th>{#each series as s (s.name)}<th scope="col">{s.name}</th
						>{/each}</tr
				></thead
			>
			<tbody>
				{#each labels.map((_, k) => k) as i (i)}
					<tr
						><th scope="row">{title(i)}</th>{#each series as s (s.name)}<td
								>{s.values[i] == null ? '—' : wonShort(s.values[i]!)}</td
							>{/each}</tr
					>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.hl {
		width: 100%;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		margin-bottom: 8px;
		font-size: 12px;
		color: var(--color-muted);
	}
	.lg {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.sw {
		width: 16px;
		height: 0;
		border-top: 2.5px solid var(--c);
		border-radius: 2px;
	}
	.sw.dash {
		border-top-style: dashed;
	}
	.plot {
		position: relative;
		touch-action: pan-y;
		border-radius: var(--radius-sm);
	}
	.plot:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}
	.draw {
		position: absolute;
		inset: 0;
	}
	svg {
		display: block;
		overflow: visible;
	}
	.grid {
		stroke: var(--color-chart-grid);
		stroke-width: 1;
	}
	.ax {
		font-family: var(--font-num);
		font-size: 11px;
		fill: var(--color-chart-axis);
		font-variant-numeric: tabular-nums;
	}
	.guide {
		stroke: var(--color-muted);
		stroke-dasharray: 3 3;
		opacity: 0.7;
	}
	.tt {
		position: absolute;
		top: 0;
		transform: translateX(-50%);
		pointer-events: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 188px;
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		border: 1px solid var(--color-line);
		box-shadow: var(--shadow-pop);
		font-size: var(--text-sm);
		white-space: nowrap;
		z-index: 2;
	}
	.d {
		color: var(--color-muted);
		font-size: 12px;
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.bd {
		font-style: normal;
		font-weight: 700;
		color: var(--color-accent);
	}
	.r {
		display: flex;
		justify-content: space-between;
		gap: 14px;
	}
	.r .k {
		color: var(--color-muted);
	}
	.r b {
		color: var(--color-text);
		font-weight: 600;
	}
	.r b.mw-up {
		color: var(--color-up);
	}
	.r b.mw-down {
		color: var(--color-down);
	}
	.r.strong b {
		font-weight: 800;
		font-size: 15px;
	}
</style>
