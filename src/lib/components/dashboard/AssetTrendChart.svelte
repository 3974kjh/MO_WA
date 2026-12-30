<script lang="ts">
	/**
	 * t500 전체 자산 추이(홈, 지연 로드 청크). portfolio_snapshots에 남은 날만 잇는다 — 기록 없는 날은 채우지 않고,
	 * X축은 실제 날짜 간격이라 빈 날은 선이 길게 이어 보인다(점은 기록한 날에만).
	 * 위: 큰 숫자(기간 마지막 평가금액) + 기간 첫 기록 대비 변화(상승 빨강·하락 파랑, ▲▼ 포함).
	 * 기간 1달·3달·6달·1년·전체. 마우스를 올리거나 탭하면 그날 날짜·평가금액·직전 기록 대비 변화.
	 * 선 색은 기간 등락(상승 빨강·하락 파랑·보합 회색), 나머지는 회색 계열. 모션은 mw 토큰(동작 줄이기면 꺼짐).
	 */
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Delta from '$lib/components/ui/Delta.svelte';
	import { observeWidth } from '$lib/charts/observeWidth';
	import { TONE_COLOR, trendTone } from '$lib/charts/layout';
	import { formatWon } from '$lib/format/money';
	import {
		TREND_PERIODS,
		axisWon,
		changeBetween,
		dateWithWeekday,
		dayMs,
		dotDate,
		niceTicks,
		shortDot,
		sliceTrend,
		trendStats,
		type TrendPeriodKey,
		type TrendPoint
	} from '$lib/dashboard/assetTrend';

	let { points }: { points: readonly TrendPoint[] } = $props();

	let period = $state<TrendPeriodKey>('3M');
	const OPTIONS = TREND_PERIODS.map((p) => ({
		value: p.key,
		label: p.key === '1M' ? '1달' : p.key === '3M' ? '3달' : p.key === '6M' ? '6달' : p.label
	}));

	let width = $state(600);
	let mobile = $derived(width > 0 && width < 480);
	let H = $derived(mobile ? 180 : 220);

	let view = $derived(sliceTrend(points, period));
	let stats = $derived(trendStats(view));
	let tone = $derived(trendTone(view.map((p) => p.total)));
	let color = $derived(TONE_COLOR[tone]);
	/** 날짜 짧은 표기 기준 해(마지막 기록의 해와 다르면 '25.10.13'처럼 해를 붙인다) */
	let refYear = $derived(view.length ? view[view.length - 1].as_of.slice(0, 4) : undefined);

	const won = (v: number, plus = false) => {
		const f = formatWon(v, { plus });
		return f.text + f.unit;
	};

	let geo = $derived.by(() => {
		if (view.length < 2) return null;
		const vals = view.map((p) => p.total);
		const ticks = niceTicks(Math.min(...vals), Math.max(...vals), mobile ? 3 : 4);
		const lo = ticks[0];
		const hi = ticks[ticks.length - 1];
		const labels = ticks.map(axisWon);
		const l = Math.max(40, Math.ceil(Math.max(...labels.map((s) => s.length)) * 7) + 12);
		const m = { l, r: 14, t: 12, b: 26 };
		const iw = Math.max(1, width - m.l - m.r);
		const ih = Math.max(1, H - m.t - m.b);
		const t0 = dayMs(view[0].as_of);
		const t1 = dayMs(view[view.length - 1].as_of);
		const span = Math.max(1, t1 - t0);
		const x = (d: string) => m.l + ((dayMs(d) - t0) / span) * iw;
		const y = (v: number) => m.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
		const xs = view.map((p) => x(p.as_of));
		const ys = view.map((p) => y(p.total));
		const line = xs.map((px, i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${ys[i].toFixed(1)}`).join('');
		const areaD = `${line}L${xs[xs.length - 1].toFixed(1)},${m.t + ih}L${xs[0].toFixed(1)},${m.t + ih}Z`;
		// X 눈금: 처음·끝 + 사이 1~2개(날짜 기준 고르게, 가까우면 생략)
		const nMid = mobile ? 1 : 2;
		const year = view[view.length - 1].as_of.slice(0, 4);
		const tickIdx = [0];
		for (let k = 1; k <= nMid; k++) {
			const target = t0 + (span * k) / (nMid + 1);
			let best = 0;
			for (let i = 1; i < view.length; i++)
				if (Math.abs(dayMs(view[i].as_of) - target) < Math.abs(dayMs(view[best].as_of) - target))
					best = i;
			if (!tickIdx.includes(best)) tickIdx.push(best);
		}
		tickIdx.push(view.length - 1);
		const xticks = [...new Set(tickIdx)]
			.filter(
				(i, k, arr) =>
					k === 0 ||
					k === arr.length - 1 ||
					(xs[i] - xs[arr[0]] > 56 && xs[arr[arr.length - 1]] - xs[i] > 56)
			)
			.map((i) => ({ i, x: xs[i], label: shortDot(view[i].as_of, year) }));
		return {
			m,
			iw,
			ih,
			xs,
			ys,
			line,
			areaD,
			grid: ticks.map((v, k) => ({ y: y(v), label: labels[k] })),
			xticks
		};
	});

	// 값 읽기(hover = 마우스, 탭 = 선택 고정)
	let active = $state<number | null>(null);
	let pinned = $state(false);
	$effect(() => {
		void period;
		active = null;
		pinned = false;
	});

	function idxAt(e: PointerEvent): number | null {
		if (!geo) return null;
		const rect = (e.currentTarget as Element).getBoundingClientRect();
		const px = e.clientX - rect.left;
		let best = 0;
		for (let i = 1; i < geo.xs.length; i++)
			if (Math.abs(geo.xs[i] - px) < Math.abs(geo.xs[best] - px)) best = i;
		return best;
	}
	function onmove(e: PointerEvent) {
		if (e.pointerType !== 'mouse' || pinned) return;
		active = idxAt(e);
	}
	function onleave(e: PointerEvent) {
		if (e.pointerType === 'mouse' && !pinned) active = null;
	}
	function onup(e: PointerEvent) {
		const i = idxAt(e);
		if (e.pointerType === 'mouse') {
			pinned = !pinned || i !== active;
			active = i;
			return;
		}
		if (pinned && i === active) {
			pinned = false;
			active = null;
		} else {
			pinned = true;
			active = i;
		}
	}
	function onkey(e: KeyboardEvent) {
		if (view.length < 2) return;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const cur = active ?? view.length - 1;
			active = Math.min(view.length - 1, Math.max(0, cur + (e.key === 'ArrowLeft' ? -1 : 1)));
			pinned = true;
		} else if (e.key === 'Escape') {
			active = null;
			pinned = false;
		}
	}

	let readout = $derived.by(() => {
		if (active == null || !view[active]) return null;
		const p = view[active];
		const prev = active > 0 ? view[active - 1] : null;
		return { p, prev, ch: prev ? changeBetween(prev.total, p.total) : null };
	});
	let summary = $derived(
		stats
			? `전체 자산 추이. ${dotDate(stats.first.as_of)}부터 ${dotDate(stats.last.as_of)}까지 기록 ${view.length}일, ${won(stats.first.total)}에서 ${won(stats.last.total)}. 최고 ${won(stats.hi.total)}, 최저 ${won(stats.lo.total)}`
			: '전체 자산 추이. 기록 없음'
	);
	const dirOf = (v: number) => (Math.round(v) > 0 ? 'up' : Math.round(v) < 0 ? 'down' : 'flat');
</script>

<div class="trend" {@attach observeWidth((w) => (width = w || 600))}>
	<div class="head">
		<div class="metric">
			<span class="lbl"
				>총 평가금액{#if stats}<span class="asof"
						>&nbsp;·&nbsp;{dotDate(stats.last.as_of)} 기준</span
					>{/if}</span
			>
			{#if stats}
				{@const f = formatWon(stats.last.total)}
				<b class="big num" title={f.exact}>{f.text}<small>{f.unit}</small></b>
				{#if stats.change}
					{@const d = dirOf(stats.change.abs)}
					<span class="chg">
						<span
							class="num amt"
							class:mw-up={d === 'up'}
							class:mw-down={d === 'down'}
							class:flat={d === 'flat'}>{won(stats.change.abs, true)}</span
						>
						{#if stats.change.pct != null}<Delta value={stats.change.pct} digits={2} />{/if}
						<span class="since">{shortDot(stats.first.as_of, refYear)} 대비</span>
					</span>
				{:else}
					<span class="chg"><span class="since">기록이 하루치라 변화는 아직 없어요</span></span>
				{/if}
			{/if}
		</div>
		<div class="seg-wrap">
			<SegmentedControl
				options={OPTIONS}
				value={period}
				onchange={(v) => (period = v)}
				ariaLabel="자산 추이 기간"
			/>
		</div>
	</div>

	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="plot"
		style:height="{H}px"
		role="group"
		aria-label="자산 추이 차트. 좌우 화살표로 날짜별 값 읽기"
		tabindex={geo ? 0 : -1}
		onkeydown={onkey}
	>
		{#if geo}
			{#key period}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="draw mw-panel-in"
					onpointermove={onmove}
					onpointerleave={onleave}
					onpointerup={onup}
				>
					<svg {width} height={H} role="img" aria-label={summary}>
						{#each geo.grid as g, gi (gi)}
							<line class="grid" x1={geo.m.l} x2={width - geo.m.r} y1={g.y} y2={g.y} />
							<text class="ax" x={geo.m.l - 8} y={g.y + 4} text-anchor="end">{g.label}</text>
						{/each}
						{#each geo.xticks as t, ti (t.i)}
							<text
								class="ax"
								x={t.x}
								y={H - 6}
								text-anchor={ti === 0 ? 'start' : ti === geo.xticks.length - 1 ? 'end' : 'middle'}
								>{t.label}</text
							>
						{/each}
						<path d={geo.areaD} fill={color} opacity="0.08" />
						<path
							d={geo.line}
							fill="none"
							stroke={color}
							stroke-width="2.25"
							stroke-linejoin="round"
							stroke-linecap="round"
						/>
						{#if view.length <= 62}
							{#each geo.xs as px, i (i)}
								<circle cx={px} cy={geo.ys[i]} r="2" fill={color} opacity="0.55" />
							{/each}
						{/if}
						<circle
							cx={geo.xs[geo.xs.length - 1]}
							cy={geo.ys[geo.ys.length - 1]}
							r="4.5"
							fill={color}
							stroke="var(--color-surface)"
							stroke-width="2"
						/>
						{#if readout && active != null}
							<line
								class="guide"
								x1={geo.xs[active]}
								x2={geo.xs[active]}
								y1={geo.m.t}
								y2={geo.m.t + geo.ih}
							/>
							<circle
								cx={geo.xs[active]}
								cy={geo.ys[active]}
								r="5"
								fill={color}
								stroke="var(--color-surface)"
								stroke-width="2"
							/>
						{/if}
					</svg>
					{#if readout && active != null}
						{@const left = Math.min(Math.max(geo.xs[active], 96), width - 96)}
						<div class="tt mw-pop-in" style:left="{left}px" role="status" aria-live="polite">
							<span class="d">{dateWithWeekday(readout.p.as_of)}</span>
							<b class="num v">{won(readout.p.total)}</b>
							{#if readout.ch && readout.prev}
								{@const d = dirOf(readout.ch.abs)}
								<span class="row">
									<span
										class="num amt"
										class:mw-up={d === 'up'}
										class:mw-down={d === 'down'}
										class:flat={d === 'flat'}
										>{d === 'up' ? '▲' : d === 'down' ? '▼' : '–'} {won(readout.ch.abs, true)}</span
									>
									{#if readout.ch.pct != null}<span
											class="num pc"
											class:mw-up={d === 'up'}
											class:mw-down={d === 'down'}
											class:flat={d === 'flat'}
											>({readout.ch.pct > 0 ? '+' : readout.ch.pct < 0 ? '\u2212' : ''}{Math.abs(
												readout.ch.pct
											).toFixed(2)}%)</span
										>{/if}
								</span>
								<span class="prev">{shortDot(readout.prev.as_of, refYear)} 기록 대비</span>
							{:else}
								<span class="prev">기간 첫 기록</span>
							{/if}
						</div>
					{/if}
				</div>
			{/key}
		{:else}
			<div class="empty mw-panel-in">
				<b>{view.length === 1 ? '기록이 하루치예요' : '이 기간에는 기록이 없어요'}</b>
				<span>기록이 이틀 이상 쌓이면 날짜별 선이 그려져요.</span>
			</div>
		{/if}
	</div>
	{#if stats && view.length > 1}
		<div class="foot">
			<span
				>최고 <b class="num">{won(stats.hi.total)}</b>
				<i>{shortDot(stats.hi.as_of, refYear)}</i></span
			>
			<span
				>최저 <b class="num">{won(stats.lo.total)}</b>
				<i>{shortDot(stats.lo.as_of, refYear)}</i></span
			>
			<span class="cnt">기록한 날 <b class="num">{view.length}</b>일</span>
		</div>
	{/if}
	<div class="sr-only">
		<table>
			<caption>날짜별 총 평가금액</caption>
			<thead><tr><th scope="col">날짜</th><th scope="col">총 평가금액</th></tr></thead>
			<tbody>
				{#each view as p (p.as_of)}<tr
						><th scope="row">{dotDate(p.as_of)}</th><td>{won(p.total)}</td></tr
					>{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.trend {
		width: 100%;
		container-type: inline-size;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px 16px;
		flex-wrap: wrap;
		margin-bottom: 12px;
	}
	.metric {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.lbl {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-weight: 600;
	}
	.asof {
		font-weight: 400;
	}
	.big {
		font-size: 30px;
		line-height: 1.15;
		font-weight: 800;
		letter-spacing: -0.02em;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.big small {
		font-size: 15px;
		font-weight: 600;
		margin-left: 2px;
		color: var(--color-muted);
	}
	.chg {
		display: flex;
		align-items: baseline;
		gap: 8px;
		flex-wrap: wrap;
		font-size: var(--text-sm);
	}
	.amt {
		font-weight: 700;
	}
	.flat {
		color: var(--color-muted);
	}
	.since {
		color: var(--color-muted);
	}
	.plot {
		position: relative;
		touch-action: pan-y;
		border-radius: 8px;
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
		padding: 8px 10px;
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
		stroke: var(--mw-div);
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
		gap: 1px;
		min-width: 168px;
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		border: 1px solid var(--color-line);
		box-shadow: var(--shadow-pop);
		font-size: var(--text-sm);
		white-space: nowrap;
		z-index: 2;
	}
	.tt .d {
		color: var(--color-muted);
		font-size: 12px;
	}
	.tt .v {
		font-size: 16px;
		font-weight: 800;
		color: var(--color-text);
	}
	.tt .row {
		display: flex;
		gap: 6px;
		font-weight: 700;
	}
	.tt .pc {
		font-weight: 600;
	}
	.tt .prev {
		color: var(--color-muted);
		font-size: 12px;
	}
	.empty {
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		text-align: center;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.empty b {
		color: var(--color-text);
		font-size: var(--text-base, 15px);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 18px;
		margin-top: 10px;
		border-top: 1px solid var(--color-line);
		padding-top: 10px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.foot b {
		color: var(--color-text);
		font-weight: 700;
	}
	.foot i {
		font-style: normal;
		font-size: 12px;
	}
	.foot .cnt {
		margin-left: auto;
	}
	@container (max-width: 479.98px) {
		.big {
			font-size: 26px;
		}
		.seg-wrap {
			width: 100%;
		}
		.seg-wrap :global(.seg) {
			display: flex;
			width: 100%;
		}
		.seg-wrap :global(.seg button) {
			flex: 1;
			padding: 0 4px;
		}
		.foot .cnt {
			margin-left: 0;
		}
	}
</style>
