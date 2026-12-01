<script lang="ts">
	/**
	 * B-4 시장관 비교. 행마다 상태 중립 칩. 아이콘·색 강조 없음.
	 * R-2(§28-R1): 카드 폭 480 미만(컨테이너 쿼리)에서는 표 대신 쌓인 목록
	 *   렌즈명(15 semibold) → '이 종목' 문장 + 칩 → 출처 13px. mine이 모든 행에서 null이면 '내 시장관' 열·줄을 아예 뺀다.
	 */
	import type { StockProfilePayload } from '$lib/stocks/profile';

	let { views }: { views: StockProfilePayload['views'] } = $props();
	const STATUS: Record<string, string> = {
		일치: '일치',
		부분일치: '부분 일치',
		상충: '불일치',
		판단보류: '판단 보류'
	};
	let hasMine = $derived(views.some((v) => v.mine != null));
</script>

{#if views.length === 0}
	<p class="empty text-sm">이번 리포트에는 시장관 비교가 없어요</p>
{:else}
	<div class="wrap">
		<table class="vw text-sm" data-testid="views-table">
			<thead
				><tr
					><th scope="col">항목</th>{#if hasMine}<th scope="col">내 시장관</th>{/if}<th scope="col"
						>이 종목</th
					></tr
				></thead
			>
			<tbody>
				{#each views as v, i (i)}
					<tr>
						<th scope="row">{v.label}</th>
						{#if hasMine}<td>{v.mine ?? '—'}</td>{/if}
						<td>
							<span class="vchip text-xs">{STATUS[v.status] ?? v.status}</span>
							{v.text}{#if v.source}<span class="src">{v.source}</span>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<ul class="stack" data-testid="views-stack">
			{#each views as v, i (i)}
				<li>
					<p class="lens">{v.label}</p>
					<p class="txt text-sm">
						{v.text} <span class="vchip text-xs">{STATUS[v.status] ?? v.status}</span>
					</p>
					{#if v.mine != null}<p class="mine text-sm">
							<span class="k">내 시장관</span>
							{v.mine}
						</p>{/if}
					{#if v.source}<p class="src2 text-sm">{v.source}</p>{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}

<style>
	.wrap {
		container-type: inline-size;
	}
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
	.vchip {
		display: inline-block;
		margin-right: 4px;
		padding: 1px 8px;
		border-radius: 6px;
		background: var(--color-surface-2);
		color: var(--color-muted);
		white-space: nowrap;
	}
	.src {
		display: block;
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.stack {
		display: none;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.stack li {
		padding: 10px 0;
		border-top: 1px solid var(--color-line);
	}
	.stack li:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.stack p {
		margin: 0;
	}
	.stack p + p {
		margin-top: 4px;
	}
	.lens {
		font-size: var(--text-base);
		font-weight: 600;
	}
	.txt {
		line-height: 1.6;
	}
	.mine {
		color: var(--color-muted);
	}
	.k {
		font-weight: 600;
	}
	.src2 {
		color: var(--color-subtle);
	}
	@container (max-width: 479px) {
		.vw {
			display: none;
		}
		.stack {
			display: block;
		}
	}
	.empty {
		margin: 0;
		color: var(--color-muted);
	}
</style>
