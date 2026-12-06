<script lang="ts" module>
	export interface BarMonth {
		label: string;
		title: string;
		income: number;
		out: number;
		saving: number;
		left: number;
		fixed: number;
		variable: number;
		/** 예정(앞으로의 달) — 옅게 그린다 */
		planned: boolean;
		/** 실제 입력이 하나도 없는 지난 달(빈 칸) */
		empty: boolean;
	}
</script>

<script lang="ts">
	/**
	 * t502 수입·지출 월별 막대(지연 청크). 달마다 수입(강조색) · 지출(회색) · 저축(옅은 회색) 3개.
	 * 지난 달은 입력한 값만(없으면 빈 칸), 앞으로의 달은 등록한 예정 금액(옅게 + '예정').
	 */
	import { observeWidth } from '$lib/charts/observeWidth';
	import { niceTicks } from '$lib/dashboard/assetTrend';
	import { wonShort, wonText } from '$lib/household/model';

	let { months, ariaLabel }: { months: readonly BarMonth[]; ariaLabel: string } = $props();

	let width = $state(600);
	let mobile = $derived(width > 0 && width < 480);
	let H = $derived(mobile ? 190 : 220);

	let geo = $derived.by(() => {
		const n = months.length;
		const hi = Math.max(1, ...months.map((m) => Math.max(m.income, m.out, m.saving)));
		const ticks = niceTicks(0, hi, mobile ? 3 : 4);
		const top = ticks[ticks.length - 1];
		const tl = ticks.map((v) => wonShort(v));
		const l = Math.max(36, Math.ceil(Math.max(...tl.map((s) => s.length)) * 7) + 12);
		const m = { l, r: 8, t: 12, b: 26 };
		const iw = Math.max(1, width - m.l - m.r);
		const ih = Math.max(1, H - m.t - m.b);
		const band = iw / Math.max(1, n);
		const bw = Math.max(2, Math.min(12, (band - 6) / 3));
		const y = (v: number) => m.t + ih - (v / (top || 1)) * ih;
		const step = Math.max(1, Math.ceil(n / (mobile ? 6 : 12)));
		return { m, iw, ih, band, bw, y, grid: ticks.map((v, k) => ({ y: y(v), label: tl[k] })), step };
	});

	let active = $state<number | null>(null);
	let pinned = $state(false);
	function idxAt(e: PointerEvent) {
		const rect = (e.currentTarget as Element).getBoundingClientRect();
		const i = Math.floor((e.clientX - rect.left - geo.m.l) / geo.band);
		return Math.min(months.length - 1, Math.max(0, i));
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
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const cur = active ?? months.length - 1;
			active = Math.min(months.length - 1, Math.max(0, cur + (e.key === 'ArrowLeft' ? -1 : 1)));
			pinned = true;
		} else if (e.key === 'Escape') {
			active = null;
			pinned = false;
		}
	}
	const won = (v: number) => `${wonText(v)}원`;
	let cur = $derived(active != null ? months[active] : null);
</script>

<div class="hb" {@attach observeWidth((w) => (width = w || 600))}>
	<div class="legend" aria-hidden="true">
		<span class="lg"><i class="sw inc"></i>수입</span>
		<span class="lg"><i class="sw out"></i>지출(고정+변동)</span>
		<span class="lg"><i class="sw sav"></i>저축·투자</span>
		<span class="lg"><i class="sw pl"></i>옅은 막대 = 예정</span>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="plot"
		style:height="{H}px"
		role="group"
		aria-label="{ariaLabel}. 좌우 화살표로 달별 값 읽기"
		tabindex="0"
		onkeydown={onkey}
	>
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
					<text class="ax" x={geo.m.l - 6} y={g.y + 4} text-anchor="end">{g.label}</text>
				{/each}
				{#each months as mo, i (mo.title)}
					{@const cx = geo.m.l + geo.band * i + geo.band / 2}
					{#if active === i}<rect
							class="hi"
							x={geo.m.l + geo.band * i + 1}
							y={geo.m.t}
							width={Math.max(1, geo.band - 2)}
							height={geo.ih}
							rx="4"
						/>{/if}
					{#each [['inc', mo.income], ['out', mo.out], ['sav', mo.saving]] as const as [k, v], j (k)}
						{#if v > 0}
							<rect
								class="b {k}"
								class:pl={mo.planned}
								x={cx + (j - 1.5) * geo.bw + (j - 1) * 1}
								y={geo.y(v)}
								width={geo.bw}
								height={Math.max(1, geo.m.t + geo.ih - geo.y(v))}
								rx="2"
							/>
						{/if}
					{/each}
					{#if mo.empty}<text class="ax none" x={cx} y={geo.m.t + geo.ih - 4} text-anchor="middle"
							>·</text
						>{/if}
					{#if i % geo.step === 0 || i === months.length - 1}
						<text class="ax" class:pl-t={mo.planned} x={cx} y={H - 6} text-anchor="middle"
							>{mo.label}</text
						>
					{/if}
				{/each}
			</svg>
			{#if cur && active != null}
				{@const left = Math.min(
					Math.max(geo.m.l + geo.band * active + geo.band / 2, 108),
					width - 108
				)}
				<div class="tt mw-pop-in" style:left="{left}px" role="status" aria-live="polite">
					<span class="d"
						>{cur.title}{#if cur.planned}<em class="bd">예정</em>{:else if cur.empty}<em
								class="bd g">입력 없음</em
							>{/if}</span
					>
					<span class="r"><span class="k">수입</span><b class="num acc">{won(cur.income)}</b></span>
					<span class="r"><span class="k">고정지출</span><b class="num">{won(cur.fixed)}</b></span>
					<span class="r"
						><span class="k">변동지출</span><b class="num">{won(cur.variable)}</b></span
					>
					<span class="r"><span class="k">저축·투자</span><b class="num">{won(cur.saving)}</b></span
					>
					<span class="r strong"
						><span class="k">남는 돈</span><b class="num" class:neg={cur.left < 0}
							>{cur.left < 0 ? '\u2212' : ''}{won(Math.abs(cur.left))}</b
						></span
					>
				</div>
			{/if}
		</div>
	</div>
	<div class="sr-only">
		<table>
			<caption>{ariaLabel}</caption>
			<thead
				><tr
					><th scope="col">달</th><th scope="col">수입</th><th scope="col">지출</th><th scope="col"
						>저축</th
					><th scope="col">남는 돈</th></tr
				></thead
			>
			<tbody>
				{#each months as mo (mo.title)}
					<tr
						><th scope="row">{mo.title}{mo.planned ? ' (예정)' : ''}</th><td>{won(mo.income)}</td
						><td>{won(mo.out)}</td><td>{won(mo.saving)}</td><td>{won(mo.left)}</td></tr
					>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.hb {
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
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.sw.inc {
		background: var(--color-accent);
	}
	.sw.out {
		background: var(--color-muted);
	}
	.sw.sav {
		background: var(--color-chart-axis);
		opacity: 0.6;
	}
	.sw.pl {
		background: var(--color-muted);
		opacity: 0.3;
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
	}
	.ax {
		font-family: var(--font-num);
		font-size: 11px;
		fill: var(--color-chart-axis);
	}
	.ax.pl-t {
		opacity: 0.7;
	}
	.ax.none {
		font-size: 14px;
	}
	.hi {
		fill: var(--color-surface-2);
	}
	.b.inc {
		fill: var(--color-accent);
	}
	.b.out {
		fill: var(--color-muted);
	}
	.b.sav {
		fill: var(--color-chart-axis);
		opacity: 0.55;
	}
	.b.pl {
		opacity: 0.32;
	}
	.tt {
		position: absolute;
		top: 0;
		transform: translateX(-50%);
		pointer-events: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 196px;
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
	}
	.bd {
		font-style: normal;
		font-weight: 700;
		color: var(--color-accent);
	}
	.bd.g {
		color: var(--color-subtle);
	}
	.r {
		display: flex;
		justify-content: space-between;
		gap: 14px;
	}
	.k {
		color: var(--color-muted);
	}
	.r b {
		color: var(--color-text);
		font-weight: 600;
	}
	.r b.acc {
		color: var(--color-accent);
		font-weight: 700;
	}
	.r.strong b {
		font-weight: 800;
		font-size: 15px;
	}
	.r b.neg {
		color: var(--color-down);
	}
</style>
