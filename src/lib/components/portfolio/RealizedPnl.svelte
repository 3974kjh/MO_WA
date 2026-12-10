<script lang="ts">
	/**
	 * B5 실현손익·매매 성적(지연 청크 안). 원천은 매도 일지의 평균 단가. 열릴 때 /portfolio/performance?part=realized 한 번 읽는다.
	 * 위: 총 실현손익(원화 환산 가능분)·승률·건수 / 가운데: 월별 막대(상승 빨강·하락 파랑) / 아래: 종목별 표.
	 * 세금·수수료는 빼지 않는다. 달러 매도는 그날 확정 환율이 있을 때만 원화로 바꾸고, 없으면 '환산 불가'로 달러 손익만 보인다.
	 */
	import { onMount } from 'svelte';
	import BarChart from '$lib/components/charts/BarChart.svelte';
	import PerfFail from '$lib/components/dashboard/PerfFail.svelte';
	import { formatUsd, formatWon } from '$lib/format/money';
	import type { RealizedPayload } from '$lib/portfolio/performance';
	import { fetchPerformance } from '$lib/portfolio/performanceClient';

	let { fetchFn = undefined }: { fetchFn?: typeof fetch } = $props();

	type Phase = { s: 'loading' } | { s: 'error' } | { s: 'done'; r: RealizedPayload };
	let phase = $state<Phase>({ s: 'loading' });
	let seq = 0;
	async function load() {
		const mine = ++seq;
		phase = { s: 'loading' };
		const res = await fetchPerformance('realized', fetchFn ?? fetch);
		if (mine !== seq) return;
		phase = res ? { s: 'done', r: res.realized } : { s: 'error' };
	}
	onMount(() => {
		void load();
		return () => void seq++;
	});

	const STOCK_ROWS_MAX = 20;
	const dir = (v: number) => (Math.round(v) > 0 ? 'up' : Math.round(v) < 0 ? 'down' : 'flat');
	/** 달러는 센트 단위로 본다($0.50 미만 손익도 부호와 같은 색, B5 리뷰 Nit) */
	const dirUsd = (v: number) => dir(v * 100);
	const won = (v: number) => {
		const f = formatWon(v, { plus: true });
		return f.text + f.unit;
	};
	const usd = (v: number) => formatUsd(v, { plus: true }).text;
	const monthLabel = (m: string) => `${m.slice(2, 4)}.${m.slice(5, 7)}`;
	let r = $derived(phase.s === 'done' ? phase.r : null);
	let bars = $derived((r?.months ?? []).map((m) => ({ label: monthLabel(m.month), value: m.krw })));
	let empty = $derived(!!r && r.counted === 0);
	/** 승률 줄: "1승 1패 · 이익 매도 / 전체 2건"(가운뎃점 앞뒤 공백을 문자열로 고정, B5 리뷰 Nit) */
	let winLine = $derived(
		r
			? `${r.wins}승 ${r.counted - r.wins}패` +
					(r.counted > 0 ? ` · 이익 매도 / 전체 ${r.counted}건` : '')
			: ''
	);
</script>

<div class="rz" data-testid="realized-pnl">
	{#if phase.s === 'loading'}
		<div class="wait" aria-busy="true"></div>
	{:else if phase.s === 'error'}
		<div class="wait">
			<PerfFail message="실현손익을 불러오지 못했어요." onretry={load} />
		</div>
	{:else if r && empty}
		<div class="empty mw-panel-in" data-testid="realized-empty">
			<b>매도 일지가 쌓이면 보여요</b>
			<span
				>매도 일지에 평균 단가를 적어 두면 실현손익과 승률을 계산해요.{#if r.missingAvg > 0}
					지금은 평균 단가가 없는 매도 {r.missingAvg}건이 있어요.{/if}{#if r.invalid > 0}
					가격·수량·통화가 맞지 않는 매도 {r.invalid}건은 제외했어요.{/if}</span
			>
		</div>
	{:else if r}
		<div class="head mw-panel-in">
			<div class="m">
				<span class="lbl">총 실현손익</span>
				<b class="big num mw-{dir(r.totalKrw)}" title={formatWon(r.totalKrw, { plus: true }).exact}
					>{won(r.totalKrw)}</b
				>
			</div>
			<div class="m">
				<span class="lbl">승률</span>
				<b class="big num">{r.winRate == null ? '—' : `${Math.round(r.winRate * 100)}%`}</b>
				<span class="sub" data-testid="win-line">{winLine}</span>
			</div>
			{#if r.usd.n > 0}
				<div class="m">
					<span class="lbl">달러 매도 손익</span>
					<b class="big num mw-{dirUsd(r.usd.pnl)}">{usd(r.usd.pnl)}</b>
					<span class="sub">{r.usd.n}건{r.noFx > 0 ? ` · ${r.noFx}건은 원화 환산 불가` : ''}</span>
				</div>
			{/if}
		</div>

		{#if bars.length > 0}
			<div class="bars mw-panel-in">
				<p class="cap">월별 실현손익</p>
				<BarChart
					items={bars}
					ariaLabel="월별 실현손익"
					unit="원"
					compact
					digits={0}
					height={180}
				/>
			</div>
		{/if}

		<div class="stocks mw-panel-in">
			<p class="cap">종목별</p>
			<div class="tbl-wrap">
				<table>
					<thead>
						<tr
							><th scope="col">종목</th><th scope="col" class="r">매도</th><th scope="col" class="r"
								>실현손익</th
							></tr
						>
					</thead>
					<tbody>
						{#each r.stocks.slice(0, STOCK_ROWS_MAX) as s (s.instrument_id)}
							<tr>
								<th scope="row"
									><span class="nm">{s.name}</span>{#if s.ticker}<span class="tk">{s.ticker}</span
										>{/if}</th
								>
								<td class="r num">{s.n}건 · {s.wins}승</td>
								<td class="r num">
									{#if s.n - s.noFx > 0}<span class="mw-{dir(s.krw)}">{won(s.krw)}</span>{/if}
									{#if s.usdN > 0}
										<span class="usd mw-{dirUsd(s.usd)}">달러 {usd(s.usd)}</span>
										{#if s.noFx > 0}<span class="nofx">환산 불가 {s.noFx}건</span>{/if}
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if r.stocks.length > STOCK_ROWS_MAX}
				<p class="note">외 {r.stocks.length - STOCK_ROWS_MAX}종목은 줄였어요.</p>
			{/if}
		</div>

		<p class="note">
			매도 일지의 평균 단가 기준이에요. 세금·수수료는 빼지 않았어요.
			{#if r.missingAvg > 0}평균 단가가 없는 매도 {r.missingAvg}건은 계산에서 뺐어요.{/if}
			{#if r.noFx > 0}달러 매도 중 그날 확정 환율이 없는 {r.noFx}건은 원화 합계에 넣지 않았어요.{/if}
			{#if r.estFx > 0}(그중 {r.estFx}건은 그날 환율이 추정값이었어요.){/if}
			{#if r.invalid > 0}가격·수량·통화가 맞지 않는 매도 {r.invalid}건은 제외했어요.{/if}
			{#if r.truncatedAt}매도 일지가 {r.truncatedAt.toLocaleString('ko-KR')}건을 넘어 최근 {r.truncatedAt.toLocaleString(
					'ko-KR'
				)}건만 계산했어요.{/if}
		</p>
	{/if}
</div>

<style>
	.rz {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.wait {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 200px;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		min-height: 160px;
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
		gap: 10px 28px;
	}
	.m {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.lbl {
		font-size: 12px;
		font-weight: 600;
		color: var(--color-muted);
	}
	.big {
		font-size: 24px;
		font-weight: 800;
		line-height: 1.2;
	}
	.sub {
		margin-top: 2px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.cap {
		margin: 0 0 6px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
	}
	.tbl-wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
	}
	th,
	td {
		padding: 8px 6px;
		border-top: 1px solid var(--color-line);
		text-align: left;
		vertical-align: top;
	}
	thead th {
		border-top: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--color-muted);
	}
	tbody th {
		font-weight: 600;
		color: var(--color-text);
	}
	.r {
		text-align: right;
		white-space: nowrap;
	}
	.nm {
		margin-right: 6px;
	}
	.tk {
		font-size: 12px;
		font-weight: 400;
		color: var(--color-muted);
	}
	.usd {
		display: block;
		font-size: 12px;
	}
	.nofx {
		display: block;
		font-size: 12px;
		color: var(--color-muted);
	}
	.note {
		margin: 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--color-muted);
	}
</style>
