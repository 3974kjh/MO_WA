<script lang="ts">
	/**
	 * G11 스트레스 테스트(2000·2008·2022).
	 * - 실제 월말 시계열(return_series)만 사용. 빈 폼이면 숫자 없이 '입력 필요'.
	 * - 이력이 짧은 종목은 기준 지수로 대체하고 "대체: 지수" 표기. 빠진 달은 보간하지 않고 "데이터 부족".
	 * - 국내 종목·지수는 가격 기준("배당 미포함", N3), 달러 자산은 FRED 환율 기준(N8).
	 */
	import { runStressTests } from '$lib/goal/stressTest';
	import { krwText, type GoalSeriesState } from '$lib/goal/view';

	let {
		series,
		holdingKey = null,
		assetClass,
		start = null,
		monthly = null,
		lossLimit = null,
		ready = false
	}: {
		series: GoalSeriesState;
		holdingKey?: string | null;
		assetClass: 'domestic_stock' | 'overseas_stock';
		start?: number | null;
		monthly?: number | null;
		lossLimit?: number | null;
		ready?: boolean;
	} = $props();

	const result = $derived(
		ready && start !== null && monthly !== null
			? runStressTests({ series, holdingKey, assetClass, start, monthly, lossLimit })
			: null
	);
	const pct1 = (x: number) => '−' + (x * 100).toFixed(1) + '%';
</script>

<div class="stress" data-testid="goal-stress">
	{#if !result}
		<div class="slot" data-testid="goal-stress-empty">
			<p class="slot-state">입력 필요</p>
			<p class="muted">
				목표와 시작·월 적립 금액을 넣으면 2000·2008·2022 실제 급락장에 대입한 최저 잔액과 회복
				기간을 계산해요.
			</p>
		</div>
	{:else if result.status === 'unavailable'}
		<p class="state" data-testid="goal-stress-state">데이터 준비 중</p>
		<p class="muted">실제 과거 월말 시계열이 있어야 스트레스 테스트를 계산해요.</p>
	{:else}
		<div class="grid">
			{#each result.episodes as ep (ep.id)}
				<article class="ep" data-testid={'goal-stress-' + ep.id}>
					<header class="ep-head">
						<strong>{ep.label}</strong>
						{#if ep.status === 'ok'}
							<span class="span">{ep.peakMonth} → {ep.troughMonth}</span>
						{/if}
					</header>

					{#if ep.status === 'insufficient_data'}
						<p class="insuf" data-testid={'goal-stress-insuf-' + ep.id}>데이터 부족</p>
						<p class="muted">{ep.reason}</p>
					{:else}
						<div class="tags" data-testid={'goal-stress-tags-' + ep.id}>
							<span class="tag">{ep.seriesName}</span>
							{#if ep.usedProxy}<span class="tag">대체: 지수</span>{/if}
							{#if ep.dividendExcluded}<span class="tag">배당 미포함</span>{/if}
							{#if ep.withFx}<span class="tag">FRED 환율 반영</span>{/if}
						</div>

						<dl class="metrics">
							<div>
								<dt>최저 잔액</dt>
								<dd data-testid={'goal-stress-low-' + ep.id}>
									<strong>{krwText(ep.lowestBalance)}</strong>
									<small class="down">기준가 {pct1(ep.drawdown)} ({ep.troughMonth})</small>
									{#if ep.lowestMonth !== ep.troughMonth}
										<small>최저 잔액 시점 {ep.lowestMonth}</small>
									{/if}
								</dd>
							</div>
							<div>
								<dt>회복 기간</dt>
								<dd data-testid={'goal-stress-rec-' + ep.id}>
									{#if ep.recoveryMonths !== null}
										<strong>{ep.recoveryMonths}개월</strong>
										<small>{ep.recoveryMonth} 회복</small>
									{:else}
										<strong class="down">미회복</strong>
										<small>기간 끝까지 고점 미달</small>
									{/if}
								</dd>
							</div>
							<div>
								<dt>손실 한도</dt>
								<dd data-testid={'goal-stress-limit-' + ep.id}>
									{#if ep.lossLimitBreached === null}
										<strong class="muted-v">한도 미입력</strong>
									{:else if ep.lossLimitBreached}
										<strong class="down">한도 초과</strong>
									{:else}
										<strong>한도 이내</strong>
									{/if}
								</dd>
							</div>
						</dl>
					{/if}
				</article>
			{/each}
		</div>
		<p class="muted">
			각 급락장의 고점 달에 시작 금액을 넣고 매달 적립을 이어간 실제 월말 경로예요. 세금·수수료는
			제외했으며 과거 결과는 미래를 보장하지 않아요.
		</p>
	{/if}
</div>

<style>
	.stress {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.slot {
		border: 1px dashed var(--color-line);
		border-radius: var(--radius-sm);
		padding: 20px 16px;
		text-align: center;
	}
	.slot-state,
	.state {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-subtle);
		text-align: center;
	}
	.muted {
		margin: 4px 0 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
	.grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 8px;
	}
	.ep {
		padding: 12px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.ep-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 4px 8px;
	}
	.ep-head strong {
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.span {
		font-size: var(--text-xs);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.insuf {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-subtle);
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.tag {
		font-size: 11px;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-line);
		color: var(--color-muted);
	}
	.metrics {
		margin: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--color-line);
	}
	@media (max-width: 420px) {
		.metrics {
			grid-template-columns: 1fr;
		}
	}
	.metrics dt {
		font-size: 11px;
		color: var(--color-subtle);
	}
	.metrics dd {
		margin: 2px 0 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-variant-numeric: tabular-nums;
	}
	.metrics dd strong {
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.metrics dd strong.down,
	.metrics dd small.down {
		color: var(--color-down);
	}
	.metrics dd strong.muted-v {
		color: var(--color-muted);
	}
	.metrics dd small {
		font-size: 11px;
		color: var(--color-muted);
	}
</style>
