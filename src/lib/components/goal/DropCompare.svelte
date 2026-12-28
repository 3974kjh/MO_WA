<script lang="ts">
	/**
	 * G10 급락 비교: "급락 때 팔았다면 vs 규칙대로 샀다면". 실제 월말 시계열만 쓴다(없으면 '데이터 준비 중').
	 * 시작(고점 달) = 100. 계산은 dropCompare.ts(순수). 차트는 지연 로드(LazyChart — 홈과 같은 공용 모듈이라 공용 묶음이 늘지 않는다), 값은 표로도 보여 준다.
	 */
	import LazyChart from '$lib/components/charts/LazyChart.svelte';
	import { lazyImport } from '$lib/lazyImport';
	import { compareDrop, findDrawdowns } from '$lib/goal/dropCompare';
	import type { GoalRules } from '$lib/goal/rules';
	import type { GoalSeriesState } from '$lib/goal/view';

	const lineChunk = lazyImport(() => import('$lib/components/charts/LineChart.svelte'));

	let {
		series,
		preferKey = null,
		start = null,
		monthly = null,
		rules = null
	}: {
		series: GoalSeriesState;
		preferKey?: string | null;
		start?: number | null;
		monthly?: number | null;
		rules?: GoalRules | null;
	} = $props();

	const MIN_DEPTH = 15;
	const TRIGGERS = [15, 20, 30] as const;

	const list = $derived(
		series.status === 'ready'
			? series.series
					.map((s) => ({ s, eps: findDrawdowns(s.levels, s.first_month, MIN_DEPTH) }))
					.filter((x) => x.eps.length > 0)
			: []
	);
	let pickedKey = $state<string | null>(null);
	let pickedEp = $state(0);
	let trigger = $state<(typeof TRIGGERS)[number]>(20);

	const cur = $derived(
		list.find((x) => x.s.series_key === pickedKey) ??
			list.find((x) => x.s.series_key === preferKey) ??
			list[0] ??
			null
	);
	/** 깊은 순 최대 6개 */
	const eps = $derived(cur ? [...cur.eps].sort((a, b) => b.depthPct - a.depthPct).slice(0, 6) : []);
	const ep = $derived(eps[Math.min(pickedEp, eps.length - 1)] ?? null);
	const ratio = $derived(
		start !== null && start > 0 && monthly !== null && monthly > 0 ? monthly / start : 0
	);
	const capRatio = $derived(
		start !== null && start > 0 && rules?.extraMonthlyCap != null
			? rules.extraMonthlyCap / start
			: null
	);
	const res = $derived(
		cur && ep
			? compareDrop({
					levels: cur.s.levels,
					firstMonth: cur.s.first_month,
					episode: ep,
					triggerPct: trigger,
					monthlyRatio: ratio,
					rules: ratio > 0 ? rules : null,
					extraCapRatio: capRatio
				})
			: null
	);

	const n1 = (v: number) =>
		v.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	const pct = (v: number, base: number) => (v / base - 1) * 100;
	const signed = (p: number) => (p > 0 ? '+' : '') + n1(p) + '%';
	const rows = $derived(
		res
			? [
					{ key: 'hold', name: '규칙대로 매수 유지', v: res.final.hold },
					{ key: 'sell', name: '급락 때 매도 후 현금 보유', v: res.final.sell }
				]
			: []
	);
</script>

<div class="drop" data-testid="goal-drop">
	{#if series.status !== 'ready' || list.length === 0}
		<p class="state" data-testid="goal-drop-state">
			{series.status === 'ready'
				? '이 기간엔 ' + MIN_DEPTH + '% 이상 급락이 없어요.'
				: '데이터 준비 중'}
		</p>
		<p class="muted">실제 과거 월말 시계열이 있어야 비교해요. 값을 만들어 채우지 않아요.</p>
	{:else if cur && ep && res}
		<div class="ctl">
			{#if list.length > 1}
				<div class="grp" role="group" aria-label="시계열">
					<p class="lbl">시계열</p>
					<div class="chips">
						{#each list as x (x.s.series_key)}
							<button
								type="button"
								class="chip"
								class:on={x === cur}
								aria-pressed={x === cur}
								onclick={() => {
									pickedKey = x.s.series_key;
									pickedEp = 0;
								}}>{x.s.name}</button
							>
						{/each}
					</div>
				</div>
			{/if}
			<div class="grp" role="group" aria-label="급락 구간" data-testid="goal-drop-episode">
				<p class="lbl">급락 구간(깊은 순)</p>
				<div class="chips">
					{#each eps as e, i (e.peakIndex)}
						<button
							type="button"
							class="chip"
							class:on={e === ep}
							aria-pressed={e === ep}
							onclick={() => (pickedEp = i)}
							>{e.peakMonth} → {e.troughMonth} <b>−{n1(e.depthPct)}%</b></button
						>
					{/each}
				</div>
			</div>
			<div class="grp" role="group" aria-label="팔았다면 매도 기준" data-testid="goal-drop-trigger">
				<p class="lbl">팔았다면: 고점 대비 이만큼 내린 달에 매도</p>
				<div class="chips">
					{#each TRIGGERS as t (t)}
						<button
							type="button"
							class="chip"
							class:on={t === trigger}
							aria-pressed={t === trigger}
							data-testid={'goal-drop-trigger-' + t}
							onclick={() => (trigger = t)}>−{t}%</button
						>
					{/each}
				</div>
			</div>
		</div>

		<LazyChart
			load={lineChunk.load}
			height={200}
			props={{
				series: [
					{ name: '규칙대로 매수 유지', values: res.hold, color: 'var(--color-accent)' },
					{ name: '급락 때 매도', values: res.sell, color: 'var(--color-muted)' },
					{ name: '넣은 돈', values: res.principal, color: 'var(--color-subtle)' }
				],
				labels: res.months,
				ariaLabel: cur.s.name + ' 급락 비교(시작 100)',
				digits: 1,
				height: 200,
				mobileGrid: 4
			}}
		/>

		<table class="tbl" data-testid="goal-drop-table">
			<caption class="sr-only">{cur.s.name} {ep.peakMonth} 급락 비교 결과(시작 100)</caption>
			<thead>
				<tr
					><th scope="col">길</th><th scope="col">끝 평가액</th><th scope="col">넣은 돈 대비</th
					></tr
				>
			</thead>
			<tbody>
				{#each rows as r (r.key)}
					{@const p = pct(r.v, res.final.principal)}
					<tr data-testid={'goal-drop-' + r.key}>
						<th scope="row">{r.name}</th>
						<td>{n1(r.v)}</td>
						<td class:up={p > 0.05} class:down={p < -0.05} class:flat={Math.abs(p) <= 0.05}
							>{signed(p)}</td
						>
					</tr>
				{/each}
				<tr>
					<th scope="row">넣은 돈</th>
					<td>{n1(res.final.principal)}</td>
					<td class="flat">—</td>
				</tr>
			</tbody>
		</table>

		<p class="muted" data-testid="goal-drop-note">
			{res.months[0]}~{res.months.at(-1)} · {res.sellMonth
				? res.sellMonth +
					' 매도, ' +
					(res.reentryMonth ? res.reentryMonth + ' 예전 고점 회복 때 재매수' : '기간 끝까지 현금')
				: '이 기준까지 내리지 않아 매도 없음'}.
			{ratio > 0
				? '두 길에 같은 날 같은 돈(월 적립·규칙의 추가 매수)이 들어가요.'
				: '시작·월 적립을 넣지 않아 적립 없이 보유만 비교해요.'}
			현금 이자 0%, 세금·수수료·환율은 빼고 계산했어요. {cur.s.basis === 'price'
				? '가격 기준(배당 제외).'
				: '배당 재투자 기준.'}
			과거 결과는 앞으로를 보장하지 않아요.
		</p>
	{/if}
</div>

<style>
	.drop {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.state {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-subtle);
		text-align: center;
		padding-top: 8px;
	}
	.muted {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.55;
		color: var(--color-muted);
	}
	.ctl {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.lbl {
		margin: 0 0 4px;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-muted);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		min-height: 44px;
		min-width: 44px;
		max-width: 100%;
		padding: 0 12px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		color: var(--color-muted);
		font-size: var(--text-xs);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		transition: border-color 120ms ease;
	}
	.chip.on {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip.on:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.chip b {
		margin-left: 4px;
		color: var(--color-down);
	}
	.chip.on b {
		/* 밝은 바둑돌 위에서도 읽히는 하락 파랑 */
		color: #002a70;
	}
	@media (prefers-reduced-motion: reduce) {
		.chip {
			transition: none;
		}
	}
	.tbl {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	.tbl th,
	.tbl td {
		padding: 8px 4px;
		border-top: 1px solid var(--color-line);
		text-align: right;
	}
	.tbl th[scope='row'],
	.tbl thead th:first-child {
		text-align: left;
		font-weight: 600;
		color: var(--color-text);
	}
	.tbl thead th {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-subtle);
		border-top: 0;
	}
	.tbl td {
		font-weight: 700;
		color: var(--color-text);
	}
	.tbl td.up {
		color: var(--color-up);
	}
	.tbl td.down {
		color: var(--color-down);
	}
	.tbl td.flat {
		color: var(--color-muted);
	}
</style>
