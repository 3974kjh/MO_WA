<script lang="ts">
	/**
	 * 전략 비교표(거치식·적립식·코어·위성). 손실 한도를 넘는 전략은 회색 + 이유.
	 * 모바일은 전략마다 카드로 쌓고, PC는 표로 보인다. basis: 가정 기준 / 과거 데이터 기준(G8).
	 */
	import { krwText, pctText, type StrategyRow } from '$lib/goal/view';

	let {
		rows,
		costsIncluded,
		basis = 'assumed'
	}: {
		rows: readonly StrategyRow[];
		costsIncluded: boolean;
		basis?: 'assumed' | 'history';
	} = $props();

	const STATE_WORD: Record<StrategyRow['state'], string> = {
		ok: '한도 안',
		excluded: '제외',
		unchecked: '한도 미확인',
		needs_input: '입력 필요'
	};
</script>

<div class="wrap">
	<table class="st" data-testid="goal-strategy-table">
		<caption class="sr-only"
			>{basis === 'history' ? '과거 데이터 기준' : '가정 기준'} 전략 비교</caption
		>
		<thead>
			<tr>
				<th scope="col">전략</th>
				<th scope="col" class="r">낸 돈</th>
				<th scope="col" class="r">중간 경로</th>
				<th scope="col" class="r">나쁜 쪽(하위 5%)</th>
				<th scope="col" class="r">세후·비용 후</th>
				<th scope="col" class="r">목표 대비</th>
			</tr>
		</thead>
		<tbody>
			{#each rows as r (r.key)}
				<tr
					class:gray={r.state === 'excluded' || r.state === 'needs_input'}
					data-state={r.state}
					data-testid="goal-strategy-{r.key}"
				>
					<th scope="row" class="name">
						<span>{r.label}</span>
						<small>{STATE_WORD[r.state]}</small>
					</th>
					{#if r.medianFinal === null}
						<td colspan="5" class="reason" data-label="상태">{r.reason}</td>
					{:else}
						<td class="r" data-label="낸 돈">{r.principal === null ? '—' : krwText(r.principal)}</td
						>
						<td class="r" data-label="중간 경로">{krwText(r.medianFinal)}</td>
						<td class="r" data-label="나쁜 쪽(하위 5%)">{krwText(r.worstFinal as number)}</td>
						<td class="r" data-label="세후·비용 후"
							>{r.netFinal === null ? '비용 입력 필요' : krwText(r.netFinal)}</td
						>
						<td
							class="r gap"
							class:up={(r.gapToTarget ?? 0) > 0}
							class:down={(r.gapToTarget ?? 0) < 0}
							data-label="목표 대비"
						>
							{#if r.gapToTarget !== null}{(r.gapToTarget > 0 ? '+' : '') +
									pctText(r.gapToTarget)}{:else}—{/if}
						</td>
					{/if}
				</tr>
				{#if r.reason && r.medianFinal !== null}
					<tr class="why" class:gray={r.state === 'excluded'}>
						<td class="reason full" colspan="6" data-testid="goal-strategy-{r.key}-reason"
							>{r.reason}</td
						>
					</tr>
				{/if}
			{/each}
		</tbody>
	</table>
	<p class="note">
		{basis === 'history'
			? '모두 과거 수익률로 만든 경로로 계산한 값이에요(코어·위성은 기준 지수 + 고른 종목, 종목 할인폭 적용).'
			: '모두 내가 넣은 가정으로 계산한 값이에요.'} 목표 대비는 {costsIncluded
			? '세전 중간 경로'
			: '중간 경로'}를 목표 금액과 비교한 거예요.
	</p>
</div>

<style>
	.wrap {
		min-width: 0;
	}
	.st {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
	}
	th,
	td {
		padding: 10px 8px;
		text-align: left;
		border-bottom: 1px solid var(--color-line);
		vertical-align: top;
	}
	thead th {
		font-weight: 600;
		color: var(--color-muted);
		font-size: var(--text-xs);
	}
	.r {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.name span {
		font-weight: 700;
		color: var(--color-text);
	}
	.name small {
		display: block;
		margin-top: 2px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		font-weight: 500;
	}
	tr.gray td,
	tr.gray .name span {
		color: var(--color-subtle);
	}
	.gap.up {
		color: var(--color-up);
		font-weight: 700;
	}
	.gap.down {
		color: var(--color-down);
		font-weight: 700;
	}
	tr.gray .gap {
		color: var(--color-subtle);
	}
	.reason {
		color: var(--color-muted);
		font-size: var(--text-xs);
		line-height: 1.5;
	}
	.reason.full {
		border-bottom: 0;
		padding-top: 0;
		text-align: left;
	}
	.note {
		margin-top: 8px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		line-height: 1.5;
	}
	@media (max-width: 639px) {
		.st thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.st,
		.st tbody,
		.st tr,
		.st th,
		.st td {
			display: block;
		}
		.st tr {
			padding: 10px 0;
			border-bottom: 1px solid var(--color-line);
		}
		.st th,
		.st td {
			border: 0;
			padding: 3px 0;
		}
		.st td[data-label] {
			display: flex;
			justify-content: space-between;
			gap: 12px;
		}
		.st td[data-label]::before {
			content: attr(data-label);
			color: var(--color-muted);
			text-align: left;
		}
		.st td.reason {
			display: block;
		}
	}
</style>
