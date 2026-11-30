<script lang="ts">
	/** B-4 시장관 비교: 2열 표 `내 시장관 | 이 종목`, 행마다 상태 중립 칩. 아이콘·색 강조 없음. */
	import type { StockProfilePayload } from '$lib/stocks/profile';

	let { views }: { views: StockProfilePayload['views'] } = $props();
	const STATUS: Record<string, string> = {
		일치: '일치',
		부분일치: '부분 일치',
		상충: '불일치',
		판단보류: '판단 보류'
	};
</script>

{#if views.length === 0}
	<p class="empty text-sm">이번 리포트에는 시장관 비교가 없어요</p>
{:else}
	<table class="vw text-sm">
		<thead
			><tr><th scope="col">항목</th><th scope="col">내 시장관</th><th scope="col">이 종목</th></tr
			></thead
		>
		<tbody>
			{#each views as v, i (i)}
				<tr>
					<th scope="row">{v.label}</th>
					<td>{v.mine ?? '—'}</td>
					<td>
						<span class="chip text-xs">{STATUS[v.status] ?? v.status}</span>
						{v.text}{#if v.source}<span class="src">({v.source})</span>{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}

<style>
	.vw {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: 8px 4px;
		border-top: 1px solid var(--color-line);
		text-align: left;
		vertical-align: top;
	}
	thead th {
		border-top: 0;
		color: var(--color-muted);
		font-weight: 500;
	}
	th[scope='row'] {
		width: 56px;
		color: var(--color-muted);
		font-weight: 500;
	}
	.chip {
		display: inline-block;
		margin-right: 4px;
		padding: 1px 8px;
		border-radius: 6px;
		background: var(--color-surface-2);
		color: var(--color-muted);
	}
	.src {
		display: block;
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.empty {
		margin: 0;
		color: var(--color-muted);
	}
</style>
