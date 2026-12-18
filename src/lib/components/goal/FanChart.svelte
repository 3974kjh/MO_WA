<script lang="ts">
	/**
	 * 경로 부채꼴. 중간 경로 선, 상위·하위 10% 범위, 낸 돈(점선), 목표(점선).
	 * model.basis: assumed = 사용자 가정(제목에 '가정'), history = 과거 데이터 블록 부트스트랩(G8). d3 없이 SVG만 써서 /goal 번들을 가볍게 둔다.
	 * 접근성: svg role=img + 요약 문장, 값은 숨김 표.
	 */
	import { observeWidth } from '$lib/charts/observeWidth';
	import { textWidth } from '$lib/charts/layout';
	import { krwText, type FanModel } from '$lib/goal/view';

	let { model, ariaLabel }: { model: FanModel; ariaLabel?: string } = $props();
	const hist = $derived(model.basis === 'history');
	const label = $derived(
		ariaLabel ?? (hist ? '과거 데이터 기준 경로 차트' : '가정 기준 경로 차트')
	);

	let width = $state(0);
	const mobile = $derived(width > 0 && width < 480);
	const H = $derived(mobile ? 200 : 260);
	const PAD_T = 14;
	const PAD_R = 12;
	const PAD_B = 26;

	function compact(v: number): string {
		if (v <= 0) return '0';
		if (v >= 1e8) return String(Math.round((v / 1e8) * 10) / 10) + '억';
		if (v >= 1e4) return Math.round(v / 1e4).toLocaleString('ko-KR') + '만';
		return String(Math.round(v));
	}
	function niceStep(max: number, n: number): number {
		const raw = max / n;
		const p = 10 ** Math.floor(Math.log10(raw));
		const f = raw / p;
		return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
	}

	const yMax = $derived(
		Math.max(model.target, ...model.points.map((p) => p.p90), ...model.principal) * 1.04
	);
	const step = $derived(niceStep(yMax, 4));
	const ticks = $derived(
		Array.from({ length: Math.floor(yMax / step) + 1 }, (_, i) => i * step).filter((t) => t <= yMax)
	);
	const padL = $derived(Math.max(...ticks.map((t) => textWidth(compact(t), 11))) + 10);
	const iw = $derived(Math.max(width - padL - PAD_R, 10));
	const ih = $derived(H - PAD_T - PAD_B);
	const x = (m: number) => padL + (m / model.months) * iw;
	const y = (v: number) => PAD_T + ih - (Math.min(v, yMax) / yMax) * ih;

	const line = (vals: number[]) =>
		vals
			.map(
				(v, i) =>
					(i === 0 ? 'M' : 'L') + x(model.points[i].month).toFixed(1) + ' ' + y(v).toFixed(1)
			)
			.join(' ');
	const bandPath = $derived(
		model.points
			.map((p, i) => (i === 0 ? 'M' : 'L') + x(p.month).toFixed(1) + ' ' + y(p.p90).toFixed(1))
			.join(' ') +
			' ' +
			[...model.points]
				.reverse()
				.map((p) => 'L' + x(p.month).toFixed(1) + ' ' + y(p.p10).toFixed(1))
				.join(' ') +
			' Z'
	);
	const medianPath = $derived(line(model.points.map((p) => p.p50)));
	const principalPath = $derived(line(model.principal));

	function monthLabel(m: number): string {
		if (m === 0) return '오늘';
		if (m === model.months) return '목표일';
		return m < 12 ? m + '개월' : Math.round((m / 12) * 10) / 10 + '년';
	}
	const xTicks = $derived(
		[...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(model.months * f)))].filter(
			(m) => !mobile || m === 0 || m === model.months || m === Math.round(model.months / 2)
		)
	);
	const last = $derived(model.points[model.points.length - 1]);
	const summary = $derived(
		label +
			'. 목표일 ' +
			(hist ? '과거 데이터 기준' : '가정 기준') +
			' 중간 ' +
			krwText(last.p50) +
			', 하위 10% ' +
			krwText(last.p10) +
			', 상위 10% ' +
			krwText(last.p90) +
			', 목표 ' +
			krwText(model.target)
	);
</script>

<div class="fan" data-testid="goal-fan" {@attach observeWidth((w) => (width = w))}>
	<p class="tag">
		{hist
			? '과거 데이터 기준 · 과거 수익률 12개월 묶음을 무작위로 이어 붙인 10,000개 경로예요'
			: '가정 기준 · 과거 데이터로 계산한 값이 아니에요'}
	</p>
	{#if width > 0}
		<svg {width} height={H} viewBox="0 0 {width} {H}" role="img" aria-label={summary}>
			{#each ticks as t (t)}
				<line class="grid" x1={padL} x2={width - PAD_R} y1={y(t)} y2={y(t)} />
				<text class="axis" x={padL - 6} y={y(t) + 4} text-anchor="end">{compact(t)}</text>
			{/each}
			{#each xTicks as m (m)}
				<text
					class="axis"
					x={x(m)}
					y={H - 8}
					text-anchor={m === 0 ? 'start' : m === model.months ? 'end' : 'middle'}
					>{monthLabel(m)}</text
				>
			{/each}
			<path class="band" d={bandPath} />
			<path class="principal" d={principalPath} />
			<line class="target" x1={padL} x2={width - PAD_R} y1={y(model.target)} y2={y(model.target)} />
			<text class="target-label" x={width - PAD_R} y={y(model.target) - 5} text-anchor="end"
				>목표 {compact(model.target)}</text
			>
			<path class="median" d={medianPath} />
		</svg>
	{:else}
		<div class="ph" style:height="{H}px"></div>
	{/if}
	<ul class="legend" aria-hidden="true">
		<li><i class="sw median"></i>중간 경로</li>
		<li><i class="sw band"></i>하위 10%~상위 10%</li>
		<li><i class="sw principal"></i>낸 돈</li>
		<li><i class="sw target"></i>목표</li>
	</ul>
	<div class="sr-only">
		<table>
			<caption>{ariaLabel} 값</caption>
			<thead><tr><th>시점</th><th>하위 10%</th><th>중간</th><th>상위 10%</th></tr></thead>
			<tbody>
				{#each model.points as p (p.month)}
					<tr
						><td>{monthLabel(p.month)}</td><td>{krwText(p.p10)}</td><td>{krwText(p.p50)}</td><td
							>{krwText(p.p90)}</td
						></tr
					>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.fan {
		min-width: 0;
	}
	.tag {
		margin-bottom: 6px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	svg {
		display: block;
		max-width: 100%;
		overflow: visible;
	}
	.grid {
		stroke: var(--color-chart-grid);
		stroke-width: 1;
	}
	.axis {
		fill: var(--color-chart-axis);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	path.band {
		fill: var(--color-accent);
		fill-opacity: 0.18;
		stroke: none;
	}
	path.median {
		fill: none;
		stroke: var(--color-accent);
		stroke-width: 2.4;
		stroke-linejoin: round;
	}
	path.principal {
		fill: none;
		stroke: var(--color-muted);
		stroke-width: 1.5;
		stroke-dasharray: 5 4;
	}
	line.target {
		stroke: var(--color-text);
		stroke-width: 1.2;
		stroke-dasharray: 2 4;
	}
	.target-label {
		fill: var(--color-text);
		font-size: 11px;
		font-weight: 600;
	}
	.ph {
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.legend li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.sw {
		display: inline-block;
		width: 16px;
		height: 0;
		border-top: 2.4px solid var(--color-accent);
	}
	.sw.band {
		height: 10px;
		border: 0;
		background: var(--color-accent);
		opacity: 0.35;
		border-radius: 2px;
	}
	.sw.principal {
		border-top: 1.5px dashed var(--color-muted);
	}
	.sw.target {
		border-top: 1.2px dotted var(--color-text);
	}
</style>
