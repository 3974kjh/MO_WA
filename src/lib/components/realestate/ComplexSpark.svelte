<script lang="ts">
	/**
	 * B10 지도 카드의 작은 시세 선(스파크라인). 큰 차트(ComplexHistory)는 관심 단지 시트용이고, 이건 카드 한 칸(고정 높이)에 들어가는 요약이다.
	 * - 자료: 단지 시세 기록(실거래 중앙값)을 열었을 때 한 번 조회 — 새 외부 호출 없음(historyClient가 큰 차트와 같은 조회·60초 보관을 나눠 쓴다).
	 * - 모양: 회색 바탕선 + 강조색 한 줄(최근 3개월까지). 끝 변화만 부호·굵기와 색(빨강 상승 / 파랑 하락 / 회색 보합)으로 알려 준다.
	 * - 칸 높이는 처음부터 끝까지 같다(SLOT_H): 불러오는 중·없음·실패에도 같은 높이라 카드 위치 계산이 흔들리지 않는다.
	 * - 상태: 불러오는 중(뼈대) · 기록 없음/쌓이는 중(차분한 한 줄) · 실패(다시 시도).
	 */
	import { untrack } from 'svelte';
	import { formatWon } from '$lib/format/money';
	import { cachedHistory, fetchHistory } from '$lib/realestate/historyClient';
	import {
		dayNum,
		inRange,
		lastValue,
		seriesChange,
		signedPct,
		type HistoryModel
	} from '$lib/realestate/history';

	/** compact(B10 L-2): 낮은 도킹 시트용 — 선·날짜 줄을 접고 "시세 추이 · 변화" 한 줄만(칸 높이 28px). 자료·조회는 그대로. */
	let {
		id,
		compact = false,
		jeonse = false
	}: {
		id: string;
		compact?: boolean;
		/** re-deal-type P1: 전세 보기면 '실거래 중앙값'을 '전세가'로 */
		jeonse?: boolean;
	} = $props();
	let medName = $derived(jeonse ? '전세가' : '실거래 중앙값');

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let model = $state<HistoryModel>({ points: [], capped: false });
	let attempt = $state(0);

	$effect(() => {
		const cid = id;
		void attempt;
		const hit = cachedHistory(cid);
		if (hit) {
			untrack(() => {
				model = hit;
				status = 'ready';
			});
			return;
		}
		untrack(() => (status = 'loading'));
		const ac = new AbortController();
		fetchHistory(cid, ac.signal)
			.then((body) => {
				model = body;
				status = 'ready';
			})
			.catch(() => {
				if (ac.signal.aborted) return;
				status = 'error';
			});
		return () => ac.abort();
	});

	const W = 240;
	const H = 36;
	const PAD = 3;

	// 선은 최근 3개월까지만(그 안에 값이 있는 날만). 값이 둘 미만이면 선을 그리지 않는다.
	const pts = $derived(inRange(model.points, '3m').filter((p) => p.med != null));
	const geo = $derived.by(() => {
		if (pts.length < 2) return null;
		const vals = pts.map((p) => p.med!);
		const lo = Math.min(...vals);
		const hi = Math.max(...vals);
		const d0 = dayNum(pts[0]!.d);
		const span = Math.max(1, dayNum(pts[pts.length - 1]!.d) - d0);
		const x = (d: string) => PAD + ((dayNum(d) - d0) / span) * (W - PAD * 2);
		// 값이 모두 같으면 가운데 가로선
		const y = (v: number) => (hi === lo ? H / 2 : H - PAD - ((v - lo) / (hi - lo)) * (H - PAD * 2));
		const d = pts
			.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)} ${y(p.med!).toFixed(1)}`)
			.join(' ');
		const last = pts[pts.length - 1]!;
		return { d, ex: x(last.d), ey: y(last.med!) };
	});

	const chg = $derived(seriesChange(pts, 'med'));
	const last = $derived(lastValue(pts, 'med'));
	const dir = $derived(!chg || chg.delta === 0 ? 'flat' : chg.delta > 0 ? 'up' : 'down');
	const dirWord = { up: '상승', down: '하락', flat: '변동 없음' } as const;

	const won = (v: number) => {
		const f = formatWon(v * 1e4);
		return f.text + (f.unit === '만 원' ? '만' : '');
	};
	const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
	const chgText = $derived.by(() => {
		if (!chg) return '';
		if (chg.delta === 0) return '변동 없음';
		const f = formatWon(chg.delta * 1e4, { plus: true });
		const pct = chg.pct == null ? '' : ` (${signedPct(chg.pct)})`;
		return `${f.text}${f.unit === '만 원' ? '만' : ''}${pct}`;
	});
	const summary = $derived(
		geo && chg
			? `${medName} ${md(chg.fromDay)} ${won(chg.from)}에서 ${md(chg.toDay)} ${won(chg.to)}까지, ${dirWord[dir]}`
			: ''
	);
</script>

<section
	class="sp"
	class:compact
	aria-label="시세 추이"
	data-testid="complex-spark"
	aria-busy={status === 'loading'}
>
	{#if status === 'loading'}
		<div class="skel" aria-hidden="true"></div>
		<span class="sr-only" role="status">시세 기록을 불러오는 중</span>
	{:else if status === 'error'}
		<p class="note" role="alert">
			시세 기록을 불러오지 못했어요
			<button type="button" class="retry" onclick={() => attempt++}>다시 시도</button>
		</p>
	{:else if !geo}
		<p class="note" data-testid="spark-empty">
			{model.points.length === 0
				? '아직 쌓인 시세 기록이 없어요'
				: compact
					? '시세 기록이 쌓이는 중이에요'
					: '시세 기록이 쌓이는 중이에요 · 이틀 이상 모이면 선으로 보여요'}
		</p>
	{:else}
		<div class="row">
			<span class="k">시세 추이 · {medName}</span>
			<span class="c {dir}" data-testid="spark-change"
				>{#if dir !== 'flat'}<span class="sr-only">{dirWord[dir]} </span>{/if}{chgText}</span
			>
		</div>
		{#if compact}
			<span class="sr-only">{summary}</span>
		{:else}
			<svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" role="img" aria-label={summary}>
				<line class="base" x1={PAD} x2={W - PAD} y1={H - 1} y2={H - 1} />
				<path class="ln" d={geo.d} vector-effect="non-scaling-stroke" />
			</svg>
			<p class="rng">
				<span>{md(pts[0]!.d)}</span><span
					>{last != null ? won(last) : ''} · {md(pts[pts.length - 1]!.d)}</span
				>
			</p>
		{/if}
	{/if}
</section>

<style>
	/* 고정 높이: 어떤 상태에서도 같다(카드 높이 계산이 흔들리지 않게). 위 간격 10px은 ComplexInfo의 .skw가 준다(자리와 같게, B14 리뷰 L-2) */
	.sp {
		box-sizing: border-box;
		height: 88px;
		margin: 0;
		padding: 8px 0 0;
		border-top: 1px solid var(--color-line);
		overflow: hidden;
	}
	/* 접힌 한 줄(B10 L-2): 칸 28px = 위 테두리 1 + 위 7px + 한 줄 20px(B13 리뷰 Nit-8: 테두리 1px만큼 넘치던 것).
	   위 간격 10px(.skw)은 그대로라 블록 38px(SPARK_COMPACT_BLOCK) */
	.sp.compact {
		height: 28px;
		padding-top: 7px;
	}
	.sp.compact .note {
		height: 20px;
		flex-wrap: nowrap;
		white-space: nowrap;
		overflow: hidden;
	}
	.sp.compact .skel {
		height: 20px;
	}
	.sp.compact .retry {
		min-height: 20px;
		padding: 0 6px;
		line-height: 1;
	}
	.row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		font-size: var(--text-xs);
		line-height: 1.25rem;
	}
	.k {
		color: var(--color-subtle);
	}
	.c {
		font-variant-numeric: tabular-nums;
		font-weight: 700;
		white-space: nowrap;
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
	svg {
		display: block;
		width: 100%;
		height: 36px;
		margin-top: 2px;
		overflow: visible;
	}
	.base {
		stroke: var(--color-line);
		stroke-width: 1;
		vector-effect: non-scaling-stroke;
	}
	.ln {
		fill: none;
		stroke: var(--color-accent);
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.rng {
		display: flex;
		justify-content: space-between;
		margin: 2px 0 0;
		font-size: var(--text-xs);
		line-height: 1rem;
		color: var(--color-subtle);
		font-variant-numeric: tabular-nums;
	}
	.note {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		font-size: var(--text-sm);
		line-height: 1.25rem;
		color: var(--color-muted);
	}
	.retry {
		min-height: 28px;
		padding: 0 8px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-xs);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.skel {
		height: 60px;
		border-radius: var(--radius-xs);
		background: var(--color-surface-2);
	}
</style>
