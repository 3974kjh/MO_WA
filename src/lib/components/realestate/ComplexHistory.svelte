<script lang="ts" module>
	import type { HistoryModel } from '$lib/realestate/history';
	/** 같은 단지를 닫았다 다시 열 때 깜빡이지 않게 잠깐(60초) 들고 있는다. 로그인 사용자별 화면이라 탭 안에서만 산다. */
	const CACHE_MS = 60_000;
	const cache: Record<string, { at: number; model: HistoryModel }> = Object.create(null);
</script>

<script lang="ts">
	/**
	 * B3-7 단지별 시세 추이(관심 단지 시트·지도 카드에서 단지를 열 때만 불러온다 — 지연 청크 + 열었을 때 GET).
	 * - 선: 실거래 중앙값(강조색 실선) · 최저 호가(회색 점선). 점은 기록이 적을 때(≤31일) 모두 찍어 3일치여도 자연스럽다.
	 * - '기록 N일 · 쌓이는 중'(<5일), 기록이 31일을 넘으면 1개월·3개월·전체 선택. 끝 변화는 부호·굵기로도 구분(빨강 상승 / 파랑 하락).
	 * - 움직임: 선이 왼쪽에서 그려지고(0.7s) 점·수치가 이어서 나타난다. 동작 줄이기면 모두 즉시.
	 * - 상태: 불러오는 중(같은 높이 뼈대) · 실패(다시 시도) · 기록 없음. 값은 만 원 정수 → formatWon으로만 표시.
	 */
	import { untrack } from 'svelte';
	import { formatWon } from '$lib/format/money';
	import { exactPopover } from '$lib/components/ui/exactValue.svelte';
	import {
		HISTORY_RANGE_MIN_DAYS,
		inRange,
		lastValue,
		recordLabel,
		seriesChange,
		dayNum,
		type HistoryKey,
		type HistoryPoint,
		type HistoryRange,
		axisLabel,
		axisTick,
		signedPct
	} from '$lib/realestate/history';

	let { id }: { id: string } = $props();

	/**
	 * B3 리뷰 L-R1-1: 기간 버튼은 기록이 온 뒤에야 생긴다. 그 전에 열린 정확값 팝오버(?c= 딥링크 첫 포커스)가
	 * 나중에 생긴 버튼을 덮지 않게, 버튼이 생기면 열린 팝오버를 같은 내용으로 다시 띄워 자리를 다시 잡게 한다.
	 */
	function replacePopover(node: HTMLElement) {
		void node;
		queueMicrotask(() => {
			const a = exactPopover.anchor;
			if (a) exactPopover.show(a, exactPopover.label, exactPopover.exact);
		});
	}

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let model = $state<HistoryModel>({ points: [], capped: false });
	let range = $state<HistoryRange>('all');
	let attempt = $state(0);

	$effect(() => {
		const cid = id;
		void attempt;
		const hit = cache[cid];
		if (hit && Date.now() - hit.at < CACHE_MS) {
			untrack(() => {
				model = hit.model;
				status = 'ready';
			});
			return;
		}
		untrack(() => (status = 'loading'));
		const ac = new AbortController();
		fetch(`/realestate/complex/${encodeURIComponent(cid)}/history`, {
			headers: { accept: 'application/json' },
			signal: ac.signal
		})
			.then(async (res) => {
				if (!res.ok) throw new Error(String(res.status));
				const body = (await res.json()) as HistoryModel;
				if (!body || !Array.isArray(body.points)) throw new Error('shape');
				cache[cid] = { at: Date.now(), model: body };
				model = body;
				status = 'ready';
			})
			.catch((e: unknown) => {
				if (ac.signal.aborted) return;
				void e;
				status = 'error';
			});
		return () => ac.abort();
	});

	let all = $derived(model.points);
	let showRange = $derived(all.length >= HISTORY_RANGE_MIN_DAYS);
	let pts = $derived(inRange(all, showRange ? range : 'all'));

	const W = 300;
	const H = 104;
	const X1 = 292;
	const Y0 = 10;
	const Y1 = 84;

	const label = (v: number) => {
		const f = formatWon(v * 1e4);
		return f.text + (f.unit === '만 원' ? '만' : '');
	};
	const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

	/**
	 * Y축 눈금(B3 리뷰 M-1·L-2): 최솟값·최댓값을 라벨 단위로 반올림한 값(axisTick)이 눈금이고, 격자선은 그 값의 위치(y(tick))에,
	 * 라벨은 같은 값의 짧은 표기(axisLabel: 16.2억·5,900만)로 붙인다. 두 값이 같은 표기로 반올림되면 눈금 하나.
	 */
	let ticks = $derived.by(() => {
		const vals = pts.flatMap((p) => [p.med, p.askMin]).filter((v): v is number => v != null);
		if (vals.length === 0) return [] as number[];
		const a = axisTick(Math.min(...vals));
		const b = axisTick(Math.max(...vals));
		return a === b ? [b] : [b, a];
	});
	/**
	 * 왼쪽 여백 X0 = 실제 라벨 폭(그린 뒤 getComputedTextLength로 잰 viewBox 단위) + 간격. 재기 전에는 글자 수로 어림한다.
	 * 라벨이 svg 밖으로 나가 앞자리가 잘리던 문제(M-1)를 막는다.
	 */
	let measured = $state(0);
	let estimate = $derived(Math.max(0, ...ticks.map((t) => axisLabel(t).length * 6)));
	let X0 = $derived(Math.ceil(Math.max(measured || estimate, 12)) + 10);
	let svgEl = $state<SVGSVGElement | null>(null);
	$effect(() => {
		void ticks;
		const el = svgEl;
		if (!el) return;
		let w = 0;
		for (const t of el.querySelectorAll<SVGTextElement>('text.yl')) {
			w = Math.max(w, t.getComputedTextLength());
		}
		if (w > 0 && Math.abs(w - measured) > 0.5) measured = w;
	});

	let geo = $derived.by(() => {
		const vals = pts.flatMap((p) => [p.med, p.askMin]).filter((v): v is number => v != null);
		if (pts.length === 0 || vals.length === 0) return null;
		const lo = Math.min(...vals, ...ticks);
		const hi = Math.max(...vals, ...ticks);
		const flat = lo === hi;
		const pad = flat ? Math.max(1, lo * 0.01) : (hi - lo) * 0.12;
		const dlo = lo - pad;
		const dhi = hi + pad;
		const d0 = dayNum(pts[0]!.d);
		const span = dayNum(pts[pts.length - 1]!.d) - d0;
		const x = (d: string) =>
			span === 0 ? (X0 + X1) / 2 : X0 + ((dayNum(d) - d0) / span) * (X1 - X0);
		const y = (v: number) => Y1 - ((v - dlo) / (dhi - dlo)) * (Y1 - Y0);
		const line = (key: HistoryKey) => {
			const have = pts.filter((p) => p[key] != null);
			return {
				have,
				d: have
					.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)} ${y(p[key]!).toFixed(1)}`)
					.join(' ')
			};
		};
		return { x, y, med: line('med'), ask: line('askMin') };
	});

	let dots = $derived(pts.length <= 31);
	let thin = $derived(all.length < 5);

	const SERIES: { key: HistoryKey; name: string; cls: string }[] = [
		{ key: 'med', name: '실거래 중앙값', cls: 'med' },
		{ key: 'askMin', name: '최저 호가', cls: 'ask' }
	];
	let rows = $derived(
		SERIES.map((s) => ({
			...s,
			last: lastValue(pts, s.key),
			chg: seriesChange(pts, s.key)
		})).filter((r) => r.last != null)
	);

	function changeText(c: NonNullable<ReturnType<typeof seriesChange>>) {
		if (c.delta === 0) return { dir: 'flat', text: `${c.days}일간 변동 없음`, sr: '변동 없음' };
		const f = formatWon(c.delta * 1e4, { plus: true });
		// L-1: 부호는 반올림 전 값으로(아주 작으면 '+<0.1%')
		const pct = c.pct == null ? '' : ` (${signedPct(c.pct)})`;
		return {
			dir: c.delta > 0 ? 'up' : 'down',
			text: `${f.text}${f.unit === '만 원' ? '만' : ''}${pct} · ${c.days}일간`,
			sr: c.delta > 0 ? '상승' : '하락'
		};
	}

	const summary = (ps: HistoryPoint[]) =>
		ps.length === 0
			? '시세 기록 없음'
			: `시세 기록 ${ps.length}일, ${md(ps[0]!.d)}부터 ${md(ps[ps.length - 1]!.d)}까지`;
</script>

<section
	class="hist"
	aria-label="시세 추이"
	data-testid="complex-history"
	aria-busy={status === 'loading'}
>
	<div class="head">
		<h4>시세 추이</h4>
		{#if status === 'ready' && showRange}
			<div class="seg" role="group" aria-label="기간" data-popover-avoid use:replacePopover>
				{#each [['1m', '1개월'], ['3m', '3개월'], ['all', '전체']] as [v, t] (v)}
					<button
						type="button"
						aria-pressed={range === v}
						onclick={() => (range = v as HistoryRange)}>{t}</button
					>
				{/each}
			</div>
		{/if}
	</div>

	{#if status === 'loading'}
		<div class="skel" aria-hidden="true"></div>
		<span class="sr-only" role="status">시세 기록을 불러오는 중</span>
	{:else if status === 'error'}
		<div class="box" role="alert">
			<p>시세 기록을 불러오지 못했어요</p>
			<button type="button" class="retry" onclick={() => attempt++}>다시 시도</button>
		</div>
	{:else if !geo}
		<div class="box" data-testid="history-empty">
			<p>아직 쌓인 시세 기록이 없어요</p>
			<small>하루에 한 번 기록이 쌓이면 여기에 보여요</small>
		</div>
	{:else}
		<svg bind:this={svgEl} viewBox="0 0 {W} {H}" role="img" aria-label={summary(pts)} class="plot">
			{#each ticks as t (t)}
				<line class="grid" x1={X0} x2={X1} y1={geo.y(t)} y2={geo.y(t)} data-tick={t} />
				<text class="yl" x={X0 - 6} y={geo.y(t) + 3} text-anchor="end" data-tick={t}
					>{axisLabel(t)}</text
				>
			{/each}
			<text
				class="xl"
				x={geo.x(pts[0]!.d)}
				y={H - 6}
				text-anchor={pts.length > 1 ? 'start' : 'middle'}>{md(pts[0]!.d)}</text
			>
			{#if pts.length > 1}
				<text class="xl" x={geo.x(pts[pts.length - 1]!.d)} y={H - 6} text-anchor="end"
					>{md(pts[pts.length - 1]!.d)}</text
				>
			{/if}
			{#key range}
				<g class="draw">
					{#if geo.ask.have.length > 1}<path class="ln ask" d={geo.ask.d} />{/if}
					{#if geo.med.have.length > 1}<path class="ln med" d={geo.med.d} />{/if}
					{#if dots || pts.length === 1}
						{#each geo.ask.have as p (p.d)}
							<circle class="dot ask" cx={geo.x(p.d)} cy={geo.y(p.askMin!)} r="2.5"
								><title>{md(p.d)} 최저 호가 {label(p.askMin!)}</title></circle
							>
						{/each}
						{#each geo.med.have as p (p.d)}
							<circle class="dot med" cx={geo.x(p.d)} cy={geo.y(p.med!)} r="3"
								><title>{md(p.d)} 실거래 중앙값 {label(p.med!)}</title></circle
							>
						{/each}
					{/if}
				</g>
			{/key}
		</svg>
		<p class="rec" class:thin data-testid="history-record">
			{recordLabel(all, model.capped)}
		</p>
		<ul class="legend">
			{#each rows as r (r.key)}
				{@const t = r.chg ? changeText(r.chg) : null}
				<li>
					<span class="sw {r.cls}" aria-hidden="true"></span>
					<span class="k">{r.name}</span>
					<span class="v">{label(r.last!)}</span>
					{#if t}
						<span class="c {t.dir}"><span class="sr-only">{t.sr} </span>{t.text}</span>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.hist {
		box-sizing: border-box;
		margin: 0;
		padding: 12px 0 0;
		border-top: 1px solid var(--color-line);
		min-height: 168px;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 28px;
	}
	h4 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.seg {
		display: inline-flex;
		gap: 2px;
		padding: 2px;
		border-radius: var(--radius-xs);
		background: var(--color-surface-2);
	}
	.seg button {
		position: relative;
		min-width: 48px;
		height: 28px;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-xs);
		background: transparent;
		color: var(--color-muted);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.seg button::after {
		content: '';
		position: absolute;
		inset: -8px -2px;
	}
	.seg button[aria-pressed='true'] {
		background: var(--color-surface);
		color: var(--color-text);
		box-shadow: 0 0 0 1px var(--color-line);
	}
	.seg button:focus-visible,
	.retry:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 1px;
	}
	.skel {
		height: 116px;
		margin-top: 8px;
		border-radius: var(--radius-sm, 8px);
		background: var(--color-surface-2);
		animation: hist-pulse 1.2s ease-in-out infinite;
	}
	@keyframes hist-pulse {
		50% {
			opacity: 0.55;
		}
	}
	.box {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 116px;
		margin-top: 8px;
		border-radius: var(--radius-sm, 8px);
		background: var(--color-surface-2);
		text-align: center;
	}
	.box p {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.box small {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.retry {
		min-height: 40px;
		min-width: 72px;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-xs);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.plot {
		display: block;
		width: 100%;
		max-width: 380px;
		height: auto;
		margin-top: 6px;
		overflow: visible;
	}
	.grid {
		stroke: var(--color-line);
		stroke-width: 1;
	}
	.yl,
	.xl {
		fill: var(--color-subtle);
		font-size: 9px;
		font-variant-numeric: tabular-nums;
	}
	.ln {
		fill: none;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.ln.med {
		stroke: var(--color-accent);
		stroke-width: 2;
	}
	.ln.ask {
		stroke: var(--color-subtle);
		stroke-width: 1.5;
		stroke-dasharray: 4 3;
	}
	.dot.med {
		fill: var(--color-accent);
		stroke: var(--color-surface);
		stroke-width: 1.5;
	}
	.dot.ask {
		fill: var(--color-surface);
		stroke: var(--color-subtle);
		stroke-width: 1.5;
	}
	.draw {
		animation: hist-draw 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
	}
	@keyframes hist-draw {
		from {
			clip-path: inset(-6px 100% -6px -6px);
		}
		to {
			clip-path: inset(-6px -6px -6px -6px);
		}
	}
	.rec {
		margin: 2px 0 0;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		animation: hist-fade 0.4s 0.5s ease-out both;
	}
	.rec.thin {
		color: var(--color-muted);
		font-weight: 600;
	}
	.legend {
		list-style: none;
		margin: 8px 0 0;
		padding: 0;
		display: grid;
		gap: 6px;
		font-size: var(--text-sm);
		animation: hist-fade 0.4s 0.5s ease-out both;
	}
	@keyframes hist-fade {
		from {
			opacity: 0;
		}
	}
	.legend li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
	}
	.sw {
		align-self: center;
		width: 16px;
		height: 0;
		border-top: 2px solid var(--color-accent);
	}
	.sw.ask {
		border-top: 2px dashed var(--color-subtle);
	}
	.k {
		color: var(--color-subtle);
	}
	.v {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.c {
		font-variant-numeric: tabular-nums;
		font-weight: 700;
		margin-left: auto;
	}
	.c.up {
		color: var(--color-up);
	}
	.c.down {
		color: var(--color-down);
	}
	.c.flat {
		color: var(--color-flat);
		font-weight: 500;
	}
	@media (prefers-reduced-motion: reduce) {
		.draw,
		.rec,
		.legend,
		.skel {
			animation: none;
		}
	}
</style>
