<script lang="ts">
	/**
	 * B5 내 수익률 대 코스피(지연 청크). 홈 '전체 자산 추이'의 '코스피와 비교'와 포트폴리오 성과 카드가 같이 쓴다.
	 * 계산은 서버(computeBenchmark)가 하고 여기서는 그리기만 한다. 열릴 때 /portfolio/performance?part=bench 한 번 읽는다.
	 * 첫 비교일 = 0%, 두 선은 누적 수익률. 상승 빨강·하락 파랑은 숫자에만 쓰고, 선은 내 자산 = 강조색, 코스피 = 회색 점선.
	 * 비교일이 10일 미만이면 선 없이 '기록 n일 · 10일부터 비교'.
	 */
	import { onMount } from 'svelte';
	import Delta from '$lib/components/ui/Delta.svelte';
	import PerfFail from './PerfFail.svelte';
	import { observeWidth } from '$lib/charts/observeWidth';
	import { dayMs, niceTicks, shortDot, dotDate } from '$lib/dashboard/assetTrend';
	import { benchWaitingText, type BenchResult } from '$lib/dashboard/benchmark';
	import { fetchPerformance } from '$lib/portfolio/performanceClient';

	let {
		fetchFn = undefined
	}: {
		/** 테스트용(기본 fetch) */
		fetchFn?: typeof fetch;
	} = $props();

	type Phase = { s: 'loading' } | { s: 'error' } | { s: 'done'; bench: BenchResult };
	let phase = $state<Phase>({ s: 'loading' });
	let seq = 0;
	async function load() {
		const mine = ++seq;
		phase = { s: 'loading' };
		const r = await fetchPerformance('bench', fetchFn ?? fetch);
		if (mine !== seq) return;
		phase = r ? { s: 'done', bench: r.bench } : { s: 'error' };
	}
	onMount(() => {
		void load();
		return () => void seq++;
	});

	let width = $state(600);
	let mobile = $derived(width > 0 && width < 480);
	let H = $derived(mobile ? 180 : 220);
	const pct = (v: number) => `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${Math.abs(v).toFixed(2)}%`;
	const dirOf = (v: number) =>
		Math.round(v * 100) > 0 ? 'up' : Math.round(v * 100) < 0 ? 'down' : 'flat';

	let ready = $derived(phase.s === 'done' && phase.bench.state === 'ready' ? phase.bench : null);
	let geo = $derived.by(() => {
		if (!ready) return null;
		const pts = ready.points;
		const vals = pts.flatMap((p) => [p.mine, p.kospi, 0]);
		const ticks = niceTicks(Math.min(...vals), Math.max(...vals), mobile ? 3 : 4);
		const lo = ticks[0];
		const hi = ticks[ticks.length - 1];
		const m = { l: 44, r: 14, t: 12, b: 26 };
		const iw = Math.max(1, width - m.l - m.r);
		const ih = Math.max(1, H - m.t - m.b);
		const t0 = dayMs(pts[0].as_of);
		const span = Math.max(1, dayMs(pts[pts.length - 1].as_of) - t0);
		const x = (d: string) => m.l + ((dayMs(d) - t0) / span) * iw;
		const y = (v: number) => m.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
		const xs = pts.map((p) => x(p.as_of));
		const path = (pick: (p: (typeof pts)[number]) => number) =>
			pts.map((p, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)},${y(pick(p)).toFixed(1)}`).join('');
		const year = pts[pts.length - 1].as_of.slice(0, 4);
		return {
			m,
			xs,
			ys: { mine: pts.map((p) => y(p.mine)), kospi: pts.map((p) => y(p.kospi)) },
			mine: path((p) => p.mine),
			kospi: path((p) => p.kospi),
			zero: y(0),
			grid: ticks.map((v) => ({
				y: y(v),
				label: `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${Math.abs(v)}%`
			})),
			xl: [
				{ x: xs[0], label: shortDot(pts[0].as_of, year), anchor: 'start' as const },
				{
					x: xs[xs.length - 1],
					label: shortDot(pts[pts.length - 1].as_of, year),
					anchor: 'end' as const
				}
			]
		};
	});

	let active = $state<number | null>(null);
	function idxAt(e: PointerEvent): number | null {
		if (!geo) return null;
		const rect = (e.currentTarget as Element).getBoundingClientRect();
		const px = e.clientX - rect.left;
		let best = 0;
		for (let i = 1; i < geo.xs.length; i++)
			if (Math.abs(geo.xs[i] - px) < Math.abs(geo.xs[best] - px)) best = i;
		return best;
	}
	function onkey(e: KeyboardEvent) {
		if (!ready) return;
		const n = ready.points.length;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			active = Math.min(n - 1, Math.max(0, (active ?? n - 1) + (e.key === 'ArrowLeft' ? -1 : 1)));
		} else if (e.key === 'Escape') active = null;
	}
	let readout = $derived(ready && active != null ? (ready.points[active] ?? null) : null);
	let summary = $derived(
		ready
			? `내 수익률과 코스피 비교. ${dotDate(ready.from)}부터 ${dotDate(ready.to)}까지 내 ${pct(ready.mine)}, 코스피 ${pct(ready.kospi)}, 차이 ${ready.diff.toFixed(2)}%p`
			: '내 수익률과 코스피 비교'
	);
</script>

<div class="bench" {@attach observeWidth((w) => (width = w || 600))}>
	{#if phase.s === 'loading'}
		<div class="wait" aria-busy="true" style:height="{H + 56}px"></div>
	{:else if phase.s === 'error'}
		<div class="wait" style:height="{H + 56}px">
			<PerfFail message="코스피 비교를 불러오지 못했어요." onretry={load} />
		</div>
	{:else if phase.bench.state !== 'ready'}
		<div class="empty mw-panel-in" data-testid="bench-waiting" style:min-height="{H}px">
			{#if phase.bench.state === 'waiting'}
				<b>{benchWaitingText(phase.bench.days, phase.bench.need)}</b>
				<span
					>보유 종목이 그대로인 날끼리 내 자산과 코스피를 같은 출발점(0%)에서 견줘요. 사고판 날의
					평가금액 변화는 수익으로 세지 않아요.</span
				>
			{:else}
				<b>기록 {phase.bench.days}일 · 비교할 구간이 아직 없어요</b>
				<span>보유 종목이 바뀌지 않은 이틀이 이어지면 비교를 시작해요.</span>
			{/if}
		</div>
	{:else if ready && geo}
		<div class="head mw-panel-in">
			<div class="m">
				<span class="lbl">내 수익률</span>
				<Delta value={ready.mine} digits={2} />
			</div>
			<div class="m">
				<span class="lbl">코스피</span>
				<Delta value={ready.kospi} digits={2} />
			</div>
			<div class="m">
				<span class="lbl">차이</span>
				<Delta value={ready.diff} digits={2} suffix="%p" />
			</div>
			<span class="since">{dotDate(ready.from)} 이후 · 기록 {ready.days}일</span>
		</div>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			class="plot"
			role="group"
			aria-label="내 수익률과 코스피 비교 차트. 좌우 화살표로 날짜별 값 읽기"
			tabindex="0"
			style:height="{H}px"
			onkeydown={onkey}
		>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="draw mw-panel-in"
				onpointermove={(e) => e.pointerType === 'mouse' && (active = idxAt(e))}
				onpointerleave={(e) => e.pointerType === 'mouse' && (active = null)}
				onpointerup={(e) => e.pointerType !== 'mouse' && (active = idxAt(e))}
			>
				<svg {width} height={H} role="img" aria-label={summary}>
					{#each geo.grid as g, gi (gi)}
						<line class="grid" x1={geo.m.l} x2={width - geo.m.r} y1={g.y} y2={g.y} />
						<text class="ax" x={geo.m.l - 8} y={g.y + 4} text-anchor="end">{g.label}</text>
					{/each}
					{#each geo.xl as t (t.anchor)}
						<text class="ax" x={t.x} y={H - 6} text-anchor={t.anchor}>{t.label}</text>
					{/each}
					<line class="zero" x1={geo.m.l} x2={width - geo.m.r} y1={geo.zero} y2={geo.zero} />
					<path class="k" d={geo.kospi} fill="none" />
					<path class="me" d={geo.mine} fill="none" />
					{#if active != null}
						<line
							class="guide"
							x1={geo.xs[active]}
							x2={geo.xs[active]}
							y1={geo.m.t}
							y2={H - geo.m.b}
						/>
						<circle class="dk" cx={geo.xs[active]} cy={geo.ys.kospi[active]} r="4" />
						<circle class="dm" cx={geo.xs[active]} cy={geo.ys.mine[active]} r="4.5" />
					{/if}
				</svg>
			</div>
		</div>
		<div class="legend">
			<span><i class="sw me"></i>내 자산</span>
			<span><i class="sw k"></i>코스피</span>
			<span class="rd" role="status" aria-live="polite">
				{#if readout}
					{dotDate(readout.as_of)} · 내
					<b class="num mw-{dirOf(readout.mine)}">{pct(readout.mine)}</b>
					· 코스피
					<b class="num mw-{dirOf(readout.kospi)}">{pct(readout.kospi)}</b>
				{:else}
					그래프를 눌러 날짜별 값을 봐요
				{/if}
			</span>
		</div>
		<div class="sr-only">
			<table>
				<caption>내 수익률과 코스피 누적 수익률(첫 비교일 0%)</caption>
				<thead><tr><th>날짜</th><th>내 수익률</th><th>코스피</th></tr></thead>
				<tbody>
					{#each ready.points as p (p.as_of)}
						<tr><td>{p.as_of}</td><td>{pct(p.mine)}</td><td>{pct(p.kospi)}</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="note">
			{#if ready.skipped.length}보유 종목이 바뀌었거나 기록이 일주일 넘게 끊긴 구간 {ready.skipped
					.length}곳은 두 선 모두 건너뛰었어요.{/if}
			구간 수익률을 이어 붙인 근사값이에요. 달러 자산의 환율 변동은 원화 총평가에 포함돼요.
		</p>
	{/if}
</div>

<style>
	.bench {
		display: block;
		min-width: 0;
	}
	.wait {
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		padding: 16px;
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
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px 22px;
		margin-bottom: 8px;
	}
	.m {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 20px;
		font-weight: 800;
	}
	.lbl {
		font-size: 12px;
		font-weight: 600;
		color: var(--color-muted);
	}
	.since {
		margin-left: auto;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.plot {
		position: relative;
		outline-offset: 2px;
	}
	.draw {
		position: relative;
		touch-action: pan-y;
	}
	.grid {
		stroke: var(--color-line);
		stroke-width: 1;
	}
	.zero {
		stroke: var(--color-line-strong);
		stroke-width: 1;
	}
	.ax {
		fill: var(--color-muted);
		font-size: 11px;
	}
	path.me {
		stroke: var(--color-accent);
		stroke-width: 2.25;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	path.k {
		stroke: var(--color-muted);
		stroke-width: 1.75;
		stroke-dasharray: 5 4;
	}
	.guide {
		stroke: var(--color-line-strong);
		stroke-width: 1;
	}
	.dm {
		fill: var(--color-accent);
		stroke: var(--color-surface);
		stroke-width: 2;
	}
	.dk {
		fill: var(--color-muted);
		stroke: var(--color-surface);
		stroke-width: 2;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 16px;
		margin-top: 8px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sw {
		display: inline-block;
		width: 18px;
		height: 0;
		margin-right: 6px;
		vertical-align: middle;
		border-top: 2.25px solid var(--color-accent);
	}
	.sw.k {
		border-top: 2px dashed var(--color-muted);
	}
	.rd {
		margin-left: auto;
	}
	.rd b {
		font-weight: 700;
	}
	.note {
		margin: 8px 0 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--color-muted);
	}
	@container (max-width: 479.98px) {
		.rd {
			margin-left: 0;
			width: 100%;
		}
		.since {
			margin-left: 0;
			width: 100%;
		}
	}
</style>
