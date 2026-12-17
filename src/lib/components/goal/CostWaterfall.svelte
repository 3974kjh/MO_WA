<script lang="ts">
	/**
	 * 손에 남는 돈 폭포표: 세전 → 비용·세금 → 세후. 줄어드는 항목은 파랑(내림), 합계 두 줄은 굵게. 값은 원 단위 전체.
	 * 양도세 줄은 같은 해 통산으로 세금이 줄면 + 금액(빨강, 오름)일 수 있다(L-D1).
	 */
	import { krwText } from '$lib/goal/view';
	import type { NetResult } from '$lib/goal/cost';

	let { result }: { result: Extract<NetResult, { status: 'ok' }> } = $props();

	const rows = $derived(
		result.waterfall.filter((w) => w.amount !== 0 || w.key === 'gross_end' || w.key === 'net_end')
	);
	const exact = (n: number) => Math.round(Math.abs(n)).toLocaleString('ko-KR') + '원';
</script>

<table class="wf" data-testid="goal-waterfall">
	<caption class="sr-only">세전에서 세후까지 비용·세금 순서</caption>
	<tbody>
		{#each rows as w (w.key)}
			<tr class:total={w.key === 'gross_end' || w.key === 'net_end'}>
				<th scope="row">{w.label}</th>
				<td
					class:down={w.amount < 0}
					class:up={w.amount > 0 && w.key !== 'gross_end' && w.key !== 'net_end'}
					title={exact(w.amount)}
				>
					{w.amount < 0
						? '\u2212'
						: w.amount > 0 && w.key !== 'gross_end' && w.key !== 'net_end'
							? '+'
							: ''}{krwText(Math.abs(w.amount))}
				</td>
			</tr>
		{/each}
	</tbody>
</table>
<p class="foot">
	낸 돈 {krwText(result.principal)} · 세후 순수익 {result.netProfit < 0 ? '\u2212' : ''}{krwText(
		Math.abs(result.netProfit)
	)} · {result.rulesLabel}
</p>

<style>
	.wf {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
	}
	th,
	td {
		padding: 8px 4px;
		border-bottom: 1px solid var(--color-line);
		font-weight: 500;
		text-align: left;
	}
	td {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	td.up {
		color: var(--color-up);
		font-weight: 700;
	}
	td.down {
		color: var(--color-down);
		font-weight: 700;
	}
	tr.total th,
	tr.total td {
		font-weight: 700;
		color: var(--color-text);
	}
	tr.total td.down {
		color: var(--color-down);
	}
	.foot {
		margin-top: 8px;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-subtle);
	}
</style>
