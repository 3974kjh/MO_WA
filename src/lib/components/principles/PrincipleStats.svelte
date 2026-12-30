<script lang="ts">
	/**
	 * B7 원칙 화면의 '최근 90일 어김' 카드. 사용자가 확정한 복기(일지)만 센다 — 봇 초안은 세지 않는다.
	 * 회색 글씨 + 어김이 있는 조항만 accent 숫자. 색 띠·배지 없음. 일지 화면으로 가는 링크 하나.
	 */
	import { resolve } from '$app/paths';
	import type { PrincipleStats } from '$lib/principles/types';

	let { stats }: { stats: PrincipleStats } = $props();
	const nf = new Intl.NumberFormat('ko-KR');
	const total = $derived(stats.rows.reduce((a, r) => a + r.broken, 0));
</script>

<section class="ps" aria-labelledby="ps-h" data-testid="principle-stats">
	<div class="ps-head">
		<h2 id="ps-h">최근 90일 원칙 체크</h2>
		<span class="ps-sub"
			>확정한 복기 <span class="num">{nf.format(stats.reviewed)}</span>건{stats.truncated
				? '(일부만 셈)'
				: ''} · <span class="num">{stats.since}</span>부터</span
		>
	</div>
	<ul>
		{#each stats.rows as r (r.id)}
			<li data-clause={r.id}>
				<span class="t"><span class="sec num">{r.section}절</span>{r.title}</span>
				<span class="n" class:hit={r.broken > 0}
					>{r.broken > 0 ? `어김 ${nf.format(r.broken)}회` : '어김 없음'}</span
				>
			</li>
		{/each}
	</ul>
	<p class="ps-foot">
		{total > 0 ? '어김은 일지 복기에서 직접 고른 것만 세요.' : '확정한 복기에서 어김이 없었어요.'}
		<a href={resolve('/journal')}>일지에서 복기하기</a>
	</p>
</section>

<style>
	.ps {
		padding: 16px 20px;
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	@media (max-width: 639px) {
		.ps {
			padding: 14px 16px;
		}
	}
	.ps-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 12px;
	}
	h2 {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
	}
	.ps-sub,
	.ps-foot {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	ul {
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
	}
	li {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 0;
		border-top: 1px solid var(--color-line);
		font-size: var(--text-sm);
	}
	li:first-child {
		border-top: 0;
	}
	.t {
		color: var(--color-text);
		min-width: 0;
	}
	.sec {
		color: var(--color-muted);
		margin-right: 6px;
	}
	.n {
		color: var(--color-muted);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.n.hit {
		color: var(--color-accent);
		font-weight: 700;
	}
	.ps-foot {
		margin: 8px 0 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
	}
	.ps-foot a {
		color: var(--color-accent);
		font-weight: 600;
	}
	.num {
		font-variant-numeric: tabular-nums;
	}
</style>
