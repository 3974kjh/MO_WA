<script lang="ts">
	/**
	 * 과거 데이터 기록(R5 '기록'): 어떤 시리즈를 썼는지 — 출처(1순위·검증), 기간, 배당 포함 여부, 국내 정규장 보정, 가져온 시각, 해시 앞 8자리.
	 * 대체(지수 기준)·판단 보류면 그 이유도 적는다. 준비 전(unavailable·empty)에는 아무것도 그리지 않는다.
	 */
	import { HOLD_REASON_TEXT, type HistoryPlan, type UsedSeries } from '$lib/goal/view';

	let { plan }: { plan: HistoryPlan } = $props();

	const rows = $derived.by(() => {
		if (plan.status !== 'ready') return [] as UsedSeries[];
		const out = [plan.used];
		if (plan.coresat.status === 'ready')
			for (const u of [plan.coresat.core, plan.coresat.satellite])
				if (!out.some((x) => x.key === u.key)) out.push(u);
		return out;
	});
	const reason = (codes: readonly string[]) =>
		codes.map((c) => HOLD_REASON_TEXT[c] ?? c).join(', ');
</script>

{#if plan.status === 'ready' || plan.status === 'hold'}
	<details class="src" data-testid="goal-history-source">
		<summary>과거 데이터 출처</summary>
		{#if plan.status === 'ready'}
			{#if plan.fallbackFrom}
				<p class="note">
					{plan.fallbackFrom.name}은(는) 판단 보류({reason(plan.fallbackFrom.reasons)})라 기준
					지수로 대신 계산했어요.
				</p>
			{/if}
			<ul>
				{#each rows as u (u.key)}
					<li>
						<strong>{u.name}</strong>
						<span>{u.key} · {u.from}~{u.to}({u.historyMonths}개월)</span>
						<span
							>{u.dividendsIncluded ? '배당 포함' : '배당 미포함'}{u.withFx
								? ' · 같은 달 원/달러 환율로 원화 환산'
								: ''}{u.krxRegularClose ? ' · 국내 정규장 종가' : ''}</span
						>
						<span
							>출처 {u.primary}{u.crossCheck ? ' (검증 ' + u.crossCheck + ')' : ''} · 가져온 시각
							{u.fetchedAt.slice(0, 16).replace('T', ' ')} · 해시 {u.sha8}</span
						>
					</li>
				{/each}
			</ul>
		{:else}
			<ul>
				{#each plan.tried as t (t.key)}
					<li><strong>{t.name}</strong> <span>판단 보류: {reason(t.reasons)}</span></li>
				{/each}
			</ul>
		{/if}
	</details>
{/if}

<style>
	.src {
		padding: 10px 14px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	summary {
		cursor: pointer;
		font-weight: 600;
		color: var(--color-subtle);
	}
	ul {
		margin-top: 6px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	li {
		display: flex;
		flex-direction: column;
		gap: 2px;
		line-height: 1.5;
	}
	strong {
		color: var(--color-text);
		font-weight: 600;
	}
	.note {
		margin-top: 6px;
		line-height: 1.5;
	}
</style>
